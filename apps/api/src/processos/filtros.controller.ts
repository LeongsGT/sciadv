import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { TELAS_FILTRO } from '../cockpit/interface-uso.js';
import { texto, umDe } from '../validacao.js';

/**
 * Filtros salvos, favoritos e último filtro lembrado por pessoa em cada lista (backlog 36 e 452).
 */
@Controller('filtros')
@UseGuards(ContextoGuard)
export class FiltrosController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('tela') telaBruta = 'processos') {
    const tela = umDe(telaBruta, 'a tela', TELAS_FILTRO)!;
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        'select id, tela, nome, consulta, favorito from app.filtros_salvos where tela = $1 order by favorito desc, nome',
        [tela],
      )).rows);
  }

  @Post()
  async salvar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do filtro', { max: 60 })!;
    const consulta = texto(b.consulta, 'a consulta', { max: 1000 })!;
    if (!/^[\w%.\-=&+]*$/.test(consulta)) throw new BadRequestException('Consulta inválida.');
    const tela = umDe(b.tela ?? 'processos', 'a tela', TELAS_FILTRO)!;
    const favorito = b.favorito === true || b.favorito === 'true' || b.favorito === 'on';
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ id: string }>(
        `insert into app.filtros_salvos (tela, nome, consulta, favorito) values ($1, $2, $3, $4)
         on conflict (usuario_id, tela, nome) do update
           set consulta = excluded.consulta, favorito = excluded.favorito
         returning id`,
        [tela, nome, consulta, favorito],
      );
      return { id: r.rows[0]!.id };
    });
  }

  @Patch(':id/favorito')
  async alternarFavorito(
    @Contexto() ctx: ContextoRequisicao,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
  ) {
    const temExplicito = typeof b?.favorito === 'boolean' || b?.favorito === 'true' || b?.favorito === 'false';
    const explicito = b?.favorito === true || b?.favorito === 'true';
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ id: string; favorito: boolean }>(
        `update app.filtros_salvos
            set favorito = case when $2::boolean then $3::boolean else not favorito end
          where id = $1
          returning id, favorito`,
        [id, temExplicito, explicito],
      );
      if (!r.rows[0]) throw new NotFoundException('Filtro não encontrado.');
      return r.rows[0];
    });
  }

  @Get('ultimo')
  async lerUltimo(@Contexto() ctx: ContextoRequisicao, @Query('tela') telaBruta = 'processos') {
    const tela = umDe(telaBruta, 'a tela', TELAS_FILTRO)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ consulta: string | null }>(
        `select ultimos_filtros ->> $1 consulta
           from app.preferencias_usuario
          where usuario_id = app.usuario_atual()`,
        [tela],
      )).rows[0];
      return { tela, consulta: r?.consulta ?? null };
    });
  }

  @Put('ultimo')
  async salvarUltimo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tela = umDe(b.tela ?? 'processos', 'a tela', TELAS_FILTRO)!;
    const consulta = typeof b.consulta === 'string' ? b.consulta.trim().slice(0, 1000) : '';
    if (consulta && !/^[\w%.\-=&+]*$/.test(consulta)) {
      throw new BadRequestException('Consulta inválida.');
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      const patch = JSON.stringify({ [tela]: consulta || null });
      await c.query(
        `insert into app.preferencias_usuario (usuario_id, ultimos_filtros, atualizado_em)
         values (app.usuario_atual(), $1::jsonb, now())
         on conflict (usuario_id) do update
           set ultimos_filtros = coalesce(app.preferencias_usuario.ultimos_filtros, '{}'::jsonb) || $1::jsonb,
               atualizado_em = now()`,
        [patch],
      );
      return { tela, consulta: consulta || null };
    });
  }

  @Delete(':id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('delete from app.filtros_salvos where id = $1 returning id', [id]);
      if (!r.rows[0]) throw new NotFoundException('Filtro não encontrado.');
      return { id };
    });
  }
}
