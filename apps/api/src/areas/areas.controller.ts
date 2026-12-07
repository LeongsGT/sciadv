import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { IndicesService } from '../calculos/calculos.controller.js';
import { calcular, mesesEntre, type ParametrosCalculo, seriesNecessarias } from '../calculos/calculo.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';
import { calcularDebito, type Obrigacao, revisar } from './alimentos.js';
import { calcularCustas, conferirPiso, faixaVigente, type FaixaCustas, type ItemHonorarios } from './custas.js';
import { atestado, type Evento, type Execucao, prazosDaPrisao } from './penal.js';
import { calcularRmi, carencia, idadeEm, parcelasAtrasadas, quandoCumpre, regras, type Segurado, tempoContribuicao, type Vinculo } from './previdenciario.js';
import { calcularAdicional, calcularHorasExtras, calcularRescisao, type Motivo } from './trabalhista.js';

const num = (v: unknown, nome: string, { min = 0, max = 99_999_999, obrigatorio = true } = {}): number => {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Informe ${nome}.`);
    return 0;
  }
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`${nome}: valor inválido.`);
  return n;
};

const MOTIVOS = ['sem_justa_causa', 'justa_causa', 'pedido_demissao', 'acordo_484a', 'termino_contrato', 'rescisao_indireta'] as const;

/**
 * Áreas do direito (backlog 361 a 370, 384 e 385): os cálculos que cada área precisa e que um
 * sistema genérico não dá. Os motores são funções puras; aqui só entram os dados do banco e sai a
 * memória de cálculo. Nenhum resultado é laudo: a tela diz, em todos, que quem assina confere.
 */
@Controller('areas')
@UseGuards(ContextoGuard)
export class AreasController {
  constructor(private readonly banco: BancoService, private readonly indices: IndicesService) {}

  // --- Previdenciário (361, 362) ----------------------------------------------------------------

  /** O CNIS cadastrado, com os vínculos. */
  private async lerCnis(c: pg.PoolClient, id: string) {
    const cnis = (await c.query<{ id: string; nascimento: string; sexo: 'f' | 'm'; especie: Segurado['especie']; dib: string | null; pessoa_id: string; nome: string }>(
      `select k.id, to_char(k.nascimento, 'YYYY-MM-DD') nascimento, k.sexo, k.especie,
              to_char(k.dib, 'YYYY-MM-DD') dib, k.pessoa_id, p.nome
         from app.cnis k join app.pessoas p on p.id = k.pessoa_id where k.id = $1`, [id])).rows[0];
    if (!cnis) throw new NotFoundException('CNIS não encontrado.');
    const vinculos = (await c.query<Vinculo & { id: string }>(
      `select id, empregador, to_char(inicio, 'YYYY-MM-DD') inicio, to_char(fim, 'YYYY-MM-DD') fim,
              tipo, especial_fator::float "especialFator", conta_carencia "contaCarencia", remuneracoes
         from app.cnis_vinculos where cnis_id = $1 order by inicio`, [id])).rows;
    return { cnis, vinculos };
  }

  @Get('previdenciario/:id')
  async previdenciario(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Query('data') dataQuery?: string) {
    const quando = lerData(dataQuery, 'a data da simulação', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = quando ?? (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const { cnis, vinculos } = await this.lerCnis(c, id);
      const seg: Segurado = { nascimento: cnis.nascimento, sexo: cnis.sexo, especie: cnis.especie };
      const tempo = tempoContribuicao(vinculos, hoje);
      return {
        cnis: { id: cnis.id, nome: cnis.nome, pessoaId: cnis.pessoa_id, ...seg, dib: cnis.dib },
        data: hoje,
        idade: idadeEm(cnis.nascimento, hoje),
        tempo,
        carencia: carencia(vinculos, hoje),
        vinculos: vinculos.length,
        regras: regras(seg, vinculos, hoje),
        quandoCumpre: quandoCumpre(seg, vinculos, hoje),
        aviso: 'Esta simulação segue a lei citada em cada regra, mas o INSS tem detalhes de caso (atividade especial, períodos rurais sem registro, concomitância) que nenhum sistema decide sozinho. Confira antes de orientar o cliente.',
      };
    });
  }

  /** RMI e atrasados (362), com a conferência contra o que o INSS concedeu. */
  @Post('previdenciario/:id/rmi')
  async rmi(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const dib = lerData(b.dib, 'a data de início do benefício')!;
    const rmiDoInss = b.rmiDoInss === undefined || b.rmiDoInss === '' ? null : num(b.rmiDoInss, 'a RMI do INSS', { max: 999_999 });
    const ateCalculo = lerData(b.ate, 'a data do cálculo', { obrigatorio: false });
    const guardar = b.guardar === true || b.guardar === 'true';

    const dados = await this.banco.comEscritorio(ctx, async (c) => {
      const hoje = ateCalculo ?? (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const { cnis, vinculos } = await this.lerCnis(c, id);
      const limites = (await c.query<{ salario_minimo: string; teto_inss: string }>(
        'select salario_minimo::text, teto_inss::text from app.previdencia_parametros where ano = $1', [Number(dib.slice(0, 4))])).rows[0];
      return { cnis, vinculos, hoje, limites };
    });

    // Os salários de contribuição vêm dos vínculos, somados por mês (concomitância soma, até o teto).
    const brutos: Record<string, number> = {};
    for (const v of dados.vinculos) {
      for (const [mes, valor] of Object.entries(v.remuneracoes ?? {})) {
        const n = Number(valor);
        if (Number.isFinite(n) && n > 0) brutos[mes] = (brutos[mes] ?? 0) + n;
      }
    }
    // Só as competências de 07/1994 em diante entram na média, mas as anteriores seguem para o
    // cálculo (sem correção) para ele poder dizer quantas ficaram de fora — e não sumir com elas.
    const naMedia = Object.keys(brutos).filter((m) => m >= '1994-07').sort();
    // Correção dos salários pelo INPC até a data do cálculo (Lei 8.213/1991, art. 29-B).
    const corrigidos: Record<string, number> = { ...brutos };
    if (naMedia.length) {
      const tabela = await this.indices.tabela(['inpc'], `${naMedia[0]!}-01`, dados.hoje);
      for (const m of naMedia) {
        let fator = 1;
        for (const mm of mesesEntre(`${m}-01`, dados.hoje)) fator *= 1 + (tabela.inpc?.[mm] ?? 0) / 100;
        corrigidos[m] = brutos[m]! * fator;
      }
    }

    const tempo = tempoContribuicao(dados.vinculos, dib);
    const resultado = calcularRmi({
      sexo: dados.cnis.sexo, dib, salarios: corrigidos, tempoDias: tempo.dias,
      salarioMinimo: dados.limites ? Number(dados.limites.salario_minimo) : null,
      tetoInss: dados.limites ? Number(dados.limites.teto_inss) : null,
      rmiDoInss,
    });
    const atrasados = parcelasAtrasadas(dib, dados.hoje, resultado.rmi, rmiDoInss ?? 0);
    const corpo = {
      cnis: { id: dados.cnis.id, nome: dados.cnis.nome },
      dib, data: dados.hoje, tempo, resultado, atrasados,
      totalAtrasados: Math.round(atrasados.reduce((s, p) => s + p.valor, 0) * 100) / 100,
      aviso: 'A RMI depende de todos os salários de contribuição estarem no CNIS. Falta de competência muda a média — confira o extrato antes de pedir revisão.',
    };
    if (!guardar) return corpo;
    const titulo = texto(b.titulo, 'o título do cálculo', { max: 200 }) ?? `RMI de ${dados.cnis.nome}`;
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const salvo = await this.guardar(ctx, 'previdenciario', titulo, processoId, { dib, rmiDoInss, cnisId: id }, corpo);
    return { ...corpo, calculoId: salvo.id };
  }

  // --- Trabalhista (363) ------------------------------------------------------------------------

  @Post('trabalhista/rescisao')
  async rescisao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const p = {
      salarioMensal: num(b.salarioMensal, 'o salário mensal', { min: 1, max: 1_000_000 }),
      admissao: lerData(b.admissao, 'a admissão')!,
      saida: lerData(b.saida, 'a saída')!,
      motivo: umDe(b.motivo, 'o motivo', MOTIVOS)! as Motivo,
      avisoCumprido: b.avisoCumprido === true || b.avisoCumprido === 'true',
      feriasVencidasDias: num(b.feriasVencidasDias, 'as férias vencidas', { max: 90, obrigatorio: false }),
      saldoFgts: num(b.saldoFgts, 'o saldo do FGTS', { max: 10_000_000, obrigatorio: false }),
      mediaVariaveis: num(b.mediaVariaveis, 'a média de variáveis', { max: 1_000_000, obrigatorio: false }),
    };
    if (p.saida < p.admissao) throw new BadRequestException('A saída não pode ser antes da admissão.');
    const resultado = calcularRescisao(p);
    if (b.guardar === true || b.guardar === 'true') {
      const titulo = texto(b.titulo, 'o título do cálculo', { max: 200 })!;
      const salvo = await this.guardar(ctx, 'trabalhista', titulo, uuid(b.processoId, 'o processo', { obrigatorio: false }), p, resultado);
      return { parametros: p, resultado, calculoId: salvo.id };
    }
    return { parametros: p, resultado };
  }

  @Post('trabalhista/horas-extras')
  async horasExtras(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const meses = (Array.isArray(b.meses) ? b.meses : []).map((x, i) => {
      const m = x as Record<string, unknown>;
      const mes = String(m.mes ?? '');
      if (!/^\d{4}-\d{2}$/.test(mes)) throw new BadRequestException(`Informe o mês da linha ${i + 1} (AAAA-MM).`);
      return {
        mes,
        horas: num(m.horas, `as horas da linha ${i + 1}`, { min: 0, max: 400 }),
        adicional: num(m.adicional, `o adicional da linha ${i + 1}`, { min: 0, max: 200 }),
        diasUteis: num(m.diasUteis, 'os dias úteis', { min: 1, max: 31, obrigatorio: false }) || 25,
        domingosFeriados: num(m.domingosFeriados, 'os domingos e feriados', { min: 0, max: 15, obrigatorio: false }) || 5,
      };
    });
    if (!meses.length || meses.length > 240) throw new BadRequestException('Informe de 1 a 240 meses.');
    const p = {
      salarioMensal: num(b.salarioMensal, 'o salário mensal', { min: 1, max: 1_000_000 }),
      divisor: num(b.divisor, 'o divisor', { min: 1, max: 300, obrigatorio: false }) || 220,
      meses, reflexos: b.reflexos !== false && b.reflexos !== 'false',
      multaFgts: num(b.multaFgts, 'a multa do FGTS', { min: 0, max: 40, obrigatorio: false }),
    };
    const resultado = calcularHorasExtras(p);
    if (b.guardar === true || b.guardar === 'true') {
      const titulo = texto(b.titulo, 'o título do cálculo', { max: 200 })!;
      const salvo = await this.guardar(ctx, 'trabalhista', titulo, uuid(b.processoId, 'o processo', { obrigatorio: false }), p, resultado);
      return { parametros: p, resultado, calculoId: salvo.id };
    }
    return { parametros: p, resultado };
  }

  @Post('trabalhista/adicional')
  async adicional(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o adicional', ['noturno', 'insalubridade', 'periculosidade'] as const)!;
    const ano = Number(String(b.ano ?? '').slice(0, 4)) || new Date().getUTCFullYear();
    const piso = tipo === 'insalubridade'
      ? await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ v: string }>(
        'select salario_minimo::text v from app.previdencia_parametros where ano = $1', [ano])).rows[0]?.v)
      : undefined;
    const p = {
      tipo,
      salarioMensal: num(b.salarioMensal, 'o salário mensal', { min: 1, max: 1_000_000 }),
      meses: num(b.meses, 'os meses', { min: 1, max: 600 }),
      grau: umDe(b.grau, 'o grau', ['minimo', 'medio', 'maximo'] as const, { obrigatorio: false }) ?? undefined,
      horasNoturnas: num(b.horasNoturnas, 'as horas noturnas', { min: 0, max: 400, obrigatorio: false }),
      divisor: num(b.divisor, 'o divisor', { min: 1, max: 300, obrigatorio: false }) || 220,
      salarioMinimo: piso ? Number(piso) : null,
    };
    return { parametros: { ...p, ano }, resultado: calcularAdicional(p) };
  }

  // --- Alimentos (368) --------------------------------------------------------------------------

  @Post('alimentos/:id/debito')
  async debitoAlimentos(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const ajuizamento = lerData(b.ajuizamento, 'a data do pedido')!;
    const ate = lerData(b.ate, 'a data final', { obrigatorio: false });
    const rendimentos: Record<string, number> = {};
    for (const [k, v] of Object.entries((b.rendimentos as Record<string, unknown>) ?? {})) {
      if (/^\d{4}-\d{2}$/.test(k) && Number.isFinite(Number(v))) rendimentos[k] = Number(v);
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      const o = (await c.query<Obrigacao & { id: string; descricao: string }>(
        `select id, descricao, base, percentual::float, salarios::float, valor_fixo::float "valorFixo",
                dia_vencimento "diaVencimento", to_char(desde, 'YYYY-MM-DD') desde, to_char(ate, 'YYYY-MM-DD') ate
           from app.alimentos where id = $1`, [id])).rows[0];
      if (!o) throw new NotFoundException('Obrigação de alimentos não encontrada.');
      const hoje = ate ?? (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const pagamentos = (await c.query<{ mes: string; pago: string }>(
        `select to_char(mes, 'YYYY-MM') mes, pago::text from app.alimentos_pagamentos where alimentos_id = $1`, [id])).rows
        .map((r) => ({ mes: r.mes, pago: Number(r.pago) }));
      const piso = Object.fromEntries((await c.query<{ ano: number; v: string }>(
        'select ano, salario_minimo::text v from app.previdencia_parametros')).rows.map((r) => [r.ano, Number(r.v)]));
      return {
        obrigacao: { id: o.id, descricao: o.descricao, base: o.base },
        resultado: calcularDebito(o, pagamentos, hoje, ajuizamento, piso, rendimentos),
        data: hoje,
      };
    });
  }

  @Post('alimentos/:id/revisao')
  async revisaoAlimentos(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const atual = num(b.atual, 'o valor de hoje', { min: 0, max: 1_000_000 });
    const rendimentoNovo = b.rendimentoNovo === undefined || b.rendimentoNovo === '' ? null : num(b.rendimentoNovo, 'o rendimento atual', { max: 10_000_000 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const o = (await c.query<Obrigacao>(
        `select base, percentual::float, salarios::float, valor_fixo::float "valorFixo", dia_vencimento "diaVencimento",
                to_char(desde, 'YYYY-MM-DD') desde, to_char(ate, 'YYYY-MM-DD') ate from app.alimentos where id = $1`, [id])).rows[0];
      if (!o) throw new NotFoundException('Obrigação de alimentos não encontrada.');
      const piso = (await c.query<{ v: string }>(
        'select salario_minimo::text v from app.previdencia_parametros order by ano desc limit 1')).rows[0];
      return revisar(o, atual, rendimentoNovo, piso ? Number(piso.v) : null);
    });
  }

  // --- Execução penal e prisão (369, 370) -------------------------------------------------------

  @Get('penal/:id/atestado')
  async atestadoPena(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Query('data') dataQuery?: string) {
    const quando = lerData(dataQuery, 'a data', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const e = (await c.query<Execucao & { id: string; nome: string }>(
        `select id, nome, pena_dias "penaDias", to_char(inicio, 'YYYY-MM-DD') inicio, regime_inicial "regimeInicial",
                primario, violencia, hediondo, reincidente_especifico "reincidenteEspecifico"
           from app.execucoes_penais where id = $1`, [id])).rows[0];
      if (!e) throw new NotFoundException('Execução penal não encontrada.');
      const hoje = quando ?? (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const eventos = (await c.query<Evento>(
        `select tipo, to_char(data, 'YYYY-MM-DD') data, quantidade from app.penal_eventos where execucao_id = $1 order by data`, [id])).rows;
      return { execucao: { id: e.id, nome: e.nome }, data: hoje, atestado: atestado(e, eventos, hoje), eventos: eventos.length };
    });
  }

  /** O que não espera o dia seguinte: prisões abertas e os prazos que correm delas (370). */
  @Get('penal/prisoes/prazos')
  async prazosPrisoes(@Contexto() ctx: ContextoRequisicao) {
    const agora = new Date();
    return this.banco.comEscritorio(ctx, async (c) => {
      const prisoes = (await c.query<{ id: string; nome: string; tipo: 'flagrante' | 'preventiva' | 'temporaria' | 'definitiva'; preso_em: string; custodia_em: string | null; prazo_ate: string | null; hediondo: boolean }>(
        `select p.id, p.nome, p.tipo, p.preso_em, p.custodia_em, to_char(p.prazo_ate, 'YYYY-MM-DD') prazo_ate,
                coalesce(x.hediondo, false) hediondo
           from app.prisoes p
           left join app.execucoes_penais x on x.processo_id = p.processo_id
          where p.relaxada_em is null order by p.preso_em desc limit 200`)).rows;
      return prisoes.map((p) => ({
        id: p.id, nome: p.nome, tipo: p.tipo, presoEm: p.preso_em, custodiaEm: p.custodia_em,
        prazos: prazosDaPrisao({ tipo: p.tipo, presoEm: new Date(p.preso_em).toISOString(), custodiaEm: p.custodia_em, hediondo: p.hediondo, prazoAte: p.prazo_ate }, agora),
      })).filter((p) => p.prazos.length);
    });
  }

  // --- Liquidação pelo índice do tribunal (365) -------------------------------------------------

  /** As regras de correção cadastradas, para a tela abrir o cálculo já no índice certo. */
  @Get('indices-tribunal')
  async indicesTribunal() {
    return this.banco.comoSistema(async (c) => (await c.query(
      `select sigla, to_char(desde, 'YYYY-MM-DD') desde, correcao, juros, taxa_mensal::float "taxaMensal", fonte
         from ref.indices_tribunal order by sigla, desde desc`)).rows);
  }

  /**
   * Liquidação com a regra do tribunal: o mesmo motor do item 157, mas com a correção e os juros que
   * aquele tribunal aplica, e a fonte da regra escrita na memória de cálculo.
   */
  @Post('liquidacao')
  async liquidacao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const sigla = (texto(b.sigla, 'o tribunal ou o regime', { max: 20 }) ?? 'GERAL').toUpperCase();
    const dataCalculo = lerData(b.dataCalculo, 'a data do cálculo')!;
    const parcelas = (Array.isArray(b.parcelas) ? b.parcelas : []).map((x, i) => {
      const p = x as Record<string, unknown>;
      return {
        descricao: texto(p.descricao, `a descrição da parcela ${i + 1}`, { max: 120, obrigatorio: false }) ?? `Parcela ${i + 1}`,
        valor: num(p.valor, `o valor da parcela ${i + 1}`, { min: 0.01, max: 100_000_000 }),
        data: lerData(p.data, `a data da parcela ${i + 1}`)!,
      };
    });
    if (!parcelas.length || parcelas.length > 200) throw new BadRequestException('Informe de 1 a 200 parcelas.');
    if (parcelas.some((p) => p.data > dataCalculo)) throw new BadRequestException('Há parcela com data depois da data do cálculo.');

    const regra = await this.banco.comoSistema(async (c) => (await c.query<{ correcao: string; juros: string; taxa_mensal: string | null; fonte: string; desde: string }>(
      `select correcao, juros, taxa_mensal::text, fonte, to_char(desde, 'YYYY-MM-DD') desde
         from ref.indices_tribunal where sigla = $1 and desde <= $2::date order by desde desc limit 1`, [sigla, dataCalculo])).rows[0]);
    if (!regra) throw new NotFoundException(`Não há regra cadastrada para "${sigla}". Use GERAL, TRABALHISTA ou FAZENDA, ou cadastre a do seu tribunal.`);

    const p: ParametrosCalculo = {
      parcelas, dataCalculo,
      correcao: regra.correcao as ParametrosCalculo['correcao'],
      juros: regra.juros as ParametrosCalculo['juros'],
      taxaJurosMensal: regra.taxa_mensal ? Number(regra.taxa_mensal) : 1,
      jurosDesde: lerData(b.jurosDesde, 'o início dos juros', { obrigatorio: false }),
      multa523: b.multa523 === true || b.multa523 === 'true',
      honorariosCumprimento: b.honorariosCumprimento === true || b.honorariosCumprimento === 'true',
      honorariosPercentual: b.honorariosPercentual ? num(b.honorariosPercentual, 'os honorários', { max: 30 }) : undefined,
    };
    const de = parcelas.map((x) => x.data).sort()[0]!;
    const tabela = await this.indices.tabela(seriesNecessarias(p), p.jurosDesde && p.jurosDesde < de ? p.jurosDesde : de, dataCalculo);
    const resultado = calcular(p, tabela);
    resultado.memoria.unshift(`Regra de ${sigla}, em vigor desde ${regra.desde.split('-').reverse().join('/')}: ${regra.fonte}`);

    if (b.guardar === true || b.guardar === 'true') {
      const titulo = texto(b.titulo, 'o título do cálculo', { max: 200 })!;
      const salvo = await this.guardar(ctx, 'liquidacao', titulo, uuid(b.processoId, 'o processo', { obrigatorio: false }), { ...p, sigla }, resultado);
      return { sigla, regra, parametros: p, resultado, calculoId: salvo.id };
    }
    return { sigla, regra, parametros: p, resultado };
  }

  // --- Custas e piso da OAB (384, 385) ----------------------------------------------------------

  @Post('custas')
  async custas(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const sigla = texto(b.sigla, 'o tribunal', { max: 20 })!;
    const tipo = umDe(b.tipo, 'o tipo', ['inicial', 'recurso', 'preparo', 'execucao'] as const)!;
    const valorCausa = num(b.valorCausa, 'o valor da causa', { min: 0.01, max: 1_000_000_000 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const faixas = (await c.query<FaixaCustas>(
        `select sigla, tipo, percentual::float, minimo::float, maximo::float, porte::float, fonte,
                to_char(vigente_em, 'YYYY-MM-DD') "vigenteEm" from app.tabela_custas`)).rows;
      const f = faixaVigente(faixas, sigla, tipo, hoje);
      if (!f) {
        return {
          temTabela: false,
          recado: `A tabela de custas de ${sigla.toUpperCase()} para "${tipo}" não está cadastrada. Cadastre em Áreas → Tabela de custas, com a fonte, e o cálculo passa a sair com a memória.`,
        };
      }
      return { temTabela: true, ...calcularCustas(valorCausa, f) };
    });
  }

  @Post('honorarios/conferir')
  async conferirHonorarios(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const uf = (texto(b.uf, 'a UF', { max: 2 }) ?? '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(uf)) throw new BadRequestException('Informe a UF com duas letras.');
    const area = texto(b.area, 'a área', { max: 40 })!;
    const proposto = num(b.proposto, 'o valor proposto', { min: 0, max: 100_000_000 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const itens = (await c.query<ItemHonorarios>(
        `select uf, area, item, valor::float, percentual::float, tabela, to_char(vigente_em, 'YYYY-MM-DD') "vigenteEm"
           from app.tabela_honorarios`)).rows;
      return conferirPiso(itens, uf, area, proposto, hoje);
    });
  }

  private async guardar(ctx: ContextoRequisicao, tipo: string, titulo: string, processoId: string | null, parametros: unknown, resultado: unknown) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (processoId && !(await c.query('select 1 from app.processos where id = $1', [processoId])).rowCount) throw new NotFoundException('Processo não encontrado.');
      return (await c.query<{ id: string }>(
        'insert into app.calculos (processo_id, titulo, tipo, parametros, resultado) values ($1, $2, $3, $4, $5) returning id',
        [processoId, titulo, tipo, JSON.stringify(parametros), JSON.stringify(resultado)])).rows[0]!;
    });
  }
}
