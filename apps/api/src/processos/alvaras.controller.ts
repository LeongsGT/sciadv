import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { dinheiro } from '../financeiro/financeiro.controller.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { data, texto, uuid } from '../validacao.js';

// Alvarás e levantamentos (backlog 249): pedido, expedição, levantamento e repasse ao cliente.
// No levantamento, os honorários contratuais saem do valor levantado; a parte do escritório entra
// no financeiro como honorários de êxito já recebidos. O dinheiro do cliente só passa pela conta:
// não é receita nem despesa do escritório, e o repasse fica registrado no próprio alvará.

type Alvara = {
  id: string; processo_id: string; pessoa_id: string | null; descricao: string; status: string; valor_levantado: string | null;
  honorarios_percentual: string | null; honorarios_valor: string | null; repasse_valor: string | null; levantado_em: string | null;
  lancamento_honorarios_id: string | null;
};

const CAMPOS = `a.id, a.processo_id, a.pessoa_id, pe.nome cliente, a.descricao, a.valor_pedido, a.pedido_em::text, a.expedido_em::text, a.numero_alvara,
  a.levantado_em::text, a.valor_levantado, a.honorarios_percentual, a.honorarios_valor, a.repasse_valor, a.repassado_em::text,
  a.lancamento_honorarios_id, a.status, a.observacao, app.cnj_formatar(pr.numero_cnj) numero_cnj`;
const DE = 'from app.alvaras a join app.processos pr on pr.id = a.processo_id left join app.pessoas pe on pe.id = a.pessoa_id';

/** Honorários e repasse a partir do valor levantado e do percentual (em centavos, para não perder na conta). */
export function dividirLevantamento(valor: number, percentual: number | null) {
  const total = Math.round(valor * 100);
  const honorarios = percentual ? Math.round(total * percentual / 100) : 0;
  return { honorarios: honorarios / 100, repasse: (total - honorarios) / 100 };
}

@Controller()
@UseGuards(ContextoGuard)
export class AlvarasController {
  constructor(private readonly banco: BancoService) {}

  private async um(c: pg.PoolClient, id: string) {
    const a = (await c.query<Alvara>('select a.* from app.alvaras a where a.id = $1 for update', [id])).rows[0];
    if (!a) throw new NotFoundException('Alvará não encontrado.');
    return a;
  }

  @Get('processos/:id/alvaras')
  async doProcesso(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(`select ${CAMPOS} ${DE} where a.processo_id = $1 order by a.pedido_em desc, a.criado_em desc`, [id])).rows);
  }

  /** Os que ainda não terminaram, de todos os processos: o que cobrar do cartório e o que repassar. */
  @Get('alvaras')
  async abertos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select ${CAMPOS}, (current_date - coalesce(a.levantado_em, a.expedido_em, a.pedido_em)) dias_parado
         ${DE} where a.status in ('pedido', 'expedido', 'levantado') order by a.status desc, a.pedido_em`)).rows);
  }

  @Post('processos/:id/alvaras')
  async criar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const descricao = texto(b.descricao, 'a descrição', { max: 300 })!;
    const valorPedido = dinheiro(b.valorPedido, 'o valor pedido', { obrigatorio: false });
    const pedidoEm = data(b.pedidoEm, 'a data do pedido', { obrigatorio: false });
    const percentual = b.honorariosPercentual === undefined || b.honorariosPercentual === '' ? null : Number(String(b.honorariosPercentual).replace(',', '.'));
    if (percentual !== null && !(percentual >= 0 && percentual <= 100)) throw new BadRequestException('O percentual de honorários vai de 0 a 100.');
    let pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      // Sem cliente escolhido: o cliente do processo, quando há um só.
      if (!pessoaId) {
        const clientes = (await c.query<{ pessoa_id: string }>('select distinct pessoa_id from app.processo_partes where processo_id = $1 and eh_cliente and pessoa_id is not null', [id])).rows;
        if (clientes.length === 1) pessoaId = clientes[0]!.pessoa_id;
      }
      return (await c.query(
        `insert into app.alvaras (processo_id, pessoa_id, descricao, valor_pedido, pedido_em, honorarios_percentual, observacao)
         values ($1, $2, $3, $4, coalesce($5::date, current_date), $6, $7) returning id, status`,
        [id, pessoaId, descricao, valorPedido, pedidoEm, percentual, texto(b.observacao, 'a observação', { obrigatorio: false, max: 1000 })])).rows[0];
    });
  }

  @Post('alvaras/:id/expedido')
  async expedido(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const em = data(b.expedidoEm, 'a data da expedição', { obrigatorio: false });
    const numero = texto(b.numeroAlvara, 'o número do alvará', { obrigatorio: false, max: 80 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = await this.um(c, id);
      if (a.status !== 'pedido') throw new BadRequestException('Só o alvará pedido pode ser marcado como expedido.');
      await c.query(`update app.alvaras set status = 'expedido', expedido_em = coalesce($2::date, current_date), numero_alvara = $3 where id = $1`, [id, em, numero]);
      return { status: 'expedido' };
    });
  }

  /** Levantou: calcula os honorários e o que é do cliente, e lança os honorários como recebidos. */
  @Post('alvaras/:id/levantado')
  async levantado(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const valor = dinheiro(b.valorLevantado, 'o valor levantado')!;
    const em = data(b.levantadoEm, 'a data do levantamento', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'financeiro', 'Registrar o levantamento mexe no financeiro: peça a quem tem acesso.');
      const a = await this.um(c, id);
      if (!['pedido', 'expedido'].includes(a.status)) throw new BadRequestException('Este alvará já foi levantado ou cancelado.');
      const percentual = b.honorariosPercentual !== undefined && b.honorariosPercentual !== '' ? Number(String(b.honorariosPercentual).replace(',', '.')) : a.honorarios_percentual === null ? null : Number(a.honorarios_percentual);
      if (percentual !== null && !(percentual >= 0 && percentual <= 100)) throw new BadRequestException('O percentual de honorários vai de 0 a 100.');
      const { honorarios, repasse } = dividirLevantamento(valor, percentual);
      const dia = em ?? (await c.query<{ d: string }>('select current_date::text d')).rows[0]!.d;
      let lancamento: string | null = null;
      if (honorarios > 0) {
        lancamento = (await c.query<{ id: string }>(
          `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, pessoa_id, processo_id, criado_por)
           values ('receita', 'exito', $1, $2, $3, $3, $2, 'transferencia', $4, $5, app.usuario_atual()) returning id`,
          [`Honorários do alvará: ${a.descricao}`.slice(0, 300), honorarios, dia, a.pessoa_id, a.processo_id])).rows[0]!.id;
      }
      await c.query(
        `update app.alvaras set status = 'levantado', levantado_em = $2, valor_levantado = $3, honorarios_percentual = $4,
                honorarios_valor = $5, repasse_valor = $6, lancamento_honorarios_id = $7, expedido_em = coalesce(expedido_em, $2) where id = $1`,
        [id, dia, valor, percentual, honorarios, repasse, lancamento]);
      return { status: 'levantado', honorarios, repasse, lancamentoId: lancamento };
    });
  }

  @Post('alvaras/:id/repassado')
  async repassado(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const em = data(b.repassadoEm, 'a data do repasse', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'financeiro', 'Registrar o repasse mexe no financeiro: peça a quem tem acesso.');
      const a = await this.um(c, id);
      if (a.status !== 'levantado') throw new BadRequestException('Registre o levantamento antes do repasse.');
      await c.query(`update app.alvaras set status = 'repassado', repassado_em = coalesce($2::date, current_date) where id = $1`, [id, em]);
      return { status: 'repassado', repasse: Number(a.repasse_valor) };
    });
  }

  @Post('alvaras/:id/cancelar')
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = await this.um(c, id);
      if (!['pedido', 'expedido'].includes(a.status)) throw new BadRequestException('Depois do levantamento não dá para cancelar: o valor já entrou.');
      await c.query(`update app.alvaras set status = 'cancelado' where id = $1`, [id]);
      return { status: 'cancelado' };
    });
  }
}
