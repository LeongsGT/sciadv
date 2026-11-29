import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { texto } from '../validacao.js';

/** Filtros salvos de cada pessoa (backlog 36): nome + a consulta da URL da lista. */
@Controller('filtros')
@UseGuards(ContextoGuard)
export class FiltrosController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('tela') tela = 'processos') {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query('select id, nome, consulta from app.filtros_salvos where tela = $1 order by nome', [tela])).rows);
  }

  @Post()
  async salvar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do filtro', { max: 60 })!;
    const consulta = texto(b.consulta, 'a consulta', { max: 1000 })!;
    if (!/^[\w%.\-=&+]*$/.test(consulta)) throw new BadRequestException('Consulta inválida.');
    const tela = b.tela === 'processos' || !b.tela ? 'processos' : null;
    if (!tela) throw new BadRequestException('Tela inválida.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ id: string }>(
        `insert into app.filtros_salvos (tela, nome, consulta) values ($1, $2, $3)
         on conflict (usuario_id, tela, nome) do update set consulta = excluded.consulta returning id`, [tela, nome, consulta]);
      return { id: r.rows[0]!.id };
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
