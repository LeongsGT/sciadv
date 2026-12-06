import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';

const STATUS = ['a_fazer', 'em_elaboracao', 'em_revisao', 'aguardando_protocolo', 'concluida', 'cancelada'] as const;
const RECORRENCIAS = ['diaria', 'semanal', 'quinzenal', 'mensal'] as const;
const INTERVALO: Record<string, string> = { diaria: '1 day', semanal: '7 days', quinzenal: '14 days', mensal: '1 month' };

/** Checklist da tarefa: até 50 itens [{texto, feito}]. */
function lerChecklist(v: unknown): { texto: string; feito: boolean }[] {
  if (!Array.isArray(v)) throw new BadRequestException('Checklist inválido.');
  if (v.length > 50) throw new BadRequestException('O checklist pode ter no máximo 50 itens.');
  return v.map((i) => {
    const t = typeof i?.texto === 'string' ? i.texto.trim() : '';
    if (!t || t.length > 300) throw new BadRequestException('Cada item do checklist precisa de um texto (até 300 caracteres).');
    return { texto: t, feito: i.feito === true };
  });
}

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
        `select t.id, t.titulo, t.descricao, t.status, t.prioridade, t.data_interna, t.etapa_ordem, t.posicao_kanban,
                t.delegada_em, t.aceita_em, t.pontos, dl.nome delegada_por,
                t.recorrencia, jsonb_array_length(t.checklist) checklist_total,
                (select count(*)::int from jsonb_array_elements(t.checklist) i where (i->>'feito')::boolean) checklist_feitos,
                (select count(*)::int from app.comentarios cm where cm.tarefa_id = t.id) comentarios,
                t.responsavel_id, t.revisor_id, r.nome responsavel, v.nome revisor,
                t.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, p.descricao prazo, p.data_vencimento
           from app.tarefas t
           left join app.usuarios r on r.id = t.responsavel_id
           left join app.usuarios v on v.id = t.revisor_id
           left join app.processos pr on pr.id = t.processo_id
           left join app.prazos p on p.id = t.prazo_id
           left join app.usuarios dl on dl.id = t.delegada_por
          where t.status not in ('cancelada')
            and (t.status <> 'concluida' or t.concluida_em > now() - interval '7 days')
            and (not $1 or t.responsavel_id = app.usuario_atual() or t.revisor_id = app.usuario_atual())
          order by t.posicao_kanban, t.prioridade, t.data_interna nulls last, t.criado_em`,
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
    const recorrencia = umDe(b.recorrencia, 'a recorrência', RECORRENCIAS, { obrigatorio: false });
    if (recorrencia && !prazoFinal) throw new BadRequestException('Tarefa recorrente precisa da data da primeira vez ("Fazer até").');
    const recorrenciaAte = data(b.recorrenciaAte, 'o fim da recorrência', { obrigatorio: false });
    const checklist = b.checklist !== undefined ? lerChecklist(b.checklist) : [];
    // 341: o tipo da tarefa diz quanto ela vale; os pontos ficam congelados aqui, para mudar o peso
    // depois não reescrever o que já foi feito. 358: delegar a outra pessoa espera o "recebi".
    const tipoTarefaId = uuid(b.tipoTarefaId, 'o tipo da tarefa', { obrigatorio: false });
    const delegada = responsavelId !== ctx.usuarioId;
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `insert into app.tarefas (titulo, descricao, processo_id, responsavel_id, revisor_id, prioridade, data_interna,
                                  recorrencia, recorrencia_ate, checklist, criado_por, tipo_tarefa_id, pontos,
                                  delegada_em, delegada_por)
         select $1, $2, $3, $4, $5, $6, case when $7::date is null then null else ($7::date + time '18:00') at time zone e.fuso_horario end,
                $8, $9, $10, app.usuario_atual(), $11,
                (select tt.pontos from app.tipos_tarefa tt where tt.id = $11),
                case when $12 and coalesce((select exigir_aceite from app.config_equipe), false) then now() end,
                case when $12 and coalesce((select exigir_aceite from app.config_equipe), false) then app.usuario_atual() end
           from app.escritorios e where e.id = app.tenant_atual()
         returning id`,
        [titulo, descricao, processoId, responsavelId, revisorId, prioridade, prazoFinal, recorrencia, recorrenciaAte, JSON.stringify(checklist), tipoTarefaId, delegada]);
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
    if ('responsavelId' in b) {
      const novo = uuid(b.responsavelId, 'o responsável', { obrigatorio: false });
      campos.push(['responsavel_id', novo]);
      // 358: passar a tarefa para outra pessoa recomeça a espera do "recebi".
      if (novo && novo !== ctx.usuarioId) {
        campos.push(['delegada_em', new Date()]);
        campos.push(['delegada_por', ctx.usuarioId]);
        campos.push(['aceita_em', null]);
        campos.push(['devolvida_em', null]);
      }
    }
    // 341: trocar o tipo troca o peso da tarefa daqui para a frente.
    if ('tipoTarefaId' in b) campos.push(['tipo_tarefa_id', uuid(b.tipoTarefaId, 'o tipo da tarefa', { obrigatorio: false })]);
    if ('revisorId' in b) campos.push(['revisor_id', uuid(b.revisorId, 'o revisor', { obrigatorio: false })]);
    if ('prioridade' in b) campos.push(['prioridade', inteiro(b.prioridade, 'A prioridade', { min: 1, max: 4 })]);
    if ('titulo' in b) campos.push(['titulo', texto(b.titulo, 'o título', { max: 300 })]);
    if ('descricao' in b) campos.push(['descricao', texto(b.descricao, 'a descrição', { obrigatorio: false, max: 5000 })]);
    if ('checklist' in b) campos.push(['checklist', JSON.stringify(lerChecklist(b.checklist))]);
    if ('posicao' in b) {
      const pos = Number(b.posicao);
      if (!Number.isFinite(pos)) throw new BadRequestException('Posição inválida.');
      campos.push(['posicao_kanban', pos]);
    }
    if ('recorrencia' in b) campos.push(['recorrencia', umDe(b.recorrencia, 'a recorrência', RECORRENCIAS, { obrigatorio: false })]);
    let novaData: string | null | undefined;
    if ('dataInterna' in b) novaData = data(b.dataInterna, 'a data', { obrigatorio: false });
    if (campos.length === 0 && novaData === undefined) throw new BadRequestException('Nada para alterar.');

    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = await c.query<{ status: string; titulo: string; responsavel_id: string | null; revisor_id: string | null; processo_id: string | null }>(
        'select status, titulo, responsavel_id, revisor_id, processo_id from app.tarefas where id = $1', [id]);
      if (novaData !== undefined) {
        await c.query(
          `update app.tarefas t set data_interna = case when $2::date is null then null else ($2::date + time '18:00') at time zone e.fuso_horario end
             from app.escritorios e where t.id = $1 and e.id = t.escritorio_id`, [id, novaData]);
      }
      if (!atual.rows[0]) throw new NotFoundException('Tarefa não encontrada.');
      if (atual.rows[0].status === 'bloqueada' && novoStatus && novoStatus !== 'cancelada') {
        throw new BadRequestException('Esta etapa só é liberada quando a anterior for concluída.');
      }
      const devolucao = atual.rows[0].status === 'em_revisao' && novoStatus === 'em_elaboracao';
      if (campos.length) {
        const sets = campos.map(([col], i) => `${col} = $${i + 2}`).join(', ');
        await c.query(
          `update app.tarefas set ${sets}${devolucao ? ', devolucoes = devolucoes + 1' : ''} where id = $1`,
          [id, ...campos.map(([, v]) => v)]);
      }
      if (novoStatus === 'concluida' && atual.rows[0].status !== 'concluida') await this.proximaOcorrencia(c, id);
      await this.avisar(c, id, atual.rows[0], b, novoStatus, devolucao);
      return { id };
    });
  }

  /**
   * Tarefa recorrente concluída: cria a próxima (mesmo título, responsável, revisor, checklist
   * desmarcado), com a data avançada, até a data final da recorrência.
   */
  private async proximaOcorrencia(c: import('pg').PoolClient, id: string) {
    const t = (await c.query<{ recorrencia: string | null; recorrencia_ate: string | null }>(
      'select recorrencia, recorrencia_ate::text recorrencia_ate from app.tarefas where id = $1', [id])).rows[0];
    if (!t?.recorrencia) return;
    await c.query(
      `insert into app.tarefas (titulo, descricao, processo_id, responsavel_id, revisor_id, prioridade, data_interna,
                                checklist, recorrencia, recorrencia_ate, recorrente_de_id, criado_por)
       select titulo, descricao, processo_id, responsavel_id, revisor_id, prioridade, data_interna + $2::interval,
              (select coalesce(jsonb_agg(jsonb_set(i, '{feito}', 'false')), '[]') from jsonb_array_elements(checklist) i),
              recorrencia, recorrencia_ate, coalesce(recorrente_de_id, id), app.usuario_atual()
         from app.tarefas
        where id = $1 and data_interna is not null
          and (recorrencia_ate is null or (data_interna + $2::interval)::date <= recorrencia_ate)`,
      [id, INTERVALO[t.recorrencia]]);
  }

  /** Detalhe: descrição, checklist, recorrência e comentários. */
  @Get(':id')
  async detalhe(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const t = await c.query(
        `select t.id, t.titulo, t.descricao, t.status, t.prioridade, t.data_interna, t.checklist, t.recorrencia,
                t.recorrencia_ate::text recorrencia_ate, t.responsavel_id, t.revisor_id, r.nome responsavel, v.nome revisor,
                t.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, t.devolucoes, t.criado_em, cr.nome criado_por
           from app.tarefas t
           left join app.usuarios r on r.id = t.responsavel_id
           left join app.usuarios v on v.id = t.revisor_id
           left join app.usuarios cr on cr.id = t.criado_por
           left join app.processos pr on pr.id = t.processo_id
          where t.id = $1`, [id]);
      if (!t.rows[0]) throw new NotFoundException('Tarefa não encontrada.');
      const comentarios = await c.query(
        `select cm.id, cm.corpo, cm.criado_em, u.nome autor, cm.autor_id = app.usuario_atual() meu
           from app.comentarios cm join app.usuarios u on u.id = cm.autor_id
          where cm.tarefa_id = $1 order by cm.criado_em`, [id]);
      return { ...t.rows[0], comentarios: comentarios.rows };
    });
  }

  // --- 358: delegação com aceite -----------------------------------------------------------------

  /** "Recebi": a tarefa delegada passa a ser da pessoa. */
  @Post(':id/aceitar')
  @HttpCode(200)
  async aceitar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.tarefas set aceita_em = now() where id = $1 and responsavel_id = app.usuario_atual() and aceita_em is null returning id`, [id]);
      if (!r.rowCount) throw new NotFoundException('Tarefa não encontrada, já aceita ou não é sua.');
      return { id, aceita: true };
    });
  }

  /** "Não consigo pegar": a tarefa volta para quem delegou, com o motivo. */
  @Post(':id/devolver-delegacao')
  @HttpCode(200)
  async devolverDelegacao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const motivo = texto(b.motivo, 'o motivo', { max: 500 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const t = (await c.query<{ titulo: string; delegada_por: string | null; processo_id: string | null }>(
        `select titulo, delegada_por, processo_id from app.tarefas where id = $1 and responsavel_id = app.usuario_atual() and aceita_em is null`, [id])).rows[0];
      if (!t) throw new NotFoundException('Tarefa não encontrada, já aceita ou não é sua.');
      if (!t.delegada_por) throw new BadRequestException('Esta tarefa não foi delegada por ninguém.');
      await c.query('update app.tarefas set responsavel_id = $2, devolvida_em = now(), delegada_em = null, aceita_em = null where id = $1',
        [id, t.delegada_por]);
      await alertar(c, {
        destinatarioId: t.delegada_por, nivel: 'alto', tipo: 'tarefa_devolvida',
        titulo: `Devolvida: ${t.titulo}`, corpo: `${await quemSouEu(c)} não pôde pegar: ${motivo}`,
        chave: `delegacao_devolvida:${id}:${Date.now()}`, processoId: t.processo_id, tarefaId: id,
      });
      return { id, devolvida: true };
    });
  }

  /** Comentário na tarefa; quem for citado com @Nome recebe alerta (assim como responsável e revisor). */
  @Post(':id/comentarios')
  async comentar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const corpo = texto(b.corpo, 'o comentário', { max: 5000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const t = (await c.query<{ titulo: string; responsavel_id: string | null; revisor_id: string | null; processo_id: string | null }>(
        'select titulo, responsavel_id, revisor_id, processo_id from app.tarefas where id = $1', [id])).rows[0];
      if (!t) throw new NotFoundException('Tarefa não encontrada.');
      // Menção: "@Luísa" ou "@Luísa Martins" casa com o primeiro nome ou com o nome completo.
      const pessoas = (await c.query<{ id: string; nome: string }>('select id, nome from app.usuarios where ativo')).rows;
      const minusc = corpo.toLowerCase();
      const mencoes = pessoas.filter((p) => minusc.includes(`@${p.nome.toLowerCase()}`) || minusc.includes(`@${p.nome.split(' ')[0]!.toLowerCase()}`)).map((p) => p.id);
      const r = await c.query<{ id: string }>(
        'insert into app.comentarios (tarefa_id, autor_id, corpo, mencoes) values ($1, app.usuario_atual(), $2, $3) returning id',
        [id, corpo, mencoes]);
      const eu = await quemSouEu(c);
      const destinatarios = new Set([...mencoes, t.responsavel_id, t.revisor_id].filter((x): x is string => !!x));
      for (const d of destinatarios) {
        const citado = mencoes.includes(d);
        await alertar(c, {
          destinatarioId: d, nivel: citado ? 'alto' : 'informativo', tipo: citado ? 'mencao' : 'comentario',
          titulo: citado ? `${eu} citou você: ${t.titulo}` : `Novo comentário: ${t.titulo}`,
          corpo: corpo.length > 280 ? `${corpo.slice(0, 277)}…` : corpo,
          chave: `comentario:${r.rows[0]!.id}:${d}`, processoId: t.processo_id, tarefaId: id,
        });
      }
      return { id: r.rows[0]!.id, mencoes: mencoes.length };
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
