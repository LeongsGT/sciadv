import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';
import { SatisfacaoEmpresaService } from './satisfacao.service.js';
import { conferirPecaCliente, type Diretriz, precisaAprovacao } from './diretrizes.js';
import { apurar, type Combinado, type Demanda, type Expediente, EXPEDIENTE_PADRAO, situacaoOrcamento } from './sla.js';

const num = (v: unknown, nome: string, { min = 0, max = 99_999_999, obrigatorio = true } = {}): number => {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Informe ${nome}.`);
    return 0;
  }
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`${nome}: valor inválido.`);
  return n;
};

const GATILHOS = ['recurso', 'acordo', 'despesa', 'peca', 'outro'] as const;

/** As diretrizes ativas de um cliente, no formato das funções puras. */
async function diretrizesDo(c: pg.PoolClient, pessoaId: string): Promise<Diretriz[]> {
  return (await c.query<Diretriz>(
    `select id, especie, titulo, tipo_tarefa_id "tipoTarefaId", faturavel,
            limite_minutos "limiteMinutos", limite_valor::float "limiteValor", gatilho, texto, proibido
       from app.diretrizes_cliente where pessoa_id = $1 and ativo order by titulo`, [pessoaId])).rows;
}

/** O expediente do escritório, que é o relógio do prazo combinado. */
async function expedienteDo(c: pg.PoolClient): Promise<Expediente> {
  const r = (await c.query<{ inicio: number; fim: number }>(
    `select extract(hour from expediente_inicio) * 60 + extract(minute from expediente_inicio) inicio,
            extract(hour from expediente_fim) * 60 + extract(minute from expediente_fim) fim
       from app.escritorios where id = app.tenant_atual()`)).rows[0];
  return r ? { inicio: Number(r.inicio), fim: Number(r.fim), dias: EXPEDIENTE_PADRAO.dias } : EXPEDIENTE_PADRAO;
}

/**
 * Cliente empresa (backlog 386 a 400): o orçamento aprovado, o prazo combinado medido, as
 * aprovações que esperam a palavra do cliente, a contingência no padrão do balanço dele, a reunião
 * de carteira e a satisfação por caso.
 */
@Controller('empresa')
@UseGuards(ContextoGuard, RecursoGuard)
@ExigirRecurso('empresa')
export class EmpresaController {
  constructor(private readonly banco: BancoService, private readonly satisfacaoEmpresa: SatisfacaoEmpresaService) {}

  /** Os clientes empresa, com o que está pendente em cada um: a tela abre por aqui. */
  @Get('clientes')
  async clientes(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select p.id, p.nome, p.documento,
              (select count(*)::int from app.demandas d where d.pessoa_id = p.id and d.estado in ('fila', 'em_andamento', 'aguardando_cliente')) demandas_abertas,
              (select count(*)::int from app.aprovacoes a where a.pessoa_id = p.id and a.estado = 'pendente') aprovacoes_pendentes,
              (select count(*)::int from app.diretrizes_cliente x where x.pessoa_id = p.id and x.ativo) diretrizes,
              (select count(*)::int from app.sla_cliente s where s.pessoa_id = p.id) prazos_combinados,
              (select count(*)::int from app.processos pr join app.processo_partes pp on pp.processo_id = pr.id
                where pp.pessoa_id = p.id and pp.eh_cliente and pr.status <> 'arquivado') processos
         from app.pessoas p
        where p.tipo = 'juridica' and p.eh_cliente
        order by p.nome limit 300`)).rows);
  }

  // --- Diretrizes na hora da peça (393) ---------------------------------------------------------

  @Post('clientes/:id/conferir-peca')
  async conferirPeca(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const corpo = texto(b.texto, 'o texto da peça', { max: 500_000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const d = await diretrizesDo(c, id);
      const pontos = conferirPecaCliente(corpo, d);
      return {
        pontos,
        aviso: pontos.some((p) => p.situacao === 'atencao')
          ? 'Há diretriz do cliente batendo no texto. Nada está travado: a decisão é de quem assina, mas vale conferir antes de enviar.'
          : d.length ? 'Nenhuma diretriz de redação do cliente foi contrariada.' : 'Este cliente não tem diretriz de redação cadastrada.',
      };
    });
  }

  // --- Orçamento por caso (387) -----------------------------------------------------------------

  @Get('orcamentos')
  async orcamentos(@Contexto() ctx: ContextoRequisicao, @Query('pessoaId') pessoaId?: string) {
    const pid = uuid(pessoaId, 'o cliente', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const linhas = (await c.query<{
        id: string; titulo: string; estado: string; horas_previstas: string | null; valor_previsto: string | null;
        aviso_pct: number; horas_feitas: string; gasto: string; pessoa: string; numero_cnj: string | null;
        aprovado_em: string | null; aprovado_por: string | null;
      }>(
        `select o.id, o.titulo, o.estado, o.horas_previstas::text, o.valor_previsto::text, o.aviso_pct,
                o.aprovado_em, o.aprovado_por, p.nome pessoa, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                coalesce((select sum(ap.minutos) from app.apontamentos ap
                           where ap.minutos is not null
                             and (ap.processo_id = o.processo_id
                                  or ap.demanda_id in (select d.id from app.demandas d where d.orcamento_caso_id = o.id))), 0) / 60.0 horas_feitas,
                coalesce((select sum(ap.minutos / 60.0 * coalesce(vh.valor, 0)) from app.apontamentos ap
                           left join app.valores_hora vh on vh.usuario_id = ap.usuario_id
                           where ap.minutos is not null and ap.faturavel
                             and (ap.processo_id = o.processo_id
                                  or ap.demanda_id in (select d.id from app.demandas d where d.orcamento_caso_id = o.id))), 0) gasto
           from app.orcamentos_caso o
           join app.pessoas p on p.id = o.pessoa_id
           left join app.processos pr on pr.id = o.processo_id
          where ($1::uuid is null or o.pessoa_id = $1) order by o.criado_em desc limit 300`, [pid])).rows;
      return linhas.map((l) => ({
        ...l,
        horas_feitas: Math.round(Number(l.horas_feitas) * 100) / 100,
        gasto: Math.round(Number(l.gasto) * 100) / 100,
        situacao: situacaoOrcamento(
          l.horas_previstas === null ? null : Number(l.horas_previstas),
          l.valor_previsto === null ? null : Number(l.valor_previsto),
          Number(l.horas_feitas), Number(l.gasto), l.aviso_pct),
      }));
    });
  }

  @Post('orcamentos')
  async criarOrcamento(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    const horas = b.horasPrevistas ? num(b.horasPrevistas, 'as horas previstas', { min: 0.25, max: 100_000 }) : null;
    const valor = b.valorPrevisto ? num(b.valorPrevisto, 'o valor previsto', { min: 0.01, max: 100_000_000 }) : null;
    if (horas === null && valor === null) throw new BadRequestException('Informe as horas previstas, o valor previsto, ou os dois.');
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `insert into app.orcamentos_caso (pessoa_id, processo_id, titulo, escopo, horas_previstas, valor_previsto, aviso_pct)
       values ($1, $2, $3, $4, $5, $6, $7) returning id, titulo, estado`,
      [pessoaId, uuid(b.processoId, 'o processo', { obrigatorio: false }), titulo,
        texto(b.escopo, 'o escopo', { max: 4000, obrigatorio: false }), horas, valor,
        b.avisoPct ? num(b.avisoPct, 'o percentual do aviso', { min: 10, max: 200 }) : 80])).rows[0]);
  }

  /** Mandar para o cliente, registrar o que ele respondeu, ou encerrar. */
  @Patch('orcamentos/:id')
  async moverOrcamento(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const estado = umDe(b.estado, 'o estado', ['enviado', 'aprovado', 'recusado', 'encerrado'] as const)!;
    const aprovadoPor = texto(b.aprovadoPor, 'quem aprovou', { max: 160, obrigatorio: false });
    if (estado === 'aprovado' && !aprovadoPor) throw new BadRequestException('Informe quem aprovou, do lado do cliente: é o que sustenta a cobrança depois.');
    const motivo = texto(b.motivo, 'o motivo da recusa', { max: 1000, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.orcamentos_caso set estado = $2,
                enviado_em = case when $2 = 'enviado' then now() else enviado_em end,
                aprovado_em = case when $2 = 'aprovado' then now() else null end,
                aprovado_por = case when $2 = 'aprovado' then $3 else aprovado_por end,
                recusado_motivo = case when $2 = 'recusado' then $4 else recusado_motivo end
          where id = $1 returning id, estado`, [id, estado, aprovadoPor, motivo]);
      if (!r.rowCount) throw new NotFoundException('Orçamento não encontrado.');
      return r.rows[0];
    });
  }

  // --- Aprovações do cliente (394) --------------------------------------------------------------

  @Get('aprovacoes')
  async aprovacoes(@Contexto() ctx: ContextoRequisicao, @Query('pessoaId') pessoaId?: string, @Query('estado') estado?: string) {
    const pid = uuid(pessoaId, 'o cliente', { obrigatorio: false });
    const e = umDe(estado, 'o estado', ['pendente', 'aprovada', 'recusada', 'vencida'] as const, { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select a.id, a.tipo, a.titulo, a.justificativa, a.valor::float valor, a.prazo, a.estado,
              a.pedida_em, a.decidida_em, a.decidida_por, a.resposta,
              p.nome pessoa, app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome pedida_por
         from app.aprovacoes a
         join app.pessoas p on p.id = a.pessoa_id
         join app.usuarios u on u.id = a.pedida_por
         left join app.processos pr on pr.id = a.processo_id
        where ($1::uuid is null or a.pessoa_id = $1) and ($2::text is null or a.estado = $2)
        order by (a.estado = 'pendente') desc, a.pedida_em desc limit 300`, [pid, e])).rows);
  }

  /**
   * Pede a autorização. Antes de criar, diz se a diretriz do cliente realmente exige: pedir
   * autorização que o cliente não pediu atrasa o caso de graça.
   */
  @Post('aprovacoes')
  async pedirAprovacao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    const tipo = umDe(b.tipo, 'o tipo', GATILHOS)!;
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    const valor = b.valor ? num(b.valor, 'o valor', { max: 100_000_000 }) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const exige = precisaAprovacao(await diretrizesDo(c, pessoaId), tipo, valor);
      const r = (await c.query<{ id: string }>(
        `insert into app.aprovacoes (pessoa_id, processo_id, demanda_id, tipo, titulo, justificativa, valor, prazo)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [pessoaId, uuid(b.processoId, 'o processo', { obrigatorio: false }), uuid(b.demandaId, 'a demanda', { obrigatorio: false }),
          tipo, titulo, texto(b.justificativa, 'a justificativa', { max: 4000, obrigatorio: false }), valor,
          lerData(b.prazo, 'o prazo', { obrigatorio: false })])).rows[0]!;
      return {
        id: r.id,
        exigidoPelaDiretriz: exige ? exige.titulo : null,
        recado: exige
          ? `Pedido registrado. A diretriz "${exige.titulo}" exige esta autorização.`
          : 'Pedido registrado. Nenhuma diretriz deste cliente exige autorização para isto — se foi por cautela, está certo; se foi por hábito, dá para seguir sem esperar.',
      };
    });
  }

  /** O cliente também pode responder por telefone: a resposta é registrada por quem atendeu. */
  @Patch('aprovacoes/:id')
  async decidirAprovacao(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const estado = umDe(b.estado, 'a decisão', ['aprovada', 'recusada'] as const)!;
    const quem = texto(b.decididaPor, 'quem decidiu, do lado do cliente', { max: 160 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.aprovacoes set estado = $2, decidida_em = now(), decidida_por = $3, resposta = $4
          where id = $1 and estado = 'pendente' returning id, estado`,
        [id, estado, quem, texto(b.resposta, 'a resposta', { max: 2000, obrigatorio: false })]);
      if (!r.rowCount) throw new NotFoundException('Pedido não encontrado ou já decidido.');
      return r.rows[0];
    });
  }

  // --- Prazo combinado, medido (390) ------------------------------------------------------------

  @Get('clientes/:id/prazo-combinado')
  async prazoCombinado(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Query('dias') dias?: string) {
    const janela = Math.min(730, Math.max(7, Number(dias) || 90));
    return this.banco.comEscritorio(ctx, async (c) => {
      const combinados = (await c.query<Combinado>(
        `select tipo, horas_resposta "horasResposta", horas_entrega "horasEntrega", so_expediente "soExpediente"
           from app.sla_cliente where pessoa_id = $1 order by tipo`, [id])).rows;
      if (!combinados.length) {
        return { combinados: [], apuracao: [], aviso: 'Este cliente não tem prazo de resposta combinado. Cadastre em Áreas → Prazo de resposta combinado, e o portal dele passa a mostrar o cumprimento.' };
      }
      const demandas = (await c.query<Demanda>(
        `select id, tipo, titulo, criado_em "criadoEm", primeira_resposta_em "primeiraRespostaEm", entregue_em "entregueEm"
           from app.demandas where pessoa_id = $1 and criado_em > now() - make_interval(days => $2::int)`, [id, janela])).rows;
      return { dias: janela, combinados, apuracao: apurar(demandas, combinados, await expedienteDo(c)), aviso: null };
    });
  }

  // --- Contingência no padrão do cliente (395) --------------------------------------------------

  @Get('clientes/:id/contingencia')
  async contingencia(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query(`select 1 from app.pessoas where id = $1 and app.pode('financeiro')`, [id])).rowCount) {
        throw new NotFoundException('Cliente não encontrado (a contingência é financeiro: precisa da permissão).');
      }
      const cfg = (await c.query<{ mapa_risco: Record<string, string>; provisiona: string[]; observacao: string | null }>(
        'select mapa_risco, provisiona, observacao from app.contingencia_cliente where pessoa_id = $1', [id])).rows[0]
        ?? { mapa_risco: { alto: 'Provável', medio: 'Possível', baixo: 'Remoto' }, provisiona: ['alto'], observacao: null };
      const faixas = (await c.query<{ risco: string; n: number; valor: string }>(
        `select coalesce(pr.risco, 'sem classificação') risco, count(*)::int n, coalesce(sum(pr.valor_provisionado), 0)::text valor
           from app.processos pr
           join app.processo_partes pp on pp.processo_id = pr.id
          where pp.pessoa_id = $1 and pp.eh_cliente and pr.status <> 'arquivado'
          group by 1 order by 1`, [id])).rows;
      const hoje = (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const linhas = faixas.map((f) => ({
        risco: f.risco,
        rotulo: cfg.mapa_risco[f.risco] ?? f.risco,
        provisiona: cfg.provisiona.includes(f.risco),
        processos: f.n,
        valor: Number(f.valor),
      }));
      return {
        dataCorte: hoje,
        padraoDoCliente: Object.keys(cfg.mapa_risco).length > 0,
        observacao: cfg.observacao,
        linhas,
        totalProvisionado: Math.round(linhas.filter((l) => l.provisiona).reduce((s, l) => s + l.valor, 0) * 100) / 100,
        totalInformado: Math.round(linhas.filter((l) => !l.provisiona).reduce((s, l) => s + l.valor, 0) * 100) / 100,
      };
    });
  }

  // --- Reunião periódica de carteira (400) ------------------------------------------------------

  @Get('clientes/:id/reunioes')
  async reunioes(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select r.id, r.data_hora, r.participantes, r.pauta, r.ata, r.realizada_em,
              (select count(*)::int from app.reuniao_compromissos x where x.reuniao_id = r.id) compromissos,
              (select count(*)::int from app.reuniao_compromissos x where x.reuniao_id = r.id and x.concluido_em is null) abertos
         from app.reunioes_carteira r where r.pessoa_id = $1 order by r.data_hora desc limit 100`, [id])).rows);
  }

  /**
   * Marca a reunião com a pauta tirada do sistema. A pauta é congelada no momento em que a reunião
   * é criada: na conversa, o que vale é o que estava na mesa, não o que mudou depois.
   */
  @Post('clientes/:id/reunioes')
  async criarReuniao(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const quando = texto(b.dataHora, 'a data e a hora', { max: 40 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const pauta = await this.montarPauta(c, id);
      const r = (await c.query<{ id: string }>(
        'insert into app.reunioes_carteira (pessoa_id, data_hora, participantes, pauta) values ($1, $2, $3, $4) returning id',
        [id, quando, texto(b.participantes, 'os participantes', { max: 2000, obrigatorio: false }), JSON.stringify(pauta)])).rows[0]!;
      return { id: r.id, pauta };
    });
  }

  /** A pauta antes de marcar, para quem quiser só olhar. */
  @Get('clientes/:id/pauta')
  async pauta(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, (c) => this.montarPauta(c, id));
  }

  private async montarPauta(c: pg.PoolClient, pessoaId: string) {
    const um = async (sql: string) => (await c.query(sql, [pessoaId])).rows;
    return {
      decididos: await um(
        `select app.cnj_formatar(pr.numero_cnj) numero, pr.resultado, pr.fase
           from app.processos pr join app.processo_partes pp on pp.processo_id = pr.id
          where pp.pessoa_id = $1 and pp.eh_cliente and pr.resultado is not null
            and pr.atualizado_em > now() - interval '90 days' limit 20`),
      audiencias: await um(
        `select ev.inicio, ev.titulo, app.cnj_formatar(pr.numero_cnj) numero
           from app.eventos ev join app.processos pr on pr.id = ev.processo_id
           join app.processo_partes pp on pp.processo_id = pr.id
          where pp.pessoa_id = $1 and pp.eh_cliente and ev.cancelado_em is null
            and ev.tipo = 'audiencia' and ev.inicio > now() order by ev.inicio limit 20`),
      aprovacoesPendentes: await um(
        `select titulo, tipo, valor::float valor, pedida_em from app.aprovacoes
          where pessoa_id = $1 and estado = 'pendente' order by pedida_em limit 20`),
      demandasAbertas: await um(
        `select titulo, tipo, estado, prazo from app.demandas
          where pessoa_id = $1 and estado in ('fila', 'em_andamento', 'aguardando_cliente')
          order by coalesce(prazo, '9999-12-31') limit 30`),
      orcamentosNoLimite: await um(
        `select o.titulo, o.horas_previstas::float "horasPrevistas",
                round(coalesce((select sum(ap.minutos) from app.apontamentos ap
                                 where ap.minutos is not null and ap.processo_id = o.processo_id), 0) / 60.0, 2)::float "horasFeitas"
           from app.orcamentos_caso o where o.pessoa_id = $1 and o.estado = 'aprovado' limit 20`),
      compromissosAnteriores: await um(
        `select cm.o_que, cm.de_quem, cm.prazo, cm.concluido_em from app.reuniao_compromissos cm
           join app.reunioes_carteira r on r.id = cm.reuniao_id
          where r.pessoa_id = $1 and cm.concluido_em is null order by coalesce(cm.prazo, '9999-12-31') limit 20`),
    };
  }

  /** A ata e os compromissos. Cada compromisso nosso vira tarefa: é isso que faz a reunião valer. */
  @Patch('reunioes/:id')
  async fecharReuniao(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const ata = texto(b.ata, 'a ata', { max: 20_000, obrigatorio: false });
    const compromissos = (Array.isArray(b.compromissos) ? b.compromissos : []).map((x, i) => {
      const o = x as Record<string, unknown>;
      return {
        o_que: texto(o.oQue, `o compromisso ${i + 1}`, { max: 300 })!,
        de_quem: umDe(o.deQuem, 'de quem é o compromisso', ['nosso', 'cliente'] as const, { obrigatorio: false }) ?? 'nosso',
        prazo: lerData(o.prazo, 'o prazo', { obrigatorio: false }),
        responsavelId: uuid(o.responsavelId, 'o responsável', { obrigatorio: false }),
      };
    });
    if (compromissos.length > 50) throw new BadRequestException('No máximo 50 compromissos por reunião.');

    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ id: string; pessoa_id: string }>(
        `update app.reunioes_carteira set ata = coalesce($2, ata), realizada_em = coalesce(realizada_em, now())
          where id = $1 returning id, pessoa_id`, [id, ata])).rows[0];
      if (!r) throw new NotFoundException('Reunião não encontrada.');
      const tarefas: string[] = [];
      for (const cm of compromissos) {
        let tarefaId: string | null = null;
        if (cm.de_quem === 'nosso') {
          tarefaId = (await c.query<{ id: string }>(
            `insert into app.tarefas (titulo, descricao, status, responsavel_id, data_interna, criado_por)
             values ($1, $2, 'a_fazer', coalesce($3, app.usuario_atual()), $4, app.usuario_atual()) returning id`,
            [cm.o_que.slice(0, 200), 'Compromisso da reunião de carteira com o cliente.', cm.responsavelId,
              cm.prazo ? `${cm.prazo}T18:00:00` : null])).rows[0]!.id;
          tarefas.push(tarefaId);
        }
        await c.query(
          'insert into app.reuniao_compromissos (reuniao_id, o_que, de_quem, prazo, tarefa_id) values ($1, $2, $3, $4, $5)',
          [id, cm.o_que, cm.de_quem, cm.prazo, tarefaId]);
      }
      return {
        ok: true, compromissos: compromissos.length, tarefas: tarefas.length, tarefaIds: tarefas,
        recado: tarefas.length
          ? `${tarefas.length} compromisso(s) nosso(s) virou(viraram) tarefa com responsável e prazo.`
          : 'Ata guardada.',
      };
    });
  }

  // --- Satisfação do cliente empresa (399) ------------------------------------------------------

  /**
   * A satisfação por caso e por período. Sai das pesquisas que já existem (item 265), agrupadas do
   * jeito que o sócio responsável precisa: por caso, para saber onde doeu, e por período, para
   * saber se está melhorando.
   */
  @Get('clientes/:id/satisfacao')
  async satisfacao(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Query('meses') meses?: string) {
    const janela = Math.min(60, Math.max(3, Number(meses) || 12));
    return this.banco.comEscritorio(ctx, async (c) => {
      const porCaso = (await c.query(
        `select app.cnj_formatar(pr.numero_cnj) numero, pr.classe, n.marco,
                count(*) filter (where n.nota is not null)::int respostas,
                round(avg(n.nota) filter (where n.nota is not null), 1)::float media,
                min(n.nota)::int pior, max(n.respondida_em) ultima,
                (array_agg(n.comentario order by n.respondida_em desc nulls last)
                   filter (where n.comentario is not null))[1] ultimo_comentario,
                u.nome responsavel
           from app.pesquisas_nps n
           left join app.processos pr on pr.id = n.processo_id
           left join app.usuarios u on u.id = pr.responsavel_id
          where n.pessoa_id = $1 and n.enviada_em > now() - make_interval(months => $2::int)
          group by 1, 2, 3, u.nome order by media nulls last limit 100`, [id, janela])).rows;
      const porPeriodo = (await c.query(
        `select to_char(date_trunc('month', n.respondida_em), 'MM/YYYY') mes,
                count(*)::int respostas, round(avg(n.nota), 1)::float media,
                count(*) filter (where n.nota >= 9)::int promotores,
                count(*) filter (where n.nota <= 6)::int detratores
           from app.pesquisas_nps n
          where n.pessoa_id = $1 and n.respondida_em is not null
            and n.respondida_em > now() - make_interval(months => $2::int)
          group by date_trunc('month', n.respondida_em) order by date_trunc('month', n.respondida_em)`, [id, janela])).rows;
      const enviadas = (await c.query<{ n: string; r: string }>(
        `select count(*) n, count(*) filter (where respondida_em is not null) r from app.pesquisas_nps
          where pessoa_id = $1 and enviada_em > now() - make_interval(months => $2::int)`, [id, janela])).rows[0]!;
      return {
        meses: janela, porCaso,
        porPeriodo: porPeriodo.map((p) => ({
          ...(p as Record<string, unknown>),
          nps: Math.round((((p as { promotores: number }).promotores - (p as { detratores: number }).detratores) / Math.max(1, (p as { respostas: number }).respostas)) * 100),
        })),
        enviadas: Number(enviadas.n), respondidas: Number(enviadas.r),
        aviso: Number(enviadas.n) === 0
          ? 'Nenhuma pesquisa foi enviada a este cliente no período. A satisfação do cliente empresa é por caso: mande no fim de cada um.'
          : null,
      };
    });
  }

  /**
   * Manda agora ao sócio responsável o resumo de um mês (o do mês anterior, sem dizer qual). O vigia
   * faz o mesmo sozinho todo começo de mês; este é para quando o sócio quer antes.
   */
  @Post('clientes/:id/satisfacao/enviar')
  async enviarSatisfacao(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(id, 'o cliente')!;
    const mesInformado = b.mes === undefined ? null : String(b.mes);
    if (mesInformado !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mesInformado)) throw new BadRequestException('Informe o mês como AAAA-MM.');
    const mes = await this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      if (!(await c.query(`select 1 from app.pessoas where id = $1 and tipo = 'juridica' and eh_cliente`, [pessoaId])).rowCount) {
        throw new NotFoundException('Cliente empresa não encontrado.');
      }
      return mesInformado ? `${mesInformado}-01`
        : (await c.query<{ m: string }>(`select (date_trunc('month', now() at time zone fuso_horario) - interval '1 month')::date::text m from app.escritorios where id = app.tenant_atual()`)).rows[0]!.m;
    });
    const reenviar = b.reenviar === true || b.reenviar === 'true' || b.reenviar === 'sim';
    const r = await this.satisfacaoEmpresa.enviar(ctx.escritorioId, pessoaId, mes, { reenviar });
    return {
      mes: mes.slice(0, 7), destinatarios: r.destinatarios, emails: r.emails, jaEnviado: r.jaEnviado,
      respostas: r.resumo.respostas, media: r.resumo.media, nps: r.resumo.nps,
      ...(r.jaEnviado ? { aviso: 'O resumo deste mês já foi enviado ao sócio responsável. Para mandar outra vez, marque o reenvio.' } : {}),
    };
  }

  // --- Jurídico interno (397) -------------------------------------------------------------------

  /** Liga o modo "jurídico interno": muda o vocabulário da tela e abre o controle dos externos. */
  @Patch('modo-juridico-interno')
  async modoJuridico(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ligado = b.ligado === true || b.ligado === 'true';
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      await c.query('update app.escritorios set modo_juridico_interno = $1 where id = app.tenant_atual()', [ligado]);
      return {
        ligado,
        recado: ligado
          ? 'Modo jurídico interno ligado: as áreas internas entram como clientes e os escritórios externos entram como parceiros do caso, com o que cada um faz e quanto custa.'
          : 'Modo jurídico interno desligado.',
      };
    });
  }
}
