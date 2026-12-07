import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';
import { vencimentoDoPrazo } from './sla.js';

const TIPOS = ['parecer', 'contrato', 'duvida', 'urgente', 'outro'] as const;
const ESTADOS = ['fila', 'em_andamento', 'aguardando_cliente', 'entregue', 'cancelada'] as const;

/**
 * Consultivo (backlog 391): a demanda que não é processo — parecer, contrato, dúvida. Tem fila,
 * responsável, prazo e entrega, e é ela que o prazo combinado com o cliente (390) mede.
 *
 * A primeira resposta é marcada sozinha no momento em que alguém do escritório mexe na demanda pela
 * primeira vez. Era o único jeito de o número valer: um campo "data da primeira resposta" para
 * preencher à mão viraria o número que o escritório quer mostrar, não o que aconteceu.
 */
@Controller('demandas')
@UseGuards(ContextoGuard)
export class DemandasController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(
    @Contexto() ctx: ContextoRequisicao,
    @Query('pessoaId') pessoaId?: string,
    @Query('estado') estado?: string,
    @Query('minhas') minhas?: string,
  ) {
    const pid = uuid(pessoaId, 'o cliente', { obrigatorio: false });
    const e = umDe(estado, 'o estado', ESTADOS, { obrigatorio: false });
    const so = minhas === 'sim';
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select d.id, d.tipo, d.titulo, d.estado, d.prazo, d.solicitante, d.criado_em,
              d.primeira_resposta_em, d.entregue_em, p.nome pessoa, u.nome responsavel,
              d.responsavel_id, o.titulo orcamento,
              coalesce((select sum(ap.minutos) from app.apontamentos ap where ap.demanda_id = d.id and ap.minutos is not null), 0)::int minutos,
              s.horas_resposta, s.horas_entrega, s.so_expediente
         from app.demandas d
         join app.pessoas p on p.id = d.pessoa_id
         left join app.usuarios u on u.id = d.responsavel_id
         left join app.orcamentos_caso o on o.id = d.orcamento_caso_id
         left join app.sla_cliente s on s.pessoa_id = d.pessoa_id and s.tipo = d.tipo
        where ($1::uuid is null or d.pessoa_id = $1)
          and ($2::text is null or d.estado = $2)
          and (not $3::boolean or d.responsavel_id = app.usuario_atual())
        order by (d.estado = 'fila') desc, coalesce(d.prazo, '9999-12-31'), d.criado_em
        limit 300`, [pid, e, so])).rows);
  }

  @Get(':id')
  async ver(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const d = (await c.query(
        `select d.*, p.nome pessoa, u.nome responsavel, doc.nome_arquivo documento
           from app.demandas d join app.pessoas p on p.id = d.pessoa_id
           left join app.usuarios u on u.id = d.responsavel_id
           left join app.documentos doc on doc.id = d.documento_id
          where d.id = $1`, [id])).rows[0];
      if (!d) throw new NotFoundException('Demanda não encontrada.');
      const horas = (await c.query(
        `select ap.id, ap.data, ap.minutos, ap.descricao, ap.faturavel, ap.diretriz_motivo, u.nome quem
           from app.apontamentos ap join app.usuarios u on u.id = ap.usuario_id
          where ap.demanda_id = $1 and ap.minutos is not null order by ap.data desc limit 200`, [id])).rows;
      const parceiros = (await c.query(
        'select id, nome, papel, o_que_faz from app.caso_parceiros where demanda_id = $1 order by nome', [id])).rows;
      return { demanda: d, horas, parceiros };
    });
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    const tipo = umDe(b.tipo, 'o tipo', TIPOS)!;
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ id: string; criado_em: string }>(
        `insert into app.demandas (pessoa_id, tipo, titulo, descricao, solicitante, responsavel_id, orcamento_caso_id, prazo)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id, criado_em`,
        [pessoaId, tipo, titulo,
          texto(b.descricao, 'a descrição', { max: 10_000, obrigatorio: false }),
          texto(b.solicitante, 'quem pediu', { max: 160, obrigatorio: false }),
          uuid(b.responsavelId, 'o responsável', { obrigatorio: false }),
          uuid(b.orcamentoId, 'o orçamento', { obrigatorio: false }),
          lerData(b.prazo, 'o prazo', { obrigatorio: false })])).rows[0]!;

      // Se há prazo combinado para este tipo, diz desde já quando a resposta e a entrega vencem.
      const sla = (await c.query<{ horas_resposta: number; horas_entrega: number | null; so_expediente: boolean }>(
        'select horas_resposta, horas_entrega, so_expediente from app.sla_cliente where pessoa_id = $1 and tipo = $2', [pessoaId, tipo])).rows[0];
      const exp = (await c.query<{ inicio: number; fim: number }>(
        `select extract(hour from expediente_inicio) * 60 + extract(minute from expediente_inicio) inicio,
                extract(hour from expediente_fim) * 60 + extract(minute from expediente_fim) fim
           from app.escritorios where id = app.tenant_atual()`)).rows[0];
      if (!sla) return { id: r.id, prazoCombinado: null };
      const expediente = { inicio: Number(exp?.inicio ?? 540), fim: Number(exp?.fim ?? 1080), dias: [1, 2, 3, 4, 5] };
      const base = new Date(r.criado_em);
      const venceResposta = sla.so_expediente
        ? vencimentoDoPrazo(base, sla.horas_resposta, expediente)
        : new Date(base.getTime() + sla.horas_resposta * 3_600_000);
      const venceEntrega = sla.horas_entrega === null ? null
        : sla.so_expediente ? vencimentoDoPrazo(base, sla.horas_entrega, expediente)
          : new Date(base.getTime() + sla.horas_entrega * 3_600_000);
      return {
        id: r.id,
        prazoCombinado: {
          resposta: venceResposta.toISOString(),
          entrega: venceEntrega?.toISOString() ?? null,
          soExpediente: sla.so_expediente,
        },
      };
    });
  }

  /**
   * Mexer na demanda. A primeira mexida de alguém do escritório marca a primeira resposta — é o que
   * o cliente combinou medir, e não pode depender de alguém lembrar de apertar um botão.
   */
  @Patch(':id')
  async alterar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    if ('estado' in b) campos.push(['estado', umDe(b.estado, 'o estado', ESTADOS)]);
    if ('responsavelId' in b) campos.push(['responsavel_id', uuid(b.responsavelId, 'o responsável', { obrigatorio: false })]);
    if ('prazo' in b) campos.push(['prazo', lerData(b.prazo, 'o prazo', { obrigatorio: false })]);
    if ('titulo' in b) campos.push(['titulo', texto(b.titulo, 'o título', { max: 200 })]);
    if ('descricao' in b) campos.push(['descricao', texto(b.descricao, 'a descrição', { max: 10_000, obrigatorio: false })]);
    if ('entrega' in b) campos.push(['entrega', texto(b.entrega, 'a entrega', { max: 20_000, obrigatorio: false })]);
    if ('documentoId' in b) campos.push(['documento_id', uuid(b.documentoId, 'o documento', { obrigatorio: false })]);
    if ('orcamentoId' in b) campos.push(['orcamento_caso_id', uuid(b.orcamentoId, 'o orçamento', { obrigatorio: false })]);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');

    const entregando = campos.some(([k, v]) => k === 'estado' && v === 'entregue');
    return this.banco.comEscritorio(ctx, async (c) => {
      const sets = campos.map(([k], i) => `${k} = $${i + 2}`);
      // A primeira resposta é a primeira vez que alguém daqui toca na demanda.
      sets.push('primeira_resposta_em = coalesce(primeira_resposta_em, now())');
      // A trava do banco exige que 'entregue' e a data andem juntas.
      if (entregando) sets.push('entregue_em = coalesce(entregue_em, now())');
      else if (campos.some(([k]) => k === 'estado')) sets.push('entregue_em = null');
      const r = (await c.query(
        `update app.demandas set ${sets.join(', ')} where id = $1 returning id, estado, primeira_resposta_em, entregue_em`,
        [id, ...campos.map(([, v]) => v)])).rows[0];
      if (!r) throw new NotFoundException('Demanda não encontrada.');
      return r;
    });
  }

  @Delete(':id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `delete from app.demandas where id = $1 and estado = 'fila'
        and not exists (select 1 from app.apontamentos ap where ap.demanda_id = $1)`, [id])).rowCount);
    if (!n) throw new NotFoundException('Demanda não encontrada (ou já tem hora apontada: cancele em vez de apagar).');
    return { ok: true };
  }
}
