import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';

const STATUS = ['a_fazer', 'em_elaboracao', 'em_revisao', 'aguardando_protocolo', 'concluida', 'cancelada'] as const;

@Controller('tarefas')
@UseGuards(ContextoGuard)
export class TarefasController {
  constructor(private readonly banco: BancoService) {}

  /** Quadro de tarefas. escopo=minhas (responsável ou revisor) ou todas. */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('escopo') escopo?: string) {
    const minhas = escopo !== 'todas';
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select t.id, t.titulo, t.descricao, t.status, t.prioridade, t.data_interna, t.etapa_ordem,
                t.responsavel_id, t.revisor_id, r.nome responsavel, v.nome revisor,
                t.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, p.descricao prazo, p.data_vencimento
           from app.tarefas t
           left join app.usuarios r on r.id = t.responsavel_id
           left join app.usuarios v on v.id = t.revisor_id
           left join app.processos pr on pr.id = t.processo_id
           left join app.prazos p on p.id = t.prazo_id
          where t.status not in ('cancelada')
            and (t.status <> 'concluida' or t.concluida_em > now() - interval '7 days')
            and (not $1 or t.responsavel_id = app.usuario_atual() or t.revisor_id = app.usuario_atual())
          order by t.prioridade, t.data_interna nulls last, t.criado_em`,
        [minhas],
      )).rows,
    );
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título da tarefa', { max: 300 })!;
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 5000 });
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const responsavelId = uuid(b.responsavelId, 'o responsável', { obrigatorio: false }) ?? ctx.usuarioId;
    const revisorId = uuid(b.revisorId, 'o revisor', { obrigatorio: false });
    const prazoFinal = data(b.dataInterna, 'a data interna', { obrigatorio: false });
    const prioridade = b.prioridade ? inteiro(b.prioridade, 'A prioridade', { min: 1, max: 4 }) : 2;
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `insert into app.tarefas (titulo, descricao, processo_id, responsavel_id, revisor_id, prioridade, data_interna, criado_por)
         select $1, $2, $3, $4, $5, $6, case when $7::date is null then null else ($7::date + time '18:00') at time zone e.fuso_horario end,
                app.usuario_atual()
           from app.escritorios e where e.id = app.tenant_atual()
         returning id`,
        [titulo, descricao, processoId, responsavelId, revisorId, prioridade, prazoFinal]);
      const id = rows[0]!.id;
      await alertar(c, {
        destinatarioId: responsavelId, nivel: prioridade === 1 ? 'alto' : 'medio', tipo: 'tarefa_atribuida',
        titulo: `Nova tarefa para você: ${titulo}`, corpo: `${await quemSouEu(c)} delegou esta tarefa a você.`,
        chave: `tarefa_atribuida:${id}:${responsavelId}`, processoId, tarefaId: id,
      });
      return { id };
    });
  }

  /** Muda status, responsável, revisor, prioridade ou data. "Devolver" = voltar da revisão para elaboração. */
  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    let novoStatus: string | null = null;
    if ('status' in b) {
      novoStatus = umDe(b.status, 'o status', STATUS);
      campos.push(['status', novoStatus]);
      campos.push(['concluida_em', novoStatus === 'concluida' ? new Date() : null]);
    }
    if ('responsavelId' in b) campos.push(['responsavel_id', uuid(b.responsavelId, 'o responsável', { obrigatorio: false })]);
    if ('revisorId' in b) campos.push(['revisor_id', uuid(b.revisorId, 'o revisor', { obrigatorio: false })]);
    if ('prioridade' in b) campos.push(['prioridade', inteiro(b.prioridade, 'A prioridade', { min: 1, max: 4 })]);
    if ('titulo' in b) campos.push(['titulo', texto(b.titulo, 'o título', { max: 300 })]);
    if (campos.length === 0) throw new BadRequestException('Nada para alterar.');

    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = await c.query<{ status: string; titulo: string; responsavel_id: string | null; revisor_id: string | null; processo_id: string | null }>(
        'select status, titulo, responsavel_id, revisor_id, processo_id from app.tarefas where id = $1', [id]);
      if (!atual.rows[0]) throw new NotFoundException('Tarefa não encontrada.');
      if (atual.rows[0].status === 'bloqueada' && novoStatus && novoStatus !== 'cancelada') {
        throw new BadRequestException('Esta etapa só é liberada quando a anterior for concluída.');
      }
      const devolucao = atual.rows[0].status === 'em_revisao' && novoStatus === 'em_elaboracao';
      const sets = campos.map(([col], i) => `${col} = $${i + 2}`).join(', ');
      await c.query(
        `update app.tarefas set ${sets}${devolucao ? ', devolucoes = devolucoes + 1' : ''} where id = $1`,
        [id, ...campos.map(([, v]) => v)]);
      await this.avisar(c, id, atual.rows[0], b, novoStatus, devolucao);
      return { id };
    });
  }

  /** Alertas da mudança: nova atribuição, envio para revisão, devolução e etapa liberada. */
  private async avisar(c: import('pg').PoolClient, id: string,
                       antes: { status: string; titulo: string; responsavel_id: string | null; revisor_id: string | null; processo_id: string | null },
                       b: Record<string, unknown>, novoStatus: string | null, devolucao: boolean) {
    const eu = await quemSouEu(c);
    const base = { processoId: antes.processo_id, tarefaId: id };
    const novoResp = 'responsavelId' in b ? (b.responsavelId as string | null) : antes.responsavel_id;
    if ('responsavelId' in b && novoResp && novoResp !== antes.responsavel_id) {
      await alertar(c, { ...base, destinatarioId: novoResp, nivel: 'medio', tipo: 'tarefa_atribuida',
        titulo: `Nova tarefa para você: ${antes.titulo}`, corpo: `${eu} passou esta tarefa para você.`,
        chave: `tarefa_atribuida:${id}:${novoResp}` });
    }
    if (novoStatus === 'em_revisao' && antes.status !== 'em_revisao') {
      await alertar(c, { ...base, destinatarioId: antes.revisor_id, nivel: 'alto', tipo: 'revisao_pendente',
        titulo: `Para revisar: ${antes.titulo}`, corpo: `${eu} enviou para sua revisão.`,
        chave: `revisao_pendente:${id}:${Date.now()}` });
    }
    if (devolucao) {
      await alertar(c, { ...base, destinatarioId: novoResp, nivel: 'alto', tipo: 'tarefa_devolvida',
        titulo: `Devolvida na revisão: ${antes.titulo}`, corpo: `${eu} devolveu para ajustes.`,
        chave: `tarefa_devolvida:${id}:${Date.now()}` });
    }
    if (novoStatus === 'concluida') {
      const proximas = await c.query<{ id: string; titulo: string; responsavel_id: string | null }>(
        `select id, titulo, responsavel_id from app.tarefas where depende_de_id = $1 and status = 'a_fazer'`, [id]);
      for (const t of proximas.rows) {
        await alertar(c, { processoId: antes.processo_id, tarefaId: t.id, destinatarioId: t.responsavel_id, nivel: 'medio',
          tipo: 'etapa_liberada', titulo: `Sua vez: ${t.titulo}`, corpo: `${eu} concluiu a etapa anterior (${antes.titulo}).`,
          chave: `etapa_liberada:${t.id}` });
      }
    }
  }
}
