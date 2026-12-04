import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { cienciaNoPortal } from '@sciadv/prazos';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import type { SugestaoIa } from '../ia/ia.service.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { data, texto, uuid } from '../validacao.js';
import { sugerirPrazo } from './sugestao.js';

// Intimações pelo portal do tribunal (backlog 237) e taxa de acerto da leitura automática (235).

/**
 * A sugestão de prazo que a tela mostrava ao criar o prazo pela intimação: a da IA, quando há; se
 * não, a das regras pelo teor (ou pelo inteiro teor). Guardada no prazo para medir o acerto.
 */
export async function sugestaoDaIntimacao(c: pg.PoolClient, intimacaoId: string): Promise<{ origem: 'ia' | 'regras'; tipoPrazoId: string | null; quantidade: number | null } | null> {
  const i = (await c.query<{ teor: string; inteiro_teor: string | null; numero_cnj: string | null; orgao: string | null; orgao_julgador: string | null; sugestao_ia: (SugestaoIa & { erro?: string }) | null }>(
    `select i.teor, i.inteiro_teor, i.numero_cnj, i.orgao, pr.orgao_julgador, i.sugestao_ia
       from app.intimacoes i left join app.processos pr on pr.id = i.processo_id where i.id = $1`, [intimacaoId])).rows[0];
  if (!i) return null;
  const tipoPor = async (codigo: string) => (await c.query<{ id: string; quantidade: number }>(
    'select id, quantidade from app.tipos_prazo where codigo = $1 and (escritorio_id is null or escritorio_id = app.tenant_atual()) order by escritorio_id nulls last limit 1', [codigo])).rows[0] ?? null;
  const ia = i.sugestao_ia && !i.sugestao_ia.erro && i.sugestao_ia.tipoCodigo ? i.sugestao_ia : null;
  if (ia) {
    const t = await tipoPor(ia.tipoCodigo!);
    if (t) return { origem: 'ia', tipoPrazoId: t.id, quantidade: ia.dias ?? t.quantidade };
  }
  const numero = String(i.numero_cnj ?? '');
  const ctx = { trabalhista: numero.length === 20 && numero[13] === '5', juizado: /juizado/i.test(`${i.orgao ?? ''} ${i.orgao_julgador ?? ''}`) };
  const s = sugerirPrazo(i.teor, ctx) ?? (i.inteiro_teor ? sugerirPrazo(i.inteiro_teor, ctx) : null);
  if (!s) return null;
  const t = await tipoPor(s.tipoCodigo);
  return t ? { origem: 'regras', tipoPrazoId: t.id, quantidade: s.quantidade ?? t.quantidade } : null;
}

@Controller('intimacoes')
@UseGuards(ContextoGuard)
export class PortalIntimacoesController {
  constructor(private readonly banco: BancoService, private readonly calendario: CalendarioService) {}

  /**
   * Intimação recebida no portal (PJe, eproc, e-SAJ...): data do envio e, se já abriu, da consulta.
   * Vai para a caixa de intimações com a data da ciência calculada.
   */
  @Post('portal')
  async registrar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const envio = data(b.envio, 'a data do envio ao portal')!;
    const consulta = data(b.consulta, 'a data da consulta', { obrigatorio: false });
    if (consulta && consulta < envio) throw new BadRequestException('A consulta não pode ser antes do envio.');
    const processoId = uuid(b.processoId, 'o processo')!;
    const sistema = texto(b.sistema, 'o sistema', { max: 40, obrigatorio: false }) ?? 'PJe';
    const teor = texto(b.teor, 'o texto da intimação', { max: 50_000 })!;
    const { numero, orgao } = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'triar_intimacoes', 'Você não tem permissão para cadastrar intimações.');
      const p = (await c.query<{ numero_cnj: string | null; orgao_julgador: string | null }>('select numero_cnj, orgao_julgador from app.processos where id = $1', [processoId])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      return { numero: p.numero_cnj, orgao: p.orgao_julgador };
    });
    // A publicação fica no ingest (como as do DJEN e do e-mail): o papel de sistema grava.
    const id = await this.banco.comoSistema(async (c) => {
      const hash = createHash('sha256').update(`portal|${ctx.escritorioId}|${processoId}|${envio}|${teor}`).digest('hex');
      const fonte = JSON.stringify([{ provedor: 'portal', sistema, envio, registrado_por: ctx.usuarioId }]);
      const pub = (await c.query<{ id: string }>(
        `insert into ingest.publicacoes (hash_dedup, numero_cnj, orgao, tipo_comunicacao, data_disponibilizacao, teor, fontes)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (hash_dedup) do update set fontes = ingest.publicacoes.fontes returning id`,
        [hash, numero, orgao, `Intimação no portal (${sistema})`, envio, teor, fonte])).rows[0]!;
      const r = await c.query<{ id: string }>(
        `insert into app.intimacoes (escritorio_id, publicacao_id, processo_id, numero_cnj, orgao, tipo_comunicacao, data_disponibilizacao,
                                     teor, criterio_match, status, fontes, origem, portal_envio, portal_consulta, portal_sistema)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'cnj_carteira', 'pendente', $9, 'portal', $7, $10, $11)
         on conflict (escritorio_id, publicacao_id) do nothing returning id`,
        [ctx.escritorioId, pub.id, processoId, numero, orgao, `Intimação no portal (${sistema})`, envio, teor, fonte, consulta, sistema]);
      if (!r.rows[0]) throw new BadRequestException('Esta intimação do portal já foi cadastrada.');
      return r.rows[0].id;
    });
    return { id, ...(await this.ciencia(ctx, id)) };
  }

  /** Data em que a intimação do portal conta como feita (é a data de publicação para o prazo). */
  @Get(':id/ciencia')
  async ciencia(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const i = (await c.query<{ portal_envio: string | null; portal_consulta: string | null; tribunal_id: number | null; comarca_id: number | null; comarca: string | null }>(
        `select i.portal_envio::text portal_envio, i.portal_consulta::text portal_consulta, pr.tribunal_id, pr.comarca_id, pr.comarca
           from app.intimacoes i left join app.processos pr on pr.id = i.processo_id where i.id = $1`, [id])).rows[0];
      if (!i?.portal_envio) throw new NotFoundException('Esta intimação não veio do portal.');
      const eventos = await this.calendario.eventos(c, i.portal_envio, i.tribunal_id, i.comarca_id, i.comarca);
      return cienciaNoPortal({ envio: i.portal_envio, consulta: i.portal_consulta, eventos });
    });
  }

  /** Abriu a intimação no portal: a ciência passa a ser a data da consulta (se dentro dos 10 dias). */
  @Post(':id/consulta')
  @HttpCode(200)
  async consultou(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const consulta = data(b.data, 'a data da consulta')!;
    await this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`update app.intimacoes set portal_consulta = $2 where id = $1 and origem = 'portal' and portal_envio <= $2`, [id, consulta]);
      if (!r.rowCount) throw new BadRequestException('Intimação do portal não encontrada, ou a consulta é anterior ao envio.');
    });
    return this.ciencia(ctx, id);
  }

  /**
   * Taxa de acerto da leitura automática (backlog 235): dos prazos criados a partir de intimações
   * com sugestão, quantos seguiram a sugestão (mesmo tipo e mesma quantidade) e quantos foram corrigidos.
   */
  @Get('acerto/estatisticas')
  async acerto(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const linhas = (await c.query<{ origem: string; classificacao: string | null; seguidas: number; corrigidas: number; tipo_trocado: number; quantidade_trocada: number }>(
        `select p.sugestao->>'origem' origem, coalesce(i.classificacao, 'sem classificação') classificacao,
                count(*) filter (where p.sugestao_resultado = 'seguida')::int seguidas,
                count(*) filter (where p.sugestao_resultado = 'corrigida')::int corrigidas,
                count(*) filter (where p.sugestao_resultado = 'corrigida' and (p.sugestao->>'tipoPrazoId') is distinct from p.tipo_prazo_id::text)::int tipo_trocado,
                count(*) filter (where p.sugestao_resultado = 'corrigida' and (p.sugestao->>'quantidade')::int is distinct from p.quantidade)::int quantidade_trocada
           from app.prazos p join app.intimacoes i on i.id = p.intimacao_id
          where p.sugestao is not null and p.criado_em > now() - interval '365 days'
          group by 1, 2 order by 1, (count(*)) desc`)).rows;
      const total = (o?: string) => {
        const l = linhas.filter((x) => !o || x.origem === o);
        const s = l.reduce((t, x) => t + x.seguidas, 0);
        const n = l.reduce((t, x) => t + x.seguidas + x.corrigidas, 0);
        return { prazos: n, seguidas: s, acerto: n ? Math.round((s / n) * 100) : null };
      };
      return { geral: total(), ia: total('ia'), regras: total('regras'), porTipo: linhas };
    });
  }
}

/** Para o vigia: 2 dias antes da ciência automática, avisa o responsável que ainda não abriu no portal. */
export async function avisarCienciaPortal(c: pg.PoolClient): Promise<number> {
  const r = await c.query(
    `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, intimacao_id, processo_id, chave_dedup)
     select i.escritorio_id, coalesce(pr.responsavel_id, s.id), 'alto', 'ciencia_portal',
            'Ciência automática em ' || to_char(i.portal_envio + 10, 'DD/MM') || coalesce(': ' || app.cnj_formatar(pr.numero_cnj), ''),
            'A intimação enviada ao ' || coalesce(i.portal_sistema, 'portal') || ' em ' || to_char(i.portal_envio, 'DD/MM')
              || ' conta como lida em ' || to_char(i.portal_envio + 10, 'DD/MM') || ' se ninguém abrir antes. Abra e registre a consulta, ou crie o prazo.',
            i.id, i.processo_id, 'ciencia_portal:' || i.id
       from app.intimacoes i
       join app.escritorios e on e.id = i.escritorio_id
       left join app.processos pr on pr.id = i.processo_id
       left join lateral (select u.id from app.usuarios u where u.escritorio_id = i.escritorio_id and u.ativo and u.papel = 'socio_admin' order by u.criado_em limit 1) s on true
      where i.origem = 'portal' and i.portal_consulta is null and i.status in ('pendente', 'verificar')
        and (i.portal_envio + 10) - (now() at time zone e.fuso_horario)::date between 0 and 2
     on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`);
  return r.rowCount ?? 0;
}
