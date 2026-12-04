import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { texto } from '../validacao.js';

/** Salas do escritório (backlog 74). Todos reservam; sócio e coordenação cadastram. */
@Controller('salas')
@UseGuards(ContextoGuard)
export class SalasController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query('select id, nome, capacidade, ativa from app.salas order by ativa desc, nome')).rows);
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome da sala', { max: 80 })!;
    const cap = b.capacidade === undefined || b.capacidade === '' || b.capacidade === null ? null : Number(b.capacidade);
    if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > 500)) throw new BadRequestException('Capacidade inválida.');
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      try {
        return (await c.query<{ id: string }>('insert into app.salas (nome, capacidade) values ($1, $2) returning id', [nome, cap])).rows[0];
      } catch (erro) {
        if ((erro as { code?: string }).code === '23505') throw new BadRequestException('Já existe uma sala com esse nome.');
        throw erro;
      }
    });
  }

  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      if ('nome' in b) await c.query('update app.salas set nome = $2 where id = $1', [id, texto(b.nome, 'o nome da sala', { max: 80 })]);
      if ('ativa' in b) await c.query('update app.salas set ativa = $2 where id = $1', [id, b.ativa === true || b.ativa === 'true']);
      return { id };
    });
  }
}
