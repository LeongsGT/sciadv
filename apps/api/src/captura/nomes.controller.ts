import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { texto, umDe } from '../validacao.js';
import { CapturaService } from './captura.service.js';

/**
 * Nomes monitorados no DJEN (backlog 44): advogados sem OAB cadastrada, a sociedade de advogados
 * e clientes (como parte). O que chega só pelo nome entra como "verificar" (possível homônimo).
 */
@Controller('nomes-monitorados')
@UseGuards(ContextoGuard)
export class NomesController {
  constructor(private readonly banco: BancoService, private readonly captura: CapturaService) {}

  private async gestao(c: pg.PoolClient) {
    exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select n.id, n.tipo, n.nome, n.monitorar, n.ultima_captura_em, n.ultima_captura_resultado, n.falhas_seguidas,
              (select count(*)::int from app.intimacoes i where i.nome_monitorado_id = n.id) intimacoes
         from app.nomes_monitorados n order by n.tipo, n.nome`)).rows);
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', ['advogado', 'parte'] as const)!;
    const nome = texto(b.nome, 'o nome', { max: 200 })!.replace(/\s+/g, ' ');
    if (nome.length < 5 || !nome.includes(' ')) throw new BadRequestException('Use o nome completo (nome e sobrenome ou razão social): nomes curtos trazem muitos homônimos.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      const r = await c.query<{ id: string }>(
        'insert into app.nomes_monitorados (tipo, nome, criado_por) values ($1, $2, app.usuario_atual()) returning id', [tipo, nome]);
      return { id: r.rows[0]!.id };
    });
  }

  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      const r = await c.query('update app.nomes_monitorados set monitorar = $2 where id = $1 returning id', [id, b.monitorar === true || b.monitorar === 'true']);
      if (!r.rows[0]) throw new NotFoundException('Nome não encontrado.');
      return { id };
    });
  }

  @Delete(':id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      const r = await c.query('delete from app.nomes_monitorados where id = $1 returning id', [id]);
      if (!r.rows[0]) throw new NotFoundException('Nome não encontrado.');
      return { id };
    });
  }

  /** "Buscar agora": desde a última busca que deu certo (30 dias na primeira). */
  @Post(':id/capturar')
  @HttpCode(200)
  async capturar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const existe = await this.banco.comEscritorio(ctx, async (c) => (await c.query('select 1 from app.nomes_monitorados where id = $1', [id])).rowCount);
    if (!existe) throw new NotFoundException('Nome não encontrado.');
    return this.captura.capturarNome(id);
  }
}
