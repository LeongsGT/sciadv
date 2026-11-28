import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { umDe, uuid } from '../validacao.js';

@Controller('intimacoes')
@UseGuards(ContextoGuard)
export class IntimacoesController {
  constructor(private readonly banco: BancoService) {}

  /** Caixa de entrada. caixa=pendentes (padrão) ou triadas. */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('caixa') caixa?: string) {
    const pendentes = caixa !== 'triadas';
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select i.id, i.data_disponibilizacao, i.data_publicacao, i.orgao, i.tipo_comunicacao, i.status,
                i.criterio_match, i.acao, left(i.teor, 220) resumo, i.processo_id,
                coalesce(app.cnj_formatar(pr.numero_cnj), app.cnj_formatar(i.numero_cnj)) numero_cnj,
                u.nome triada_por, i.triada_em
           from app.intimacoes i
           left join app.processos pr on pr.id = i.processo_id
           left join app.usuarios u on u.id = i.triada_por
          where ($1 and i.status in ('pendente', 'verificar')) or (not $1 and i.status in ('triada', 'arquivada'))
          order by i.data_disponibilizacao desc, i.criado_em desc
          limit 200`,
        [pendentes],
      )).rows,
    );
  }

  @Get(':id')
  async ler(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query(
        `select i.id, i.data_disponibilizacao, i.data_publicacao, i.orgao, i.tipo_comunicacao, i.status,
                i.criterio_match, i.acao, i.teor, i.processo_id, i.triada_em,
                coalesce(app.cnj_formatar(pr.numero_cnj), app.cnj_formatar(i.numero_cnj)) numero_cnj,
                pr.classe, u.nome triada_por
           from app.intimacoes i
           left join app.processos pr on pr.id = i.processo_id
           left join app.usuarios u on u.id = i.triada_por
          where i.id = $1`,
        [id],
      );
      if (!rows[0]) throw new NotFoundException('Intimação não encontrada.');
      await c.query('update app.intimacoes set aberta_em = coalesce(aberta_em, now()) where id = $1', [id]);
      return rows[0];
    });
  }

  /** Triagem sem prazo: ciência, não é do escritório, ou vincular a um processo da carteira. */
  @Post(':id/triar')
  async triar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const acao = umDe(b.acao, 'a ação', ['ciencia', 'nao_e_do_escritorio', 'vinculada'] as const)!;
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: acao === 'vinculada' });
    return this.banco.comEscritorio(ctx, async (c) => {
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
