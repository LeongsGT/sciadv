import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Logger, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { EmailService } from '../notificacoes/email.service.js';
import type { SugestaoEnviada, SugestaoItem } from '@sciadv/contratos';
import { novoCodigoConvite } from '../auth/onboarding.controller.js';
import { texto, umDe } from '../validacao.js';

// Canal de sugestões (backlog 110). A sugestão fica no SciAdv (o sócio vê todas) e, se a instalação
// tiver um destino de suporte, é encaminhada: SCIADV_FEEDBACK_URL (POST com JSON) e/ou
// SCIADV_SUPORTE_EMAIL (pelo e-mail do escritório). Nunca vão nomes, e-mails nem dados de clientes;
// o diagnóstico (versões, erros de tela, rotinas com falha e contagens) só com o consentimento.
// Pedido de ajuda (backlog 208): ganha um código do caso (ABCD-1234). Com SCIADV_FEEDBACK_URL, a
// rotina pergunta ao suporte por GET <url>/<código>; a resposta ({ resposta }) aparece no app e avisa
// quem pediu.

const curto = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : null);

@Injectable()
export class SugestoesService {
  private readonly log = new Logger('Sugestões');

  constructor(private readonly banco: BancoService, private readonly email: EmailService) {}

  async encaminharPendentes(): Promise<number> {
    const enviadas = await this.encaminhar();
    await this.buscarRespostas().catch((e: Error) => this.log.warn(`Respostas do suporte: ${e.message}`));
    return enviadas;
  }

  private async encaminhar(): Promise<number> {
    const url = process.env.SCIADV_FEEDBACK_URL;
    const suporte = process.env.SCIADV_SUPORTE_EMAIL;
    if (!url && !suporte) return 0;
    const fila = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; tipo: string; texto: string; tela: string | null; diagnostico: unknown; codigo: string | null; criado_em: string }>(
      `select id, escritorio_id, tipo, texto, tela, diagnostico, codigo, criado_em from app.sugestoes
        where encaminhada_em is null and criado_em > now() - interval '30 days' order by criado_em limit 20`)).rows);
    let n = 0;
    for (const s of fila) {
      const corpo = { id: s.id, codigo: s.codigo, tipo: s.tipo, texto: s.texto, tela: s.tela, diagnostico: s.diagnostico, versao: process.env.SCIADV_VERSAO ?? null, criadoEm: s.criado_em };
      let erro: string | null = null;
      try {
        if (url) {
          const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(15_000) });
          if (!r.ok) throw new Error(`o destino respondeu HTTP ${r.status}`);
        }
        if (suporte) {
          const txt = `${s.tipo.toUpperCase()}${s.codigo ? ` ${s.codigo}` : ''} · ${s.tela ?? ''}\n\n${s.texto}\n\n${s.diagnostico ? JSON.stringify(s.diagnostico, null, 2) : 'Sem diagnóstico.'}`;
          await this.email.enviar(s.escritorio_id, suporte, `[SciAdv] ${s.codigo ? `Ajuda ${s.codigo}` : s.tipo}: ${s.texto.slice(0, 60)}`, txt, `<pre>${txt.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`);
        }
        n++;
      } catch (e) {
        erro = (e as Error).message.slice(0, 300);
        this.log.warn(`Sugestão ${s.id}: ${erro}`);
      }
      await this.banco.comoSistema((c) => c.query('update app.sugestoes set encaminhada_em = case when $2::text is null then now() end, erro_envio = $2 where id = $1', [s.id, erro]));
      if (erro) break;
    }
    return n;
  }

  /** Respostas do suporte aos pedidos de ajuda ainda abertos (até 60 dias). */
  async buscarRespostas(): Promise<number> {
    const url = process.env.SCIADV_FEEDBACK_URL;
    if (!url) return 0;
    const abertos = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; usuario_id: string; codigo: string }>(
      `select id, escritorio_id, usuario_id, codigo from app.sugestoes
        where tipo = 'ajuda' and codigo is not null and resposta is null and encaminhada_em is not null
          and resolvida_em is null and criado_em > now() - interval '60 days' order by criado_em limit 20`)).rows);
    let n = 0;
    for (const a of abertos) {
      const r = await fetch(`${url.replace(/\/$/, '')}/${encodeURIComponent(a.codigo)}`, { signal: AbortSignal.timeout(15_000) });
      if (r.status === 404) continue;
      if (!r.ok) throw new Error(`o suporte respondeu HTTP ${r.status}`);
      const corpo = (await r.json().catch(() => null)) as { resposta?: unknown } | null;
      const resposta = typeof corpo?.resposta === 'string' ? corpo.resposta.trim().slice(0, 10_000) : '';
      if (!resposta) continue;
      await this.banco.comoSistema(async (c) => {
        await c.query('update app.sugestoes set resposta = $2, respondida_em = now() where id = $1 and resposta is null', [a.id, resposta]);
        await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
           values ($1, $2, 'informativo', 'suporte_resposta', $3, $4, $5) on conflict do nothing`,
          [a.escritorio_id, a.usuario_id, `O suporte respondeu o pedido ${a.codigo}`, resposta.slice(0, 300), `suporte:${a.codigo}`]);
      });
      n++;
    }
    return n;
  }
}

@Controller('sugestoes')
@UseGuards(ContextoGuard)
export class SugestoesController {
  constructor(private readonly banco: BancoService, private readonly servico: SugestoesService) {}

  @Post()
  async enviar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>): Promise<SugestaoEnviada & { diagnostico: object | null }> {
    const tipo = umDe(b.tipo ?? 'sugestao', 'o tipo', ['sugestao', 'problema', 'elogio', 'ajuda'] as const)!;
    const corpo = texto(b.texto, 'a mensagem', { max: 5000 })!;
    if (corpo.length < 5) throw new BadRequestException('Escreva um pouco mais.');
    const tela = curto(b.tela, 300);
    const anexar = b.anexarDiagnostico === true || b.anexarDiagnostico === 'on';
    // Erros de tela e rotinas são da instalação (sem dados de pessoas): lidos pelo sistema, antes.
    const instalacao = anexar ? await this.banco.comoSistema(async (c) => ({
      erros: (await c.query<{ mensagem: string; tela: string | null; vezes: number }>(
        `select left(mensagem, 300) mensagem, (array_agg(tela order by criado_em desc))[1] tela, count(*)::int vezes from app.erros_interface
          where criado_em > now() - interval '7 days' group by mensagem order by max(criado_em) desc limit 10`)).rows,
      rotinas: (await c.query<{ nome: string; erro: string | null; falhas_seguidas: number }>(
        'select nome, left(erro, 300) erro, falhas_seguidas from app.rotinas where ok = false')).rows,
    })) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      let diagnostico: object | null = null;
      if (instalacao) {
        const base = (await c.query<{ banco: string; processos: number; prazos: number; documentos: number; usuarios: number }>(
          `select split_part(version(), ',', 1) banco, (select count(*)::int from app.processos) processos, (select count(*)::int from app.prazos where status = 'aberto') prazos,
                  (select count(*)::int from app.documentos where excluido_em is null) documentos, (select count(*)::int from app.usuarios where ativo) usuarios`)).rows[0]!;
        diagnostico = {
          versao: process.env.SCIADV_VERSAO ?? null, node: process.version, plataforma: process.platform, navegador: curto(b.navegador, 300),
          banco: base.banco, contagens: { processos: base.processos, prazosAbertos: base.prazos, documentos: base.documentos, pessoasAtivas: base.usuarios },
          errosDeTela: instalacao.erros, rotinasComFalha: instalacao.rotinas, noArSeg: Math.round(process.uptime()),
        };
      }
      const codigo = tipo === 'ajuda' ? novoCodigoConvite() : null;
      const r = (await c.query<{ id: string }>('insert into app.sugestoes (tipo, texto, tela, diagnostico, codigo) values ($1, $2, $3, $4, $5) returning id',
        [tipo, corpo, tela, diagnostico ? JSON.stringify(diagnostico) : null, codigo])).rows[0]!;
      setImmediate(() => void this.servico.encaminharPendentes());
      return { id: r.id, codigo, encaminhar: Boolean(process.env.SCIADV_FEEDBACK_URL || process.env.SCIADV_SUPORTE_EMAIL), diagnostico };
    });
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao): Promise<SugestaoItem[]> {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<SugestaoItem>(
      `select s.id, s.tipo, s.texto, s.tela, s.diagnostico is not null com_diagnostico, s.encaminhada_em, s.erro_envio, s.resolvida_em, s.criado_em, u.nome autor,
              s.codigo, s.resposta, s.respondida_em
         from app.sugestoes s join app.usuarios u on u.id = s.usuario_id order by s.resolvida_em nulls first, s.criado_em desc limit 200`)).rows);
  }

  @Post(':id/resolvida')
  @HttpCode(200)
  async resolvida(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador.');
      await c.query('update app.sugestoes set resolvida_em = coalesce(resolvida_em, now()) where id = $1', [id]);
      return { id };
    });
  }
}
