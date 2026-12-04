import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { data, texto, umDe, uuid } from '../validacao.js';
import { conciliacaoAutomatica, sugerirConciliacao, type CandidatoConciliacao } from './analise.js';
import { decodificarOfx, lerOfx } from './ofx.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { FinanceiroBase, CATEGORIAS, centavos } from './financeiro2-base.js';

/** Conciliação bancária pelo extrato OFX (backlog 171). */
@Controller()
@UseGuards(ContextoGuard)
export class ConciliacaoController extends FinanceiroBase {
  // --- 171: extrato e conciliação ---------------------------------------------------------------

  private async candidatos(c: pg.PoolClient, de: string, ate: string): Promise<CandidatoConciliacao[]> {
    return (await c.query<CandidatoConciliacao>(
      `select l.id, l.natureza::text natureza, l.valor::float8 valor, l.vencimento::text vencimento, l.pago_em::text pago_em,
              l.valor_pago::float8 valor_pago, l.descricao, pe.nome pessoa
         from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id
        where l.cancelado_em is null
          and (l.pago_em is null and l.vencimento between $1::date - 45 and $2::date + 45 or l.pago_em between $1::date - 5 and $2::date + 5)
          and not exists (select 1 from app.extrato_itens x where x.lancamento_id = l.id)`, [de, ate])).rows;
  }

  @Post('financeiro/extrato')
  async importarExtrato(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Escolha o arquivo OFX do extrato.');
    if (dados.length > 10 * 1024 * 1024) throw new BadRequestException('O extrato pode ter no máximo 10 MB.');
    let extrato: ReturnType<typeof lerOfx>;
    try {
      extrato = lerOfx(decodificarOfx(dados));
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    if (!extrato.itens.length) throw new BadRequestException('O extrato não tem movimentações.');
    return this.gestao(ctx, async (c) => {
      let novos = 0;
      for (const i of extrato.itens) {
        const r = await c.query(
          `insert into app.extrato_itens (conta, fitid, data, valor, descricao) values ($1, $2, $3, $4, $5)
           on conflict (escritorio_id, conta, fitid) do nothing`, [extrato.conta, i.fitid, i.data, i.valor, i.descricao]);
        novos += r.rowCount ?? 0;
      }
      // Casamento automático só do que já estava baixado (mesmo valor e data, um candidato só).
      const datas = extrato.itens.map((i) => i.data).sort();
      const cands = await this.candidatos(c, datas[0]!, datas[datas.length - 1]!);
      const pendentes = (await c.query<{ id: string; data: string; valor: number; descricao: string }>(
        `select id, data::text data, valor::float8 valor, descricao from app.extrato_itens where situacao = 'pendente' and conta = $1`, [extrato.conta])).rows;
      let automaticos = 0;
      const usados = new Set<string>();
      for (const p of pendentes) {
        const alvo = conciliacaoAutomatica(sugerirConciliacao(p, cands.filter((x) => !usados.has(x.id))));
        if (!alvo) continue;
        usados.add(alvo);
        await c.query(`update app.extrato_itens set lancamento_id = $2, situacao = 'conciliado', conciliado_em = now(), conciliado_por = app.usuario_atual() where id = $1`, [p.id, alvo]);
        automaticos++;
      }
      return { conta: extrato.conta, itens: extrato.itens.length, novos, repetidos: extrato.itens.length - novos, automaticos, saldo: extrato.saldo };
    });
  }

  @Get('financeiro/extrato')
  async extrato(@Contexto() ctx: ContextoRequisicao, @Query('situacao') situacao = 'pendente') {
    const s = umDe(situacao, 'a situação', ['pendente', 'conciliado', 'ignorado', 'todos'] as const)!;
    return this.gestao(ctx, async (c) => {
      const itens = (await c.query<{ id: string; conta: string; data: string; valor: number; descricao: string; situacao: string; lancamento_id: string | null; lancamento: string | null }>(
        `select x.id, x.conta, x.data::text data, x.valor::float8 valor, x.descricao, x.situacao, x.lancamento_id, l.descricao lancamento
           from app.extrato_itens x left join app.lancamentos l on l.id = x.lancamento_id
          where ($1 = 'todos' or x.situacao = $1) order by x.data desc, x.valor desc limit 300`, [s])).rows;
      if (s !== 'pendente' || !itens.length) return { itens: itens.map((i) => ({ ...i, sugestoes: [] })) };
      const datas = itens.map((i) => i.data).sort();
      const cands = await this.candidatos(c, datas[0]!, datas[datas.length - 1]!);
      const porId = new Map(cands.map((x) => [x.id, x]));
      return {
        itens: itens.map((i) => ({
          ...i,
          sugestoes: sugerirConciliacao(i, cands).map((sg) => {
            const l = porId.get(sg.id)!;
            return { ...sg, descricao: l.descricao, pessoa: l.pessoa, vencimento: l.vencimento, pago_em: l.pago_em };
          }),
        })),
      };
    });
  }

  /** Concilia com um lançamento: se ele está em aberto, dá a baixa com a data e o valor do banco. */
  @Post('financeiro/extrato/:id/conciliar')
  @HttpCode(200)
  async conciliar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const lancamentoId = uuid(b.lancamentoId, 'o lançamento')!;
    return this.gestao(ctx, async (c) => {
      const x = (await c.query<{ data: string; valor: string; situacao: string }>('select data::text data, valor, situacao from app.extrato_itens where id = $1', [id])).rows[0];
      if (!x) throw new NotFoundException('Item do extrato não encontrado.');
      if (x.situacao !== 'pendente') throw new BadRequestException('Este item do extrato já foi tratado.');
      const l = (await c.query<{ natureza: string; valor: string; pago_em: string | null; valor_pago: string | null; cancelado_em: string | null }>(
        'select natureza::text natureza, valor, pago_em::text pago_em, valor_pago, cancelado_em from app.lancamentos where id = $1', [lancamentoId])).rows[0];
      if (!l || l.cancelado_em) throw new NotFoundException('Lançamento não encontrado.');
      if ((Number(x.valor) > 0) !== (l.natureza === 'receita')) throw new BadRequestException('Entrada no banco casa com receita; saída, com despesa.');
      if ((await c.query('select 1 from app.extrato_itens where lancamento_id = $1', [lancamentoId])).rowCount) {
        throw new BadRequestException('Este lançamento já está conciliado com outro item do extrato.');
      }
      if (!l.pago_em) await this.baixar(c, lancamentoId, x.data, Math.abs(Number(x.valor)), 'transferencia');
      else if (centavos(l.valor_pago) !== centavos(Math.abs(Number(x.valor)))) {
        throw new BadRequestException('O valor baixado no lançamento é diferente do valor no banco. Corrija a baixa antes.');
      }
      await c.query(`update app.extrato_itens set lancamento_id = $2, situacao = 'conciliado', conciliado_em = now(), conciliado_por = app.usuario_atual() where id = $1`, [id, lancamentoId]);
      return { id, lancamentoId, baixado: !l.pago_em };
    });
  }

  /** Lança e concilia de uma vez o que não tinha lançamento (tarifa, rendimento, despesa esquecida). */
  @Post('financeiro/extrato/:id/lancar')
  async lancarDoExtrato(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const categoria = umDe(b.categoria, 'a categoria', CATEGORIAS)!;
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 300 });
    return this.gestao(ctx, async (c) => {
      const x = (await c.query<{ data: string; valor: string; descricao: string; situacao: string }>('select data::text data, valor, descricao, situacao from app.extrato_itens where id = $1', [id])).rows[0];
      if (!x) throw new NotFoundException('Item do extrato não encontrado.');
      if (x.situacao !== 'pendente') throw new BadRequestException('Este item do extrato já foi tratado.');
      const valor = Math.abs(Number(x.valor));
      const l = (await c.query<{ id: string }>(
        `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, criado_por)
         values ($1, $2, $3, $4, $5, $5, $4, 'transferencia', app.usuario_atual()) returning id`,
        [Number(x.valor) > 0 ? 'receita' : 'despesa', categoria, (descricao ?? x.descricao) || 'Movimento do extrato', valor, x.data])).rows[0]!;
      await c.query(`update app.extrato_itens set lancamento_id = $2, situacao = 'conciliado', conciliado_em = now(), conciliado_por = app.usuario_atual() where id = $1`, [id, l.id]);
      return { id, lancamentoId: l.id };
    });
  }

  @Post('financeiro/extrato/:id/ignorar')
  @HttpCode(200)
  async ignorar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const desfazer = b.desfazer === true;
    return this.gestao(ctx, async (c) => {
      const r = await c.query(
        `update app.extrato_itens set situacao = $2, lancamento_id = null, conciliado_em = case when $2 = 'pendente' then null else now() end,
                conciliado_por = case when $2 = 'pendente' then null else app.usuario_atual() end
          where id = $1 and situacao = $3`, [id, desfazer ? 'pendente' : 'ignorado', desfazer ? 'ignorado' : 'pendente']);
      if (!r.rowCount) throw new BadRequestException('Este item do extrato não está nessa situação.');
      return { id };
    });
  }
}
