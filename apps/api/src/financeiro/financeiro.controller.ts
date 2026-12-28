import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { emSequencia } from '../sequencia.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { valorPorExtenso } from './extenso.js';

const CATEGORIAS = ['honorarios', 'exito', 'sucumbencia', 'reembolso', 'custas', 'pericia', 'deslocamento', 'copias', 'aluguel',
  'salarios', 'impostos', 'sistemas', 'tarifas', 'outros'] as const;
const FORMAS = ['pix', 'boleto', 'transferencia', 'dinheiro', 'cartao', 'cheque', 'outro'] as const;
const TIPOS_HONORARIO = ['fixo', 'mensal', 'exito', 'por_ato', 'misto'] as const;

/** Valor em reais: número ou texto "1.234,56" / "1234.56". */
export function dinheiro(v: unknown, campo: string, { obrigatorio = true } = {}): number | null {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Informe ${campo}.`);
    return null;
  }
  let n: number;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const t = v.replace(/[R$\s]/g, '');
    // "60.000" e "1.234.567" são milhares com ponto (como se digita no Brasil), não decimais.
    const milhar = /^\d{1,3}(\.\d{3})+$/.test(t);
    n = Number(milhar ? t.replace(/\./g, '')
      : /,\d{1,2}$/.test(t) || (t.includes(',') && !t.includes('.')) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''));
  } else n = NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 999_999_999) throw new BadRequestException(`${campo} inválido.`);
  return Math.round(n * 100) / 100;
}

/** Divide um total em N parcelas iguais; os centavos que sobram vão na última. */
export function dividir(total: number, n: number): number[] {
  const centavos = Math.round(total * 100);
  const base = Math.floor(centavos / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? centavos - base * (n - 1) : base) / 100);
}

/** Mesmo dia nos meses seguintes (31/01 → 28/02 → 31/03). */
function somarMeses(iso: string, meses: number): string {
  const [a, m, d] = iso.split('-').map(Number) as [number, number, number];
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth(), Math.min(d, ultimo))).toISOString().slice(0, 10);
}

const SELECT_LANCAMENTO = `
  select l.id, l.natureza, l.categoria, l.descricao, l.valor, l.vencimento::text vencimento, l.pago_em::text pago_em,
         l.valor_pago, l.forma_pagamento, l.pessoa_id, pe.nome pessoa, l.processo_id, (select app.cnj_formatar(pr.numero_cnj) from app.processos pr where pr.id = l.processo_id) numero_cnj,
         l.contrato_id, l.parcela, l.parcelas, l.reembolsavel, l.reembolso_de_id, l.observacoes, l.cancelado_em,
         l.aprovacao, l.aprovacao_motivo, l.boleto_nome, l.codigo_barras,
         case when l.cancelado_em is not null then 'cancelado' when l.pago_em is not null then 'pago'
              when l.vencimento < h.hoje then 'vencido' else 'aberto' end situacao,
         u.nome criado_por,
         (select json_build_object('id', cb.id, 'forma', cb.forma, 'status', cb.status, 'link', cb.link, 'link_boleto', cb.link_boleto,
                                   'linha_digitavel', cb.linha_digitavel, 'pix_copia_cola', cb.pix_copia_cola, 'vencimento', cb.vencimento)
            from app.cobrancas cb where cb.lancamento_id = l.id and cb.status <> 'cancelada' order by cb.criado_em desc limit 1) cobranca,
         (select json_build_object('id', n.id, 'status', n.status, 'numero', n.numero, 'link_pdf', n.link_pdf, 'mensagem', n.mensagem)
            from app.notas_fiscais n where n.lancamento_id = l.id and n.status <> 'cancelada' order by n.criado_em desc limit 1) nota,
         exists (select 1 from app.repasses rp where rp.pagamento_id = l.id) eh_repasse,
         exists (select 1 from app.fatura_horas fh where fh.lancamento_id = l.id) eh_fatura_horas
    from app.lancamentos l
    cross join lateral (select (now() at time zone e.fuso_horario)::date hoje from app.escritorios e where e.id = l.escritorio_id) h
    left join app.pessoas pe on pe.id = l.pessoa_id
    left join app.usuarios u on u.id = l.criado_por`;

@Controller('financeiro')
@UseGuards(ContextoGuard)
export class FinanceiroController {
  constructor(private readonly banco: BancoService) {}

  /** Só quem tem a permissão "financeiro" mexe no financeiro (o banco também barra pela RLS). */
  private comGestao<T>(ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'financeiro', 'Você não tem permissão para o financeiro. Fale com o sócio administrador.');
      return fn(c);
    });
  }

  /** Resumo do mês: previsto x realizado, atrasos, por categoria, maiores devedores e próximos vencimentos. */
  @Get('resumo')
  async resumo(@Contexto() ctx: ContextoRequisicao, @Query('mes') mes?: string) {
    if (mes && !/^\d{4}-\d{2}$/.test(mes)) throw new BadRequestException('Mês inválido (use AAAA-MM).');
    return this.comGestao(ctx, async (c) => {
      const p = (await c.query<{ de: string; ate: string; hoje: string }>(
        `select d::text de, (d + interval '1 month' - interval '1 day')::date::text ate, hoje::text hoje
           from (select coalesce(to_date($1, 'YYYY-MM'), date_trunc('month', h)::date) d, h hoje
                   from (select (now() at time zone fuso_horario)::date h from app.escritorios where id = app.tenant_atual()) x) y`,
        [mes ?? null])).rows[0]!;
      const [totais, atraso, categorias, devedores, proximos] = await emSequencia([
        () => c.query(
          `select natureza,
                  coalesce(sum(valor) filter (where vencimento between $1 and $2), 0) previsto,
                  coalesce(sum(valor_pago) filter (where pago_em between $1 and $2), 0) realizado,
                  coalesce(sum(valor) filter (where vencimento between $1 and $2 and pago_em is null), 0) pendente
             from app.lancamentos where cancelado_em is null and excluido_em is null group by natureza`, [p.de, p.ate]),
        () => c.query(
          `select natureza, coalesce(sum(valor), 0) total, count(*)::int quantidade
             from app.lancamentos where cancelado_em is null and excluido_em is null and pago_em is null and vencimento < $1 group by natureza`, [p.hoje]),
        () => c.query(
          `select natureza, categoria,
                  coalesce(sum(valor) filter (where vencimento between $1 and $2), 0) previsto,
                  coalesce(sum(valor_pago) filter (where pago_em between $1 and $2), 0) realizado
             from app.lancamentos where cancelado_em is null and excluido_em is null
              and (vencimento between $1 and $2 or pago_em between $1 and $2)
            group by natureza, categoria order by natureza, realizado desc, previsto desc`, [p.de, p.ate]),
        () => c.query(
          `select l.pessoa_id, pe.nome, sum(l.valor) total, count(*)::int quantidade, min(l.vencimento)::text mais_antigo
             from app.lancamentos l join app.pessoas pe on pe.id = l.pessoa_id
            where l.natureza = 'receita' and l.cancelado_em is null and l.excluido_em is null and l.pago_em is null and l.vencimento < $1
            group by l.pessoa_id, pe.nome order by total desc limit 10`, [p.hoje]),
        () => c.query(`${SELECT_LANCAMENTO}
            where l.cancelado_em is null and l.excluido_em is null and l.pago_em is null and l.vencimento between h.hoje and h.hoje + 15
            order by l.vencimento, l.natureza limit 30`),
      ]);
      const de = (n: string) => totais.rows.find((r) => r.natureza === n) ?? { previsto: 0, realizado: 0, pendente: 0 };
      const at = (n: string) => atraso.rows.find((r) => r.natureza === n) ?? { total: 0, quantidade: 0 };
      const receitas = de('receita');
      const despesas = de('despesa');
      return {
        periodo: p, receitas, despesas,
        saldo: Number(receitas.realizado) - Number(despesas.realizado),
        atrasado: { receber: at('receita'), pagar: at('despesa') },
        categorias: categorias.rows, devedores: devedores.rows, proximos: proximos.rows,
      };
    });
  }

  @Get('lancamentos')
  async listar(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const natureza = umDe(q.natureza, 'a natureza', ['receita', 'despesa'] as const, { obrigatorio: false });
    const situacao = umDe(q.situacao, 'a situação', ['aberto', 'vencido', 'pago', 'cancelado', 'pendente'] as const, { obrigatorio: false });
    const de = data(q.de, 'a data inicial', { obrigatorio: false });
    const ate = data(q.ate, 'a data final', { obrigatorio: false });
    const pessoaId = uuid(q.pessoaId, 'o cliente', { obrigatorio: false });
    const processoId = uuid(q.processoId, 'o processo', { obrigatorio: false });
    return this.comGestao(ctx, async (c) => (await c.query(
      `select * from (${SELECT_LANCAMENTO}) x
        where ($1::app.natureza_lancamento is null or natureza = $1)
          and ($2::text is null or situacao = $2 or ($2 = 'pendente' and situacao in ('aberto', 'vencido')))
          and ($2::text = 'cancelado' or situacao <> 'cancelado')
          and ($3::date is null or coalesce(pago_em::date, vencimento::date) >= $3)
          and ($4::date is null or coalesce(pago_em::date, vencimento::date) <= $4)
          and ($5::uuid is null or pessoa_id = $5)
          and ($6::uuid is null or processo_id = $6)
        order by coalesce(pago_em::date, vencimento::date) desc, descricao
        limit 500`, [natureza, situacao, de, ate, pessoaId, processoId])).rows);
  }

  /** Lançamento avulso ou parcelado. Despesa reembolsável gera a cobrança ao cliente. */
  @Post('lancamentos')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const natureza = umDe(b.natureza, 'a natureza', ['receita', 'despesa'] as const)!;
    const categoria = umDe(b.categoria, 'a categoria', CATEGORIAS)!;
    const descricao = texto(b.descricao, 'a descrição', { max: 280 })!;
    const total = dinheiro(b.valor, 'o valor')!;
    const vencimento = data(b.vencimento, 'o vencimento')!;
    const parcelas = b.parcelas ? inteiro(b.parcelas, 'O número de parcelas', { min: 1, max: 60 }) : 1;
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    // Receita ligada a contrato (ex.: êxito recebido) entra na divisão de honorários do contrato.
    const contratoId = natureza === 'receita' ? uuid(b.contratoId, 'o contrato', { obrigatorio: false }) : null;
    const reembolsavel = natureza === 'despesa' && (b.reembolsavel === true || b.reembolsavel === 'true' || b.reembolsavel === 'on');
    if (reembolsavel && !pessoaId) throw new BadRequestException('Para cobrar a despesa do cliente, escolha o cliente.');
    const observacoes = texto(b.observacoes, 'as observações', { obrigatorio: false, max: 2000 });
    const jaPago = b.jaPago === true || b.jaPago === 'true' || b.jaPago === 'on';
    const forma = umDe(b.formaPagamento, 'a forma de pagamento', FORMAS, { obrigatorio: false });
    if (jaPago && parcelas > 1) throw new BadRequestException('Lançamento parcelado entra em aberto; dê baixa em cada parcela.');

    return this.comGestao(ctx, async (c) => {
      const ids: string[] = [];
      const valores = dividir(total, parcelas);
      for (const [i, valor] of valores.entries()) {
        const r = await c.query<{ id: string }>(
          `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pessoa_id, processo_id, parcela, parcelas,
                                        reembolsavel, observacoes, pago_em, valor_pago, forma_pagamento, contrato_id, criado_por)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, app.usuario_atual()) returning id`,
          [natureza, categoria, parcelas > 1 ? `${descricao} (${i + 1}/${parcelas})` : descricao, valor, somarMeses(vencimento, i),
            pessoaId, processoId, parcelas > 1 ? i + 1 : null, parcelas > 1 ? parcelas : null, reembolsavel, observacoes,
            jaPago ? vencimento : null, jaPago ? valor : null, jaPago ? forma : null, contratoId]);
        ids.push(r.rows[0]!.id);
        if (jaPago) await c.query('select app.gerar_repasses($1)', [r.rows[0]!.id]);
        if (reembolsavel) {
          await c.query(
            `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pessoa_id, processo_id, reembolso_de_id, criado_por)
             values ('receita', 'reembolso', $1, $2, $3, $4, $5, $6, app.usuario_atual())`,
            [`Reembolso: ${descricao}${parcelas > 1 ? ` (${i + 1}/${parcelas})` : ''}`, valor, somarMeses(vencimento, i), pessoaId, processoId, r.rows[0]!.id]);
        }
      }
      return { ids };
    });
  }

  /** Correção de lançamento ainda não pago. */
  @Patch('lancamentos/:id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    if ('descricao' in b) campos.push(['descricao', texto(b.descricao, 'a descrição', { max: 280 })]);
    if ('valor' in b) campos.push(['valor', dinheiro(b.valor, 'o valor')]);
    if ('vencimento' in b) campos.push(['vencimento', data(b.vencimento, 'o vencimento')]);
    if ('categoria' in b) campos.push(['categoria', umDe(b.categoria, 'a categoria', CATEGORIAS)]);
    if ('observacoes' in b) campos.push(['observacoes', texto(b.observacoes, 'as observações', { obrigatorio: false, max: 2000 })]);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    return this.comGestao(ctx, async (c) => {
      const atual = await this.situacaoDe(c, id);
      if (atual !== 'aberto' && atual !== 'vencido') throw new BadRequestException('Só dá para corrigir lançamento em aberto. Estorne a baixa antes.');
      if (campos.some(([k]) => k === 'valor' || k === 'vencimento') && (await this.cobrancaAtiva(c, id))) {
        throw new BadRequestException('Este lançamento tem boleto ou PIX emitido. Cancele a cobrança para mudar valor ou vencimento.');
      }
      await c.query(`update app.lancamentos set ${campos.map(([k], i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [id, ...campos.map(([, v]) => v)]);
      return { id };
    });
  }

  private async cobrancaAtiva(c: pg.PoolClient, id: string): Promise<boolean> {
    return !!(await c.query("select 1 from app.cobrancas where lancamento_id = $1 and status in ('pendente', 'vencida')", [id])).rowCount;
  }

  /** Despesa lançada ao pagar um repasse: só se mexe por lá. */
  private async exigirNaoRepasse(c: pg.PoolClient, id: string) {
    if ((await c.query('select 1 from app.repasses where pagamento_id = $1', [id])).rowCount) {
      throw new BadRequestException('Este lançamento é o pagamento de um repasse: desfaça pelo Financeiro › Repasses.');
    }
  }

  private async situacaoDe(c: pg.PoolClient, id: string): Promise<string> {
    const r = await c.query<{ situacao: string }>(`select situacao from (${SELECT_LANCAMENTO}) x where id = $1`, [id]);
    if (!r.rows[0]) throw new NotFoundException('Lançamento não encontrado.');
    return r.rows[0].situacao;
  }

  @Post('lancamentos/:id/baixa')
  @HttpCode(200)
  async baixar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const pagoEm = data(b.pagoEm, 'a data do pagamento')!;
    const valorPago = dinheiro(b.valorPago, 'o valor pago', { obrigatorio: false });
    const forma = umDe(b.formaPagamento, 'a forma de pagamento', FORMAS, { obrigatorio: false });
    return this.comGestao(ctx, async (c) => {
      const s = await this.situacaoDe(c, id);
      if (s === 'pago') throw new BadRequestException('Este lançamento já está baixado.');
      if (s === 'cancelado') throw new BadRequestException('Lançamento cancelado não recebe baixa.');
      // Duas baixas ao mesmo tempo (dois cliques, duas pessoas): só a primeira grava, e os repasses
      // não saem em dobro.
      const r = await c.query(
        `update app.lancamentos set pago_em = $2, valor_pago = coalesce($3, valor), forma_pagamento = $4 where id = $1 and pago_em is null`,
        [id, pagoEm, valorPago, forma]);
      if (!r.rowCount) throw new BadRequestException('Este lançamento já está baixado.');
      const repasses = (await c.query<{ n: number }>('select app.gerar_repasses($1) n', [id])).rows[0]!.n;
      return { id, repasses };
    });
  }

  @Post('lancamentos/:id/estorno')
  @HttpCode(200)
  async estornar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.comGestao(ctx, async (c) => {
      if ((await this.situacaoDe(c, id)) !== 'pago') throw new BadRequestException('Só dá para estornar lançamento baixado.');
      await this.exigirNaoRepasse(c, id);
      if ((await c.query('select 1 from app.repasses where lancamento_id = $1 and cancelado_em is null and pago_em is not null', [id])).rowCount) {
        throw new BadRequestException('Já há repasse pago deste recebimento. Desfaça o pagamento do repasse antes de estornar.');
      }
      await c.query('update app.repasses set cancelado_em = now() where lancamento_id = $1 and cancelado_em is null', [id]);
      await c.query('update app.lancamentos set pago_em = null, valor_pago = null, forma_pagamento = null where id = $1', [id]);
      return { id };
    });
  }

  /** Cancela o lançamento (e a cobrança de reembolso ligada a uma despesa). Nada é apagado. */
  @Post('lancamentos/:id/cancelar')
  @HttpCode(200)
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.comGestao(ctx, async (c) => {
      const s = await this.situacaoDe(c, id);
      if (s === 'pago') throw new BadRequestException('Lançamento baixado: estorne a baixa antes de cancelar.');
      if (s === 'cancelado') return { id };
      await this.exigirNaoRepasse(c, id);
      if (await this.cobrancaAtiva(c, id)) throw new BadRequestException('Este lançamento tem boleto ou PIX emitido. Cancele a cobrança antes.');
      if ((await c.query("select 1 from app.notas_fiscais where lancamento_id = $1 and status in ('processando', 'emitida')", [id])).rowCount) {
        throw new BadRequestException('Este lançamento tem nota fiscal emitida. Cancele a nota antes.');
      }
      await c.query(
        `update app.lancamentos set cancelado_em = now()
          where (id = $1 or (reembolso_de_id = $1 and pago_em is null)) and cancelado_em is null`, [id]);
      return { id };
    });
  }

  // --- Contratos de honorários ------------------------------------------------------

  @Get('contratos')
  async contratos(@Contexto() ctx: ContextoRequisicao, @Query('pessoaId') pessoaId?: string) {
    const pessoa = uuid(pessoaId, 'o cliente', { obrigatorio: false });
    return this.comGestao(ctx, async (c) => (await c.query(
      `select ct.id, ct.tipo, ct.descricao, ct.valor, ct.percentual_exito, ct.assinado_em::text assinado_em, ct.status, ct.observacoes,
              ct.pessoa_id, pe.nome pessoa, ct.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, ct.criado_em,
              ct.asaas_assinatura_id assinatura, ct.assinatura_forma, ct.valor_hora,
              coalesce(sum(l.valor) filter (where l.cancelado_em is null), 0) lancado,
              coalesce(sum(l.valor_pago) filter (where l.cancelado_em is null), 0) recebido,
              count(l.id) filter (where l.cancelado_em is null and l.pago_em is null)::int parcelas_abertas,
              (select coalesce(json_agg(json_build_object('usuario_id', r.usuario_id, 'pessoa_id', r.pessoa_id,
                                                          'nome', coalesce(u.nome, pr2.nome), 'percentual', r.percentual) order by r.percentual desc), '[]'::json)
                 from app.rateios_honorarios r left join app.usuarios u on u.id = r.usuario_id left join app.pessoas pr2 on pr2.id = r.pessoa_id
                where r.contrato_id = ct.id) rateio
         from app.contratos_honorarios ct
         join app.pessoas pe on pe.id = ct.pessoa_id
         left join app.processos pr on pr.id = ct.processo_id
         left join app.lancamentos l on l.contrato_id = ct.id
        where ($1::uuid is null or ct.pessoa_id = $1)
        group by ct.id, pe.nome, pr.numero_cnj
        order by (ct.status = 'ativo') desc, ct.criado_em desc`, [pessoa])).rows);
  }

  /**
   * Contrato de honorários. Com "parcelas" e "primeiroVencimento", já lança as receitas:
   * mensal = N mensalidades do valor; fixo, por ato e misto = valor dividido em N.
   */
  @Post('contratos')
  async criarContrato(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const tipo = umDe(b.tipo, 'o tipo de honorário', TIPOS_HONORARIO)!;
    const descricao = texto(b.descricao, 'a descrição', { max: 280 })!;
    const valor = dinheiro(b.valor, 'o valor', { obrigatorio: tipo !== 'exito' });
    const percentual = b.percentualExito !== undefined && b.percentualExito !== '' ? Number(String(b.percentualExito).replace(',', '.')) : null;
    if (percentual !== null && !(percentual > 0 && percentual <= 100)) throw new BadRequestException('Percentual de êxito inválido.');
    if ((tipo === 'exito' || tipo === 'misto') && percentual === null) throw new BadRequestException('Informe o percentual de êxito.');
    const assinadoEm = data(b.assinadoEm, 'a data de assinatura', { obrigatorio: false });
    const observacoes = texto(b.observacoes, 'as observações', { obrigatorio: false, max: 2000 });
    const parcelas = b.parcelas ? inteiro(b.parcelas, 'O número de parcelas', { min: 1, max: 120 }) : 0;
    const primeiro = parcelas ? data(b.primeiroVencimento, 'o primeiro vencimento')! : null;
    if (parcelas && !valor) throw new BadRequestException('Contrato só de êxito não gera parcelas: lance o êxito quando receber.');

    return this.comGestao(ctx, async (c) => {
      const ct = await c.query<{ id: string }>(
        `insert into app.contratos_honorarios (pessoa_id, processo_id, tipo, descricao, valor, percentual_exito, assinado_em, observacoes, criado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8, app.usuario_atual()) returning id`,
        [pessoaId, processoId, tipo, descricao, valor, percentual, assinadoEm, observacoes]);
      const id = ct.rows[0]!.id;
      if (parcelas && valor && primeiro) {
        const valores = tipo === 'mensal' ? Array.from({ length: parcelas }, () => valor) : dividir(valor, parcelas);
        for (const [i, v] of valores.entries()) {
          await c.query(
            `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pessoa_id, processo_id, contrato_id, parcela, parcelas, criado_por)
             values ('receita', 'honorarios', $1, $2, $3, $4, $5, $6, $7, $8, app.usuario_atual())`,
            [`${descricao}${parcelas > 1 ? ` (${i + 1}/${parcelas})` : ''}`, v, somarMeses(primeiro, i), pessoaId, processoId, id,
              parcelas > 1 ? i + 1 : null, parcelas > 1 ? parcelas : null]);
        }
      }
      return { id };
    });
  }

  /** Encerrar ou cancelar o contrato. Cancelar também cancela as parcelas ainda em aberto. */
  @Patch('contratos/:id')
  async editarContrato(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const status = umDe(b.status, 'a situação', ['ativo', 'encerrado', 'cancelado'] as const)!;
    return this.comGestao(ctx, async (c) => {
      const r = await c.query('update app.contratos_honorarios set status = $2 where id = $1 returning id', [id, status]);
      if (!r.rows[0]) throw new NotFoundException('Contrato não encontrado.');
      if (status === 'cancelado') {
        await c.query('update app.lancamentos set cancelado_em = now() where contrato_id = $1 and pago_em is null and cancelado_em is null', [id]);
      }
      return { id };
    });
  }

  // --- Documentos para imprimir --------------------------------------------------------

  /** Dados do recibo de uma receita baixada (com o valor por extenso). */
  @Get('recibo/:id')
  async recibo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.comGestao(ctx, async (c) => {
      const r = await c.query(
        `select l.id, l.descricao, l.valor_pago, l.pago_em::text pago_em, l.forma_pagamento, l.natureza,
                pe.nome pagador, pe.documento pagador_documento, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                e.nome escritorio, e.cnpj escritorio_cnpj, u.nome emitido_por
           from app.lancamentos l
           join app.escritorios e on e.id = l.escritorio_id
           left join app.pessoas pe on pe.id = l.pessoa_id
           left join app.processos pr on pr.id = l.processo_id
           left join app.usuarios u on u.id = app.usuario_atual()
          where l.id = $1 and l.cancelado_em is null`, [id]);
      const l = r.rows[0];
      if (!l) throw new NotFoundException('Lançamento não encontrado.');
      if (l.natureza !== 'receita' || !l.pago_em) throw new BadRequestException('Recibo só de receita já recebida.');
      return { ...l, valor_extenso: valorPorExtenso(Number(l.valor_pago)) };
    });
  }

  /** Prestação de contas ao cliente: despesas cobradas, reembolsos e honorários no período. */
  @Get('prestacao/:pessoaId')
  async prestacao(@Contexto() ctx: ContextoRequisicao, @Param('pessoaId', ParseUUIDPipe) pessoaId: string,
                  @Query('de') de?: string, @Query('ate') ate?: string) {
    const inicio = data(de, 'a data inicial', { obrigatorio: false });
    const fim = data(ate, 'a data final', { obrigatorio: false });
    return this.comGestao(ctx, async (c) => {
      const pessoa = (await c.query(
        `select pe.id, pe.nome, pe.documento, e.nome escritorio, e.cnpj escritorio_cnpj
           from app.pessoas pe join app.escritorios e on e.id = pe.escritorio_id where pe.id = $1`, [pessoaId])).rows[0];
      if (!pessoa) throw new NotFoundException('Cliente não encontrado.');
      const itens = (await c.query(`select * from (${SELECT_LANCAMENTO}) x
          where pessoa_id = $1 and situacao <> 'cancelado'
            and ($2::date is null or vencimento::date >= $2) and ($3::date is null or vencimento::date <= $3)
          order by vencimento, natureza desc`, [pessoaId, inicio, fim])).rows;
      // Soma em centavos: somar reais com casas decimais em ponto flutuante dá 737.8199999.
      const soma = (f: (i: Record<string, unknown>) => boolean, campo = 'valor') =>
        itens.filter(f).reduce((s, i) => s + Math.round(Number(i[campo] ?? 0) * 100), 0) / 100;
      return {
        pessoa, de: inicio, ate: fim, itens,
        totais: {
          despesasCobradas: soma((i) => i.natureza === 'despesa' && i.reembolsavel === true),
          cobradoCliente: soma((i) => i.natureza === 'receita'),
          pagoCliente: soma((i) => i.natureza === 'receita' && i.situacao === 'pago', 'valor_pago'),
          emAberto: soma((i) => i.natureza === 'receita' && i.situacao !== 'pago'),
        },
      };
    });
  }
}
