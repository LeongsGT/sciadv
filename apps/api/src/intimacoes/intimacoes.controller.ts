import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { data, texto, umDe, uuid } from '../validacao.js';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { sugerirAudiencia, sugerirPrazo } from './sugestao.js';
import { ErroIa, IaService, type SugestaoIa } from '../ia/ia.service.js';

@Controller('intimacoes')
@UseGuards(ContextoGuard)
export class IntimacoesController {
  constructor(private readonly banco: BancoService, private readonly ia: IaService) {}

  /** Caixa de entrada. caixa=pendentes (padrão) ou triadas. */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('caixa') caixa?: string) {
    const pendentes = caixa !== 'triadas';
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select i.id, i.data_disponibilizacao, i.data_publicacao, i.orgao, i.tipo_comunicacao, i.status,
                i.criterio_match, i.acao, i.classificacao, i.classificacao_origem, left(i.teor, 220) resumo, i.processo_id, nm.nome nome_monitorado,
                coalesce(app.cnj_formatar(pr.numero_cnj), app.cnj_formatar(i.numero_cnj)) numero_cnj,
                u.nome triada_por, i.triada_em
           from app.intimacoes i
           left join app.processos pr on pr.id = i.processo_id
           left join app.usuarios u on u.id = i.triada_por
           left join app.nomes_monitorados nm on nm.id = i.nome_monitorado_id
          where ($1 and i.status in ('pendente', 'verificar')) or (not $1 and i.status in ('triada', 'arquivada'))
          order by i.data_disponibilizacao desc, i.criado_em desc
          limit 200`,
        [pendentes],
      )).rows,
    );
  }

  /** Últimos 14 dias: intimações recebidas por dia e a saúde de cada OAB e nome monitorado. */
  @Get('estatisticas')
  async estatisticas(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const dias = await c.query(
        `select d::date::text dia, count(i.id)::int recebidas
           from app.escritorios e
           cross join generate_series((now() at time zone e.fuso_horario)::date - 13, (now() at time zone e.fuso_horario)::date, interval '1 day') d
           left join app.intimacoes i on i.data_disponibilizacao = d::date
          where e.id = app.tenant_atual()
          group by d order by d`);
      const fontes = await c.query(
        `select 'oab' tipo, numero || '/' || uf rotulo, monitorar, ultima_captura_em, ultima_captura_resultado, falhas_seguidas from app.oabs
         union all
         select 'nome', nome, monitorar, ultima_captura_em, ultima_captura_resultado, falhas_seguidas from app.nomes_monitorados
         order by 1, 2`);
      return { dias: dias.rows, fontes: fontes.rows };
    });
  }

  @Get(':id')
  async ler(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query(
        `select i.id, i.data_disponibilizacao, i.data_publicacao, i.orgao, i.tipo_comunicacao, i.status,
                i.criterio_match, i.acao, i.classificacao, i.classificacao_origem, i.teor, i.processo_id, i.triada_em,
                coalesce(app.cnj_formatar(pr.numero_cnj), app.cnj_formatar(i.numero_cnj)) numero_cnj,
                pr.classe, u.nome triada_por, pr.orgao_julgador, i.numero_cnj numero_cru, pr.responsavel_id,
                i.inteiro_teor, i.inteiro_teor_status, i.origem, i.portal_envio::text portal_envio, i.portal_consulta::text portal_consulta, i.portal_sistema, i.sugestao_ia, i.sugestao_ia_em, i.inteiro_teor_mensagem, i.inteiro_teor_em, i.inteiro_teor_documento_id,
                (select f->>'link' from jsonb_array_elements(i.fontes) f where coalesce(f->>'link', '') <> '' limit 1) link_teor
           from app.intimacoes i
           left join app.processos pr on pr.id = i.processo_id
           left join app.usuarios u on u.id = i.triada_por
          where i.id = $1`,
        [id],
      );
      if (!rows[0]) throw new NotFoundException('Intimação não encontrada.');
      await c.query('update app.intimacoes set aberta_em = coalesce(aberta_em, now()) where id = $1', [id]);
      const i = rows[0];
      const numero = String(i.numero_cru ?? '');
      const ctxTeor = {
        trabalhista: numero.length === 20 && numero[13] === '5',
        juizado: /juizado/i.test(`${i.orgao ?? ''} ${i.orgao_julgador ?? ''}`),
      };
      // Sem pista no teor, tenta o inteiro teor (ex.: sentença baixada do tribunal: prazo de recurso, backlog 147).
      const doTeor = sugerirPrazo(i.teor, ctxTeor);
      const doInteiroTeor = !doTeor && i.inteiro_teor ? sugerirPrazo(i.inteiro_teor as string, ctxTeor) : null;
      const prazo = doTeor ?? doInteiroTeor;
      const tipoPor = async (codigo: string) => (await c.query<{ id: string; nome: string; quantidade: number; unidade: string }>(
        'select id, nome, quantidade, unidade from app.tipos_prazo where codigo = $1 and (escritorio_id is null or escritorio_id = app.tenant_atual()) order by escritorio_id nulls last limit 1', [codigo])).rows[0] ?? null;
      const tipoPrazo = prazo ? await tipoPor(prazo.tipoCodigo) : null;
      // Sugestão da IA (backlog 141), já com o tipo de prazo resolvido para preencher o formulário.
      const sIa = i.sugestao_ia as (SugestaoIa & { erro?: string }) | null;
      const tipoIa = sIa?.tipoCodigo ? await tipoPor(sIa.tipoCodigo) : null;
      const ia = sIa ? (sIa.erro ? { erro: sIa.erro } : {
        ...sIa, tipoPrazoId: tipoIa?.id ?? null, tipoNome: tipoIa?.nome ?? null,
        quantidade: sIa.dias ?? tipoIa?.quantidade ?? null, unidade: sIa.dias ? sIa.unidade : (tipoIa?.unidade ?? sIa.unidade),
      }) : null;
      const { numero_cru: _n, orgao_julgador: _o, ...resto } = i;
      return {
        ...resto,
        sugestao: {
          prazo: prazo && tipoPrazo ? { ...prazo, tipoPrazoId: tipoPrazo.id, tipoNome: tipoPrazo.nome,
            quantidade: prazo.quantidade ?? tipoPrazo.quantidade, unidade: prazo.quantidade ? prazo.unidade : tipoPrazo.unidade,
            diasDoTexto: prazo.quantidade !== null, doInteiroTeor: Boolean(doInteiroTeor) } : null,
          audiencia: sugerirAudiencia(i.teor),
          ia,
        },
      };
    });
  }

  /** Triagem em lote (backlog 46): ciência ou "não é do escritório" para várias de uma vez. */
  @Post('triar-lote')
  @HttpCode(200)
  async triarLote(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const acao = umDe(b.acao, 'a ação', ['ciencia', 'nao_e_do_escritorio'] as const)!;
    const ids = Array.isArray(b.ids) ? b.ids.map((x) => uuid(x, 'a intimação')!) : [];
    if (!ids.length || ids.length > 200) throw new BadRequestException('Escolha de 1 a 200 intimações.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'triar_intimacoes', 'Você não tem permissão para triar intimações.');
      const r = await c.query(
        `update app.intimacoes set status = 'arquivada', acao = $2, triada_por = app.usuario_atual(), triada_em = now()
          where id = any($1::uuid[]) and status in ('pendente', 'verificar') returning id`, [ids, acao]);
      return { triadas: r.rowCount ?? 0 };
    });
  }

  /**
   * Agenda a audiência citada na intimação (backlog 48): cria o compromisso ligado a ela, com o
   * responsável do processo como participante, e dá a intimação por triada.
   */
  /** "Sugerir com a IA": lê o teor e o inteiro teor e devolve prazo e tarefa preenchidos (backlog 141). */
  @Post(':id/sugestao-ia')
  @HttpCode(200)
  async sugestaoIa(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return await this.ia.sugerirAgora(ctx, id);
    } catch (erro) {
      if (erro instanceof ErroIa) throw new BadRequestException(erro.message);
      throw erro;
    }
  }

  @Post(':id/audiencia')
  async agendarAudiencia(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título', { max: 300 })!;
    const dia = data(b.data, 'a data')!;
    const hi = typeof b.horaInicio === 'string' && /^\d{2}:\d{2}$/.test(b.horaInicio) ? b.horaInicio : null;
    if (!hi) throw new BadRequestException('Informe o horário.');
    const modalidade = umDe(b.modalidade, 'a modalidade', ['presencial', 'virtual', 'hibrida'] as const, { obrigatorio: false }) ?? 'presencial';
    const link = texto(b.linkSala, 'o link da sala', { obrigatorio: false, max: 500 });
    if (link && !/^https:\/\//.test(link)) throw new BadRequestException('O link da sala precisa começar com https://');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'triar_intimacoes', 'Você não tem permissão para triar intimações.');
      const i = (await c.query<{ processo_id: string | null; status: string; responsavel_id: string | null }>(
        `select i.processo_id, i.status, pr.responsavel_id from app.intimacoes i left join app.processos pr on pr.id = i.processo_id where i.id = $1`, [id])).rows[0];
      if (!i) throw new NotFoundException('Intimação não encontrada.');
      if (!i.processo_id) throw new BadRequestException('Vincule a intimação a um processo antes de agendar.');
      const ev = await c.query<{ id: string }>(
        `insert into app.eventos (processo_id, intimacao_id, tipo, titulo, inicio, fim, modalidade, link_sala, criado_por)
         select $1, $2, 'audiencia', $3, ($4::date + $5::time) at time zone e.fuso_horario,
                ($4::date + $5::time + interval '1 hour') at time zone e.fuso_horario, $6, $7, app.usuario_atual()
           from app.escritorios e where e.id = app.tenant_atual() returning id`,
        [i.processo_id, id, titulo, dia, hi, modalidade, link]);
      const participantes = [...new Set([ctx.usuarioId, i.responsavel_id].filter((x): x is string => !!x))];
      for (const u of participantes) await c.query('insert into app.evento_participantes (evento_id, usuario_id) values ($1, $2)', [ev.rows[0]!.id, u]);
      if (i.status === 'pendente' || i.status === 'verificar') {
        await c.query(
          `update app.intimacoes set status = 'triada', acao = 'audiencia_agendada', triada_por = app.usuario_atual(), triada_em = now(),
                  criterio_match = case when criterio_match = 'incerto' then 'cnj_carteira' else criterio_match end where id = $1`, [id]);
      }
      await alertar(c, {
        destinatarioId: i.responsavel_id, nivel: 'alto', tipo: 'audiencia_agendada', titulo: `Audiência agendada: ${titulo}`,
        corpo: `${await quemSouEu(c)} agendou para ${dia.split('-').reverse().join('/')} às ${hi}.`,
        chave: `audiencia_agendada:${ev.rows[0]!.id}`, processoId: i.processo_id, intimacaoId: id,
      });
      return { id: ev.rows[0]!.id };
    });
  }

  /** Triagem sem prazo: ciência, não é do escritório, ou vincular a um processo da carteira. */
  @Post(':id/triar')
  async triar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const acao = umDe(b.acao, 'a ação', ['ciencia', 'nao_e_do_escritorio', 'vinculada'] as const)!;
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: acao === 'vinculada' });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'triar_intimacoes', 'Você não tem permissão para triar intimações.');
      if (acao === 'vinculada') {
        const r = await c.query(
          `update app.intimacoes set processo_id = $2, criterio_match = case when criterio_match = 'incerto' then 'cnj_carteira' else criterio_match end,
                  status = case when status = 'verificar' then 'pendente' else status end
            where id = $1 and status in ('pendente', 'verificar') returning id`,
          [id, processoId]);
        if (!r.rows[0]) throw new BadRequestException('Esta intimação já foi triada.');
        return { id };
      }
      const r = await c.query(
        `update app.intimacoes set status = 'arquivada', acao = $2, triada_por = app.usuario_atual(), triada_em = now()
          where id = $1 and status in ('pendente', 'verificar') returning id`,
        [id, acao]);
      if (!r.rows[0]) throw new BadRequestException('Esta intimação já foi triada.');
      return { id };
    });
  }
}
