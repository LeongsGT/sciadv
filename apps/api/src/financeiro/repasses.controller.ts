import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { data, umDe, uuid } from '../validacao.js';
import { comGestao } from './cobrancas.service.js';

const FORMAS = ['pix', 'boleto', 'transferencia', 'dinheiro', 'cartao', 'cheque', 'outro'] as const;

/**
 * Divisão de honorários entre sócios e correspondentes (backlog 88). O rateio é do contrato; cada
 * recebimento do contrato gera os repasses sobre o valor recebido. Mudar o rateio vale para os
 * próximos recebimentos.
 */
@Controller('financeiro')
@UseGuards(ContextoGuard)
export class RepassesController {
  constructor(private readonly banco: BancoService) {}

  @Get('contratos/:id/rateio')
  async rateio(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return comGestao(this.banco, ctx, async (c) => {
      if (!(await c.query('select 1 from app.contratos_honorarios where id = $1', [id])).rowCount) throw new NotFoundException('Contrato não encontrado.');
      return (await c.query(
        `select r.id, r.usuario_id, r.pessoa_id, coalesce(u.nome, pe.nome) nome,
                case when r.usuario_id is not null then 'escritorio' else 'correspondente' end tipo, r.percentual
           from app.rateios_honorarios r left join app.usuarios u on u.id = r.usuario_id left join app.pessoas pe on pe.id = r.pessoa_id
          where r.contrato_id = $1 order by r.percentual desc, nome`, [id])).rows;
    });
  }

  /** Troca o rateio inteiro do contrato. A soma pode ser até 100%; o resto fica com o escritório. */
  @Put('contratos/:id/rateio')
  async salvarRateio(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.participantes)) throw new BadRequestException('Informe os participantes da divisão.');
    if (b.participantes.length > 20) throw new BadRequestException('No máximo 20 participantes por contrato.');
    const vistos = new Set<string>();
    const participantes = (b.participantes as Record<string, unknown>[]).map((p) => {
      const usuarioId = uuid(p.usuarioId, 'o participante', { obrigatorio: false });
      const pessoaId = uuid(p.pessoaId, 'o correspondente', { obrigatorio: false });
      if (!usuarioId === !pessoaId) throw new BadRequestException('Cada participante é uma pessoa do escritório ou um correspondente.');
      const chave = usuarioId ?? pessoaId!;
      if (vistos.has(chave)) throw new BadRequestException('Há participante repetido na divisão.');
      vistos.add(chave);
      const percentual = Number(String(p.percentual ?? '').replace(',', '.'));
      if (!(percentual > 0 && percentual <= 100) || Math.round(percentual * 100) !== percentual * 100) {
        throw new BadRequestException('Percentual inválido (de 0,01 a 100, com até duas casas).');
      }
      return { usuarioId, pessoaId, percentual };
    });
    const soma = participantes.reduce((s, p) => s + Math.round(p.percentual * 100), 0);
    if (soma > 10_000) throw new BadRequestException(`A divisão soma ${(soma / 100).toLocaleString('pt-BR')}%: não pode passar de 100%.`);
    return comGestao(this.banco, ctx, async (c) => {
      if (!(await c.query('select 1 from app.contratos_honorarios where id = $1', [id])).rowCount) throw new NotFoundException('Contrato não encontrado.');
      await c.query('delete from app.rateios_honorarios where contrato_id = $1', [id]);
      for (const p of participantes) {
        await c.query('insert into app.rateios_honorarios (contrato_id, usuario_id, pessoa_id, percentual) values ($1, $2, $3, $4)',
          [id, p.usuarioId, p.pessoaId, p.percentual]);
      }
      return { id, participantes: participantes.length, escritorio: (10_000 - soma) / 100 };
    });
  }

  /** Repasses por situação, com os totais de cada participante. */
  @Get('repasses')
  async repasses(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const situacao = umDe(q.situacao, 'a situação', ['pendente', 'pago', 'todos'] as const, { obrigatorio: false }) ?? 'pendente';
    const de = data(q.de, 'a data inicial', { obrigatorio: false });
    const ate = data(q.ate, 'a data final', { obrigatorio: false });
    return comGestao(this.banco, ctx, async (c) => {
      const itens = (await c.query(
        `select r.id, r.valor, r.percentual, r.pago_em::text pago_em, r.criado_em, r.usuario_id, r.pessoa_id,
                coalesce(u.nome, pb.nome) beneficiario, case when r.usuario_id is not null then 'escritorio' else 'correspondente' end tipo,
                l.id lancamento_id, l.descricao, l.valor_pago recebido, l.pago_em::text recebido_em, pc.nome cliente,
                app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.repasses r
           join app.lancamentos l on l.id = r.lancamento_id
           left join app.usuarios u on u.id = r.usuario_id
           left join app.pessoas pb on pb.id = r.pessoa_id
           left join app.pessoas pc on pc.id = l.pessoa_id
           left join app.processos pr on pr.id = l.processo_id
          where r.cancelado_em is null
            and ($1 = 'todos' or ($1 = 'pago') = (r.pago_em is not null))
            and ($2::date is null or l.pago_em >= $2) and ($3::date is null or l.pago_em <= $3)
          order by r.pago_em is not null, l.pago_em desc, beneficiario limit 1000`, [situacao, de, ate])).rows as Record<string, unknown>[];
      const porPessoa = new Map<string, { beneficiario: string; tipo: string; pendente: number; pago: number }>();
      for (const i of itens) {
        const chave = String(i.usuario_id ?? i.pessoa_id);
        const t = porPessoa.get(chave) ?? { beneficiario: String(i.beneficiario), tipo: String(i.tipo), pendente: 0, pago: 0 };
        const centavos = Math.round(Number(i.valor) * 100);
        if (i.pago_em) t.pago += centavos; else t.pendente += centavos;
        porPessoa.set(chave, t);
      }
      return {
        itens,
        totais: [...porPessoa.values()].map((t) => ({ ...t, pendente: t.pendente / 100, pago: t.pago / 100 }))
          .sort((a, b) => b.pendente - a.pendente || a.beneficiario.localeCompare(b.beneficiario)),
      };
    });
  }

  /** Paga o repasse: lança a despesa "repasse" já baixada no caixa. */
  @Post('repasses/:id/pagar')
  @HttpCode(200)
  async pagar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const pagoEm = data(b.pagoEm, 'a data do pagamento')!;
    const forma = umDe(b.formaPagamento, 'a forma de pagamento', FORMAS, { obrigatorio: false });
    return comGestao(this.banco, ctx, async (c) => {
      const r = (await c.query<{ valor: string; pago_em: string | null; nome: string; descricao: string; pessoa_id: string | null; processo_id: string | null }>(
        `select r.valor, r.pago_em, coalesce(u.nome, pb.nome) nome, l.descricao, r.pessoa_id, l.processo_id
           from app.repasses r join app.lancamentos l on l.id = r.lancamento_id
           left join app.usuarios u on u.id = r.usuario_id left join app.pessoas pb on pb.id = r.pessoa_id
          where r.id = $1 and r.cancelado_em is null`, [id])).rows[0];
      if (!r) throw new NotFoundException('Repasse não encontrado.');
      if (r.pago_em) throw new BadRequestException('Este repasse já foi pago.');
      const despesa = (await c.query<{ id: string }>(
        `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento,
                                      pessoa_id, processo_id, criado_por)
         values ('despesa', 'repasse', $1, $2, $3, $3, $2, $4, $5, $6, app.usuario_atual()) returning id`,
        [`Repasse a ${r.nome}: ${r.descricao}`.slice(0, 280), r.valor, pagoEm, forma, r.pessoa_id, r.processo_id])).rows[0]!;
      await c.query('update app.repasses set pago_em = $2, pagamento_id = $3 where id = $1', [id, pagoEm, despesa.id]);
      return { id, despesaId: despesa.id };
    });
  }

  /** Desfaz o pagamento do repasse (a despesa lançada é cancelada, nada é apagado). */
  @Post('repasses/:id/desfazer')
  @HttpCode(200)
  async desfazer(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return comGestao(this.banco, ctx, async (c) => {
      const r = (await c.query<{ pagamento_id: string | null; pago_em: string | null }>(
        'select pagamento_id, pago_em from app.repasses where id = $1 and cancelado_em is null', [id])).rows[0];
      if (!r) throw new NotFoundException('Repasse não encontrado.');
      if (!r.pago_em) throw new BadRequestException('Este repasse ainda não foi pago.');
      if (r.pagamento_id) await c.query('update app.lancamentos set cancelado_em = now() where id = $1 and cancelado_em is null', [r.pagamento_id]);
      await c.query('update app.repasses set pago_em = null, pagamento_id = null where id = $1', [id]);
      return { id };
    });
  }
}
