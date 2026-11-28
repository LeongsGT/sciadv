import { Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';

@Controller('alertas')
@UseGuards(ContextoGuard)
export class AlertasController {
  constructor(private readonly banco: BancoService) {}

  /** Contagem para o sino. */
  @Get('resumo')
  async resumo(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ nao_lidos: string; criticos: string }>(
        `select count(*) filter (where lido_em is null and ciente_em is null) nao_lidos,
                count(*) filter (where nivel = 'critico' and ciente_em is null) criticos
           from app.alertas where destinatario_id = app.usuario_atual()`);
      return { naoLidos: Number(r.rows[0]?.nao_lidos ?? 0), criticos: Number(r.rows[0]?.criticos ?? 0) };
    });
  }

  /** Meus alertas mais recentes. */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select a.id, a.nivel, a.tipo, a.titulo, a.corpo, a.criado_em, a.lido_em, a.ciente_em, a.nivel_escalonamento,
                a.processo_id, a.tarefa_id, a.prazo_id
           from app.alertas a
          where a.destinatario_id = app.usuario_atual()
          order by (a.ciente_em is null and a.nivel = 'critico') desc, a.criado_em desc
          limit 80`,
      )).rows,
    );
  }

  /** Ciência (RF-M8.3): o alerta para de escalar. */
  @Post(':id/ciente')
  @HttpCode(200)
  async ciente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.alertas set ciente_em = coalesce(ciente_em, now()), lido_em = coalesce(lido_em, now()), ciente_via = 'sino'
          where id = $1 and destinatario_id = app.usuario_atual() returning id`, [id]);
      if (!r.rows[0]) throw new NotFoundException('Alerta não encontrado.');
      return { id };
    });
  }

  /** Marca como lidos os não críticos (críticos exigem ciência um a um). */
  @Post('lidos')
  @HttpCode(200)
  async lidos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.alertas set lido_em = now()
          where destinatario_id = app.usuario_atual() and lido_em is null and nivel <> 'critico'`);
      return { marcados: r.rowCount ?? 0 };
    });
  }
}
