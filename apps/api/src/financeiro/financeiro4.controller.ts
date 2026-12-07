import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar } from '../cifra.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';
import { contaAPagarDe } from './boleto.js';
import {
  assinarConferencia, calcularExito, casarComFolga, type Consequencia, escolherValorHora,
  type ItemTabela, oQueAplicar, type Senioridade, type TipoTrabalho,
} from './financeiro4.js';
import { calcularCarneLeao, type Faixa, resumoDoAno } from './irpf.js';
import { mesesDe, montarContaDoProcesso, montarPrevisao, montarRentabilidade } from './previsao.js';

const num = (v: unknown, nome: string, { min = 0, max = 99_999_999, obrigatorio = true } = {}): number => {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Informe ${nome}.`);
    return 0;
  }
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`${nome}: valor inválido.`);
  return n;
};

const SENIORIDADES = ['socio', 'coordenador', 'advogado', 'estagiario', 'administrativo'] as const;
const TIPOS_TRABALHO = ['contencioso', 'consultivo', 'audiencia', 'diligencia', 'reuniao'] as const;
const CONSEQUENCIAS = ['avisar', 'avisar_socio', 'suspender_novos', 'suspender_tudo', 'protestar', 'encerrar'] as const;

/** O financeiro inteiro depende da permissão; aqui o pedido já morre se ela não existir. */
async function exigirFinanceiro(c: pg.PoolClient) {
  if (!(await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode) {
    throw new NotFoundException('Esta tela é do financeiro: você não tem a permissão.');
  }
}

/** O hoje do escritório, no fuso dele. */
const hojeDo = async (c: pg.PoolClient) => (await c.query<{ d: string }>(
  'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;

/**
 * Financeiro avançado (backlog 403, 409, 411 a 415, 417 e 418): a conta a pagar lida por foto, a
 * previsão com o provável, as tabelas de hora, o êxito pelo proveito real, a conta do processo, a
 * rentabilidade, a inadimplência com corte combinado, o imposto do sócio e a conferência do mês.
 */
@Controller('financeiro')
@UseGuards(ContextoGuard)
export class Financeiro4Controller {
  constructor(private readonly banco: BancoService) {}

  // --- Conta a pagar lida por foto (403) --------------------------------------------------------

  /**
   * Lê o que a pessoa fotografou ou colou e devolve o que daria para preencher. Não grava nada: o
   * lançamento é o passo seguinte, com a pessoa conferindo o que foi lido.
   */
  @Post('ler-codigo')
  async lerCodigo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const entrada = texto(b.codigo, 'o código do boleto ou do Pix', { max: 500 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const r = contaAPagarDe(entrada, await hojeDo(c));
      if ('erro' in r) throw new BadRequestException(r.erro);
      return r;
    });
  }

  // --- Previsão de caixa com o provável (409) ---------------------------------------------------

  @Get('previsao')
  async previsao(@Contexto() ctx: ContextoRequisicao, @Query('meses') meses?: string) {
    const quantos = Math.min(24, Math.max(3, Number(meses) || 6));
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const hoje = await hojeDo(c);
      const inicio = hoje.slice(0, 7);

      const certas = (await c.query<{ mes: string; valor: string; natureza: 'receita' | 'despesa' }>(
        `select to_char(vencimento, 'YYYY-MM') mes, sum(valor)::text valor, natureza::text natureza
           from app.lancamentos
          where pago_em is null and cancelado_em is null and vencimento >= date_trunc('month', $1::date)
          group by 1, 3`, [hoje])).rows
        .map((r) => ({ mes: r.mes, valor: Number(r.valor), natureza: r.natureza }));

      // O êxito provável sai do que o escritório já classificou no processo: chance e valor. O
      // processo não tem data prevista de encerramento (e inventar uma seria pior), então o
      // esperado entra no último mês da janela: é o mais conservador para a previsão.
      const exitos = (await c.query<{ valor: string; chance: number }>(
        `select sum(coalesce(ch.valor, pr.valor_causa * coalesce(ch.percentual_exito, 20) / 100))::text valor,
                round(avg(pr.chance_exito))::int chance
           from app.processos pr
           left join app.contratos_honorarios ch on ch.processo_id = pr.id and ch.status = 'ativo'
          where pr.status = 'ativo' and pr.chance_exito is not null and pr.chance_exito > 0
            and coalesce(ch.valor, pr.valor_causa) is not null`)).rows
        .filter((r) => r.valor !== null && Number(r.valor) > 0)
        .map((r) => ({ mes: mesesDe(inicio, quantos).at(-1)!, valor: Number(r.valor), chance: r.chance }));

      const acordos = (await c.query<{ mes: string; valor: string }>(
        `select to_char(p.vencimento, 'YYYY-MM') mes, sum(p.valor)::text valor
           from app.acordo_parcelas p join app.acordos a on a.id = p.acordo_id
          where p.pago_em is null and a.estado in ('em_curso', 'em_execucao') and a.papel = 'credor'
          group by 1`)).rows
        .map((r) => ({ mes: r.mes, valor: Number(r.valor) }));

      // A inadimplência histórica: quanto do que venceu nos últimos 12 meses não foi pago em dia.
      const hist = (await c.query<{ venceu: string; atrasou: string; dias: string | null }>(
        `select coalesce(sum(valor), 0)::text venceu,
                coalesce(sum(valor) filter (where pago_em is null or pago_em > vencimento), 0)::text atrasou,
                round(avg(pago_em - vencimento) filter (where pago_em > vencimento), 1)::text dias
           from app.lancamentos
          where natureza = 'receita' and cancelado_em is null
            and vencimento between current_date - 365 and current_date`)).rows[0]!;
      const venceu = Number(hist.venceu);
      const inadimplencia = {
        taxa: venceu > 0 ? Math.min(1, Number(hist.atrasou) / venceu) : 0,
        diasMedios: hist.dias === null ? 0 : Number(hist.dias),
      };

      const saldo = (await c.query<{ v: string }>(
        `select coalesce(sum(case when natureza = 'receita' then coalesce(valor_pago, valor) else -coalesce(valor_pago, valor) end), 0)::text v
           from app.lancamentos where pago_em is not null and cancelado_em is null`)).rows[0]!;

      return montarPrevisao({
        inicio, meses: quantos, saldoInicial: Number(saldo.v),
        certas, exitos, acordos, inadimplencia,
      });
    });
  }

  // --- Tabelas de hora (411) --------------------------------------------------------------------

  @Get('tabelas-hora')
  async tabelasHora(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query(
        `select t.id, t.nome, t.pessoa_id, p.nome cliente, t.vigente_de, t.vigente_ate, t.ativa,
                coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'senioridade', i.senioridade,
                                                              'tipoTrabalho', i.tipo_trabalho, 'valorHora', i.valor_hora::float)
                                            order by i.senioridade nulls first, i.tipo_trabalho nulls first)
                            from app.tabela_hora_itens i where i.tabela_id = t.id), '[]'::jsonb) itens
           from app.tabelas_hora t left join app.pessoas p on p.id = t.pessoa_id
          order by t.pessoa_id nulls first, t.vigente_de desc limit 200`)).rows;
    });
  }

  @Post('tabelas-hora')
  async criarTabelaHora(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome da tabela', { max: 120 })!;
    const vigenteDe = lerData(b.vigenteDe, 'o início da vigência')!;
    const itens = (Array.isArray(b.itens) ? b.itens : []).map((x, i) => {
      const o = x as Record<string, unknown>;
      return {
        senioridade: umDe(o.senioridade, 'a senioridade', SENIORIDADES, { obrigatorio: false }),
        tipoTrabalho: umDe(o.tipoTrabalho, 'o tipo de trabalho', TIPOS_TRABALHO, { obrigatorio: false }),
        valorHora: num(o.valorHora, `o valor da hora da linha ${i + 1}`, { min: 0.01, max: 100_000 }),
      };
    });
    if (!itens.length) throw new BadRequestException('A tabela precisa de pelo menos uma linha.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const t = (await c.query<{ id: string }>(
        'insert into app.tabelas_hora (nome, pessoa_id, vigente_de, vigente_ate) values ($1, $2, $3, $4) returning id',
        [nome, uuid(b.pessoaId, 'o cliente', { obrigatorio: false }), vigenteDe,
          lerData(b.vigenteAte, 'o fim da vigência', { obrigatorio: false })])).rows[0]!;
      for (const i of itens) {
        await c.query(
          'insert into app.tabela_hora_itens (tabela_id, senioridade, tipo_trabalho, valor_hora) values ($1, $2, $3, $4)',
          [t.id, i.senioridade, i.tipoTrabalho, i.valorHora]);
      }
      return { id: t.id, linhas: itens.length };
    });
  }

  @Delete('tabelas-hora/:id')
  async apagarTabelaHora(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query('delete from app.tabelas_hora where id = $1', [id])).rowCount;
    });
    if (!n) throw new NotFoundException('Tabela não encontrada.');
    return { ok: true };
  }

  /** Qual valor da hora vale para esta pessoa, neste cliente, neste tipo de trabalho. */
  @Get('valor-hora')
  async valorHora(
    @Contexto() ctx: ContextoRequisicao,
    @Query('usuarioId') usuarioId: string,
    @Query('pessoaId') pessoaId?: string,
    @Query('tipoTrabalho') tipoTrabalho?: string,
  ) {
    const uid = uuid(usuarioId, 'a pessoa')!;
    const pid = uuid(pessoaId, 'o cliente', { obrigatorio: false });
    const tipo = umDe(tipoTrabalho, 'o tipo de trabalho', TIPOS_TRABALHO, { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const hoje = await hojeDo(c);
      const papel = (await c.query<{ p: string }>('select papel::text p from app.usuarios where id = $1', [uid])).rows[0]?.p;
      if (!papel) throw new NotFoundException('Pessoa não encontrada.');
      const senioridade: Senioridade = papel === 'socio_admin' ? 'socio'
        : (SENIORIDADES as readonly string[]).includes(papel) ? (papel as Senioridade) : 'advogado';

      // A tabela do cliente vence a do escritório; entre duas do mesmo escopo, a mais recente.
      const tabelas = (await c.query<{ id: string; pessoa_id: string | null; nome: string }>(
        `select id, pessoa_id, nome from app.tabelas_hora
          where ativa and vigente_de <= $1::date and (vigente_ate is null or vigente_ate >= $1::date)
            and (pessoa_id is null or pessoa_id = $2)
          order by (pessoa_id is not null) desc, vigente_de desc limit 1`, [hoje, pid])).rows;
      if (!tabelas.length) {
        // Sem tabela de contrato, vale o valor por pessoa do item 175.
        const v = (await c.query<{ valor: string }>('select valor::text from app.valores_hora where usuario_id = $1', [uid])).rows[0];
        return {
          valorHora: v ? Number(v.valor) : null,
          de: v ? 'valor da hora da pessoa' : null,
          motivo: v
            ? 'Nenhuma tabela de contrato serve para hoje: vale o valor da hora cadastrado para a pessoa.'
            : 'Não há tabela de contrato nem valor da hora cadastrado para esta pessoa.',
        };
      }
      const tabela = tabelas[0]!;
      const itens = (await c.query<ItemTabela>(
        `select senioridade, tipo_trabalho "tipoTrabalho", valor_hora::float "valorHora"
           from app.tabela_hora_itens where tabela_id = $1`, [tabela.id])).rows;
      const escolha = escolherValorHora(itens, senioridade, tipo ?? null);
      return { valorHora: escolha.valorHora, de: tabela.nome, motivo: escolha.motivo };
    });
  }

  // --- Êxito pelo proveito real (412) -----------------------------------------------------------

  @Patch('contratos/:id/proveito')
  async proveito(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const base = umDe(b.base, 'a base do êxito', ['valor_causa', 'proveito_real', 'valor_fixo_exito'] as const)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const r = await c.query(
        `update app.contratos_honorarios set base_exito = $2, proveito_valor = $3, proveito_descricao = $4,
                proveito_apurado_em = case when $3::numeric is null then null else coalesce(proveito_apurado_em, current_date) end
          where id = $1 returning id`,
        [id, base,
          b.proveitoValor === undefined || b.proveitoValor === '' ? null : num(b.proveitoValor, 'o proveito', { max: 1_000_000_000 }),
          texto(b.proveitoDescricao, 'a descrição do proveito', { max: 1000, obrigatorio: false })]);
      if (!r.rowCount) throw new NotFoundException('Contrato não encontrado.');
      return this.exitoDoContrato(c, id);
    });
  }

  @Get('contratos/:id/exito')
  async exito(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return this.exitoDoContrato(c, id);
    });
  }

  private async exitoDoContrato(c: pg.PoolClient, id: string) {
    const r = (await c.query<{
      base_exito: 'valor_causa' | 'proveito_real' | 'valor_fixo_exito';
      percentual_exito: string | null; valor: string | null; proveito_valor: string | null;
      valor_causa: string | null; descricao: string;
    }>(
      `select ch.base_exito, ch.percentual_exito::text, ch.valor::text, ch.proveito_valor::text,
              pr.valor_causa::text, ch.descricao
         from app.contratos_honorarios ch left join app.processos pr on pr.id = ch.processo_id
        where ch.id = $1`, [id])).rows[0];
    if (!r) throw new NotFoundException('Contrato não encontrado.');
    const conta = calcularExito({
        base: r.base_exito,
        percentual: r.percentual_exito === null ? null : Number(r.percentual_exito),
        valorCausa: r.valor_causa === null ? null : Number(r.valor_causa),
        proveitoValor: r.proveito_valor === null ? null : Number(r.proveito_valor),
      valorFixo: r.valor === null ? null : Number(r.valor),
    });
    return { contrato: r.descricao, baseDoContrato: r.base_exito, ...conta };
  }

  // --- A conta de cada processo (413) -----------------------------------------------------------

  @Get('processos/:id/conta')
  async contaDoProcesso(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const movimentos = (await c.query<{ data: string; descricao: string; natureza: 'receita' | 'despesa'; valor: string; reembolsavel: boolean; pago: boolean }>(
        `select to_char(coalesce(pago_em, vencimento), 'YYYY-MM-DD') data, descricao, natureza::text natureza,
                coalesce(valor_pago, valor)::text valor,
                categoria in ('custas', 'diligencia', 'reembolsavel') reembolsavel,
                pago_em is not null pago
           from app.lancamentos where processo_id = $1 and cancelado_em is null
          order by coalesce(pago_em, vencimento)`, [id])).rows
        .map((m) => ({ ...m, valor: Number(m.valor) }));

      // O custo das horas: minutos apontados × valor da hora de quem apontou.
      const horas = (await c.query<{ custo: string; minutos: string }>(
        `select coalesce(sum(ap.minutos / 60.0 * coalesce(vh.valor, 0)), 0)::text custo,
                coalesce(sum(ap.minutos), 0)::text minutos
           from app.apontamentos ap left join app.valores_hora vh on vh.usuario_id = ap.usuario_id
          where ap.processo_id = $1 and ap.minutos is not null`, [id])).rows[0]!;

      const processo = (await c.query<{ numero: string; resultado: string | null; status: string }>(
        'select app.cnj_formatar(numero_cnj) numero, resultado, status::text status from app.processos where id = $1', [id])).rows[0];
      if (!processo) throw new NotFoundException('Processo não encontrado.');
      return {
        processo,
        minutosApontados: Number(horas.minutos),
        ...montarContaDoProcesso(movimentos, Number(horas.custo)),
      };
    });
  }

  // --- Rentabilidade (414) ----------------------------------------------------------------------

  @Get('rentabilidade')
  async rentabilidade(@Contexto() ctx: ContextoRequisicao, @Query('por') por?: string, @Query('meses') meses?: string) {
    const eixo = umDe(por, 'o eixo', ['cliente', 'area', 'socio'] as const, { obrigatorio: false }) ?? 'cliente';
    const janela = Math.min(36, Math.max(1, Number(meses) || 12));
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      // O custo por ponto vem do mesmo lugar do item 343: despesa paga do período ÷ pontos entregues.
      const custo = (await c.query<{ despesa: string; pontos: string }>(
        `select coalesce((select sum(coalesce(valor_pago, valor)) from app.lancamentos
                           where natureza = 'despesa' and pago_em >= current_date - make_interval(months => $1::int)
                             and cancelado_em is null), 0)::text despesa,
                coalesce((select sum(t.pontos) from app.tarefas t
                           where t.pontos is not null and t.concluida_em >= current_date - make_interval(months => $1::int)), 0)::text pontos`,
        [janela])).rows[0]!;
      const pontos = Number(custo.pontos);
      const custoPorPontoCentavos = pontos > 0 ? Math.round((Number(custo.despesa) / pontos) * 100) : null;

      const sql = eixo === 'cliente'
        ? `select p.id::text chave, p.nome,
                  coalesce(sum(l.valor_pago) filter (where l.natureza = 'receita'), 0)::text recebido,
                  coalesce(sum(l.valor_pago) filter (where l.natureza = 'despesa'), 0)::text despesa_direta,
                  coalesce((select sum(t.pontos) from app.tarefas t join app.processo_partes pp2 on pp2.processo_id = t.processo_id
                             where pp2.pessoa_id = p.id and pp2.eh_cliente and t.pontos is not null
                               and t.concluida_em >= current_date - make_interval(months => $1::int)), 0)::text pontos,
                  count(distinct l.processo_id)::int processos
             from app.pessoas p
             left join app.lancamentos l on l.pessoa_id = p.id and l.pago_em >= current_date - make_interval(months => $1::int)
                                        and l.cancelado_em is null
            where p.eh_cliente group by p.id, p.nome having coalesce(sum(l.valor_pago), 0) > 0`
        : eixo === 'area'
          ? `select coalesce(pr.area::text, 'sem área') chave, coalesce(pr.area::text, 'sem área') nome,
                    coalesce(sum(l.valor_pago) filter (where l.natureza = 'receita'), 0)::text recebido,
                    coalesce(sum(l.valor_pago) filter (where l.natureza = 'despesa'), 0)::text despesa_direta,
                    coalesce((select sum(t.pontos) from app.tarefas t join app.processos p2 on p2.id = t.processo_id
                               where p2.area is not distinct from pr.area and t.pontos is not null
                                 and t.concluida_em >= current_date - make_interval(months => $1::int)), 0)::text pontos,
                    count(distinct pr.id)::int processos
               from app.processos pr
               join app.lancamentos l on l.processo_id = pr.id and l.pago_em >= current_date - make_interval(months => $1::int)
                                     and l.cancelado_em is null
              group by pr.area`
          : `select u.id::text chave, u.nome,
                    coalesce(sum(l.valor_pago) filter (where l.natureza = 'receita'), 0)::text recebido,
                    coalesce(sum(l.valor_pago) filter (where l.natureza = 'despesa'), 0)::text despesa_direta,
                    coalesce((select sum(t.pontos) from app.tarefas t where t.responsavel_id = u.id and t.pontos is not null
                               and t.concluida_em >= current_date - make_interval(months => $1::int)), 0)::text pontos,
                    count(distinct pr.id)::int processos
               from app.usuarios u
               join app.processos pr on pr.responsavel_id = u.id
               join app.lancamentos l on l.processo_id = pr.id and l.pago_em >= current_date - make_interval(months => $1::int)
                                     and l.cancelado_em is null
              where u.ativo group by u.id, u.nome`;

      const linhas = (await c.query<{ chave: string; nome: string; recebido: string; despesa_direta: string; pontos: string; processos: number }>(sql, [janela])).rows
        .map((l) => ({
          chave: l.chave, nome: l.nome, recebido: Number(l.recebido),
          despesaDireta: Number(l.despesa_direta), pontos: Number(l.pontos), processos: l.processos,
        }));
      return {
        por: eixo, meses: janela,
        custoPorPontoCentavos,
        linhas: montarRentabilidade(linhas, custoPorPontoCentavos),
        aviso: custoPorPontoCentavos === null
          ? 'Nenhum ponto entregue no período: o custo de produção ficou fora da conta, então a margem está otimista.'
          : 'O custo por ponto é rateio do mês inteiro do escritório, e não medição por caso.',
      };
    });
  }

  // --- Inadimplência com corte combinado (415) --------------------------------------------------

  @Get('inadimplencia')
  async inadimplencia(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const politicas = (await c.query<{ id: string; dias_atraso: number; o_que_acontece: Consequencia; texto: string | null; pessoa_id: string | null; cliente: string | null }>(
        `select p.id, p.dias_atraso, p.o_que_acontece, p.texto, p.pessoa_id, pe.nome cliente
           from app.politicas_inadimplencia p left join app.pessoas pe on pe.id = p.pessoa_id
          where p.ativa order by p.pessoa_id nulls first, p.dias_atraso`)).rows;
      const devedores = (await c.query<{ pessoa_id: string; nome: string; dias: number; valor: string; suspenso: string | null }>(
        `select pe.id pessoa_id, pe.nome, max(current_date - l.vencimento)::int dias,
                sum(l.valor)::text valor, pe.atendimento_suspenso_em::text suspenso
           from app.lancamentos l join app.pessoas pe on pe.id = l.pessoa_id
          where l.natureza = 'receita' and l.pago_em is null and l.cancelado_em is null
            and l.vencimento < current_date
          group by pe.id, pe.nome, pe.atendimento_suspenso_em
          order by 3 desc limit 200`)).rows;
      const aplicadas = new Set((await c.query<{ pessoa_id: string; politica_id: string }>(
        'select pessoa_id, politica_id from app.inadimplencia_aplicada where desfeita_em is null')).rows
        .map((a) => `${a.pessoa_id}:${a.politica_id}`));

      const paraAplicar = oQueAplicar(
        devedores.map((d) => ({ pessoaId: d.pessoa_id, nome: d.nome, diasAtraso: d.dias, valorEmAtraso: Number(d.valor) })),
        politicas.map((p) => ({ id: p.id, diasAtraso: p.dias_atraso, oQue: p.o_que_acontece, texto: p.texto })),
        aplicadas);
      return {
        politicas,
        devedores: devedores.map((d) => ({ ...d, valor: Number(d.valor) })),
        paraAplicar,
        aviso: politicas.length === 0
          ? 'Nenhuma política de inadimplência cadastrada. Sem o que foi combinado por escrito, o sistema não corta nada por conta própria.'
          : null,
      };
    });
  }

  @Post('inadimplencia/aplicar')
  async aplicarInadimplencia(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    const politicaId = uuid(b.politicaId, 'a política')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      const p = (await c.query<{ o_que_acontece: Consequencia; dias_atraso: number; texto: string | null }>(
        'select o_que_acontece, dias_atraso, texto from app.politicas_inadimplencia where id = $1 and ativa', [politicaId])).rows[0];
      if (!p) throw new NotFoundException('Política não encontrada.');
      const atraso = (await c.query<{ dias: number; valor: string }>(
        `select max(current_date - vencimento)::int dias, coalesce(sum(valor), 0)::text valor from app.lancamentos
          where pessoa_id = $1 and natureza = 'receita' and pago_em is null and cancelado_em is null and vencimento < current_date`,
        [pessoaId])).rows[0]!;
      if (!atraso.dias || atraso.dias < p.dias_atraso) {
        throw new BadRequestException(`O atraso deste cliente é de ${atraso.dias ?? 0} dia(s), e a política vale a partir de ${p.dias_atraso}.`);
      }
      await c.query(
        `insert into app.inadimplencia_aplicada (pessoa_id, politica_id, dias_atraso, valor_em_atraso)
         values ($1, $2, $3, $4)
         on conflict (escritorio_id, pessoa_id, politica_id) do update set desfeita_em = null, aplicada_em = now()`,
        [pessoaId, politicaId, atraso.dias, atraso.valor]);
      // A suspensão é marca na pessoa: aparece em todo lugar, e não só num relatório.
      if (p.o_que_acontece === 'suspender_tudo' || p.o_que_acontece === 'suspender_novos') {
        await c.query(
          `update app.pessoas set atendimento_suspenso_em = now(), atendimento_suspenso_motivo = $2 where id = $1`,
          [pessoaId, `Inadimplência de ${atraso.dias} dia(s): ${p.texto ?? 'conforme o combinado no contrato'}`.slice(0, 300)]);
      }
      return { ok: true, oQue: p.o_que_acontece, diasAtraso: atraso.dias };
    });
  }

  @Post('inadimplencia/desfazer')
  async desfazerInadimplencia(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      const n = (await c.query(
        'update app.inadimplencia_aplicada set desfeita_em = now(), desfeita_por = app.usuario_atual() where pessoa_id = $1 and desfeita_em is null',
        [pessoaId])).rowCount;
      await c.query('update app.pessoas set atendimento_suspenso_em = null, atendimento_suspenso_motivo = null where id = $1', [pessoaId]);
      return { desfeitas: n, recado: 'Atendimento liberado e as medidas desfeitas.' };
    });
  }

  // --- Imposto do sócio: livro-caixa e carnê-leão (417) -----------------------------------------

  @Get('livro-caixa')
  async livroCaixa(@Contexto() ctx: ContextoRequisicao, @Query('mes') mes?: string, @Query('ano') ano?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = await hojeDo(c);
      const quando = mes && /^\d{4}-\d{2}$/.test(mes) ? mes : hoje.slice(0, 7);
      const oAno = Number(ano) || Number(quando.slice(0, 4));
      // A RLS garante que só os lançamentos de quem pede voltam: o livro é do sócio.
      const lancamentos = (await c.query<{ data: string; tipo: 'receita_pf' | 'receita_pj' | 'despesa'; valor: string; categoria: string | null }>(
        `select to_char(data, 'YYYY-MM-DD') data, tipo, valor::text, categoria
           from app.livro_caixa_socio where extract(year from data) = $1 order by data`, [oAno])).rows
        .map((l) => ({ data: l.data, tipo: l.tipo, valor: Number(l.valor), categoria: l.categoria }));

      const faixasDe = (quandoMes: string): Faixa[] | null => {
        const vigentes = todas.filter((f) => f.vigente_de <= `${quandoMes}-01`);
        if (!vigentes.length) return null;
        const maisRecente = vigentes.map((f) => f.vigente_de).sort().at(-1)!;
        return vigentes.filter((f) => f.vigente_de === maisRecente)
          .map((f) => ({ ate: f.ate === null ? null : Number(f.ate), aliquota: Number(f.aliquota), deduzir: Number(f.deduzir) }));
      };
      const todas = (await c.query<{ vigente_de: string; ate: string | null; aliquota: string; deduzir: string }>(
        `select to_char(vigente_de, 'YYYY-MM-DD') vigente_de, ate::text, aliquota::text, deduzir::text
           from app.irpf_faixas order by vigente_de, faixa`)).rows;

      // O saldo do livro que vem dos meses anteriores do mesmo ano.
      let saldo = 0;
      for (let m = 1; m < Number(quando.slice(5, 7)); m++) {
        const anterior = `${oAno}-${String(m).padStart(2, '0')}`;
        saldo = calcularCarneLeao({
          mes: anterior, lancamentos, faixas: faixasDe(anterior), deducaoPorDependente: null,
          dependentes: 0, previdencia: 0, saldoLivroAnterior: saldo,
        }).saldoLivroParaOMesSeguinte;
      }

      return {
        mes: quando,
        lancamentos: lancamentos.filter((l) => l.data.slice(0, 7) === quando),
        carneLeao: calcularCarneLeao({
          mes: quando, lancamentos, faixas: faixasDe(quando),
          deducaoPorDependente: null, dependentes: 0, previdencia: 0, saldoLivroAnterior: saldo,
        }),
        ano: resumoDoAno(oAno, lancamentos, faixasDe, null, 0),
      };
    });
  }

  @Post('livro-caixa')
  async lancarLivroCaixa(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', ['receita_pf', 'receita_pj', 'despesa'] as const)!;
    const quando = lerData(b.data, 'a data')!;
    const valor = num(b.valor, 'o valor', { min: 0.01, max: 100_000_000 });
    const descricao = texto(b.descricao, 'a descrição', { max: 300 })!;
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `insert into app.livro_caixa_socio (usuario_id, data, tipo, valor, descricao, categoria, pagador)
       values (app.usuario_atual(), $1, $2, $3, $4, $5, $6) returning id`,
      [quando, tipo, valor, descricao,
        umDe(b.categoria, 'a categoria', ['aluguel', 'agua_luz_telefone', 'material', 'oab_anuidade', 'curso', 'salario_empregado', 'outra'] as const, { obrigatorio: false }),
        texto(b.pagador, 'quem pagou', { max: 200, obrigatorio: false })])).rows[0]);
  }

  @Delete('livro-caixa/:id')
  async apagarLivroCaixa(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'delete from app.livro_caixa_socio where id = $1', [id])).rowCount);
    if (!n) throw new NotFoundException('Lançamento não encontrado (o livro-caixa é só seu).');
    return { ok: true };
  }

  // --- Conferência mensal assinada (418) --------------------------------------------------------

  @Get('conferencia/:mes')
  async conferencia(@Contexto() ctx: ContextoRequisicao, @Param('mes') mes: string) {
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new BadRequestException('Informe o mês (AAAA-MM).');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return { mes, ...(await this.numerosDoMes(c, mes)), ja: await this.conferenciaGuardada(c, mes) };
    });
  }

  /** Assina a conferência do mês. O que é assinado é o retrato dos números naquele instante. */
  @Post('conferencia/:mes')
  async assinarConferenciaDoMes(@Contexto() ctx: ContextoRequisicao, @Param('mes') mes: string, @Body() b: Record<string, unknown>) {
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new BadRequestException('Informe o mês (AAAA-MM).');
    const itens = (Array.isArray(b.itens) ? b.itens : []).map((x, i) => {
      const o = x as Record<string, unknown>;
      return {
        o_que: texto(o.oQue, `o item ${i + 1}`, { max: 200 })!,
        confere: o.confere === true || o.confere === 'true',
        observacao: texto(o.observacao, 'a observação', { max: 500, obrigatorio: false }),
      };
    });
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('A conferência do mês é assinada pelo sócio administrador.');
      const naoConferidos = itens.filter((i) => !i.confere);
      if (naoConferidos.length && !texto(b.observacao, 'a observação', { max: 4000, obrigatorio: false })) {
        throw new BadRequestException(`${naoConferidos.length} item(ns) estão marcados como não conferidos: escreva a observação dizendo o que será feito.`);
      }
      const { numeros } = await this.numerosDoMes(c, mes);
      const usuario = (await c.query<{ id: string }>('select app.usuario_atual() id')).rows[0]!.id;
      const assinatura = assinarConferencia(`${mes}-01`, numeros, itens, usuario);
      await c.query(
        `insert into app.conferencias_mensais (mes, numeros, itens, observacao, assinatura)
         values ($1, $2, $3, $4, $5)
         on conflict (escritorio_id, mes) do update set numeros = excluded.numeros, itens = excluded.itens,
           observacao = excluded.observacao, assinatura = excluded.assinatura,
           conferido_por = app.usuario_atual(), conferido_em = now()`,
        [`${mes}-01`, JSON.stringify(numeros), JSON.stringify(itens),
          texto(b.observacao, 'a observação', { max: 4000, obrigatorio: false }), assinatura]);
      return { mes, assinatura, itens: itens.length };
    });
  }

  private async numerosDoMes(c: pg.PoolClient, mes: string) {
    const r = (await c.query<{ receita: string; despesa: string; aReceber: string; aPagar: string; lancamentos: number }>(
      `select coalesce(sum(valor_pago) filter (where natureza = 'receita' and pago_em is not null), 0)::text receita,
              coalesce(sum(valor_pago) filter (where natureza = 'despesa' and pago_em is not null), 0)::text despesa,
              coalesce(sum(valor) filter (where natureza = 'receita' and pago_em is null), 0)::text "aReceber",
              coalesce(sum(valor) filter (where natureza = 'despesa' and pago_em is null), 0)::text "aPagar",
              count(*)::int lancamentos
         from app.lancamentos
        where cancelado_em is null
          and date_trunc('month', coalesce(pago_em::date, vencimento)) = $1::date`, [`${mes}-01`])).rows[0]!;
    const numeros = {
      receita: Number(r.receita), despesa: Number(r.despesa),
      aReceber: Number(r.aReceber), aPagar: Number(r.aPagar),
      saldo: Math.round((Number(r.receita) - Number(r.despesa)) * 100) / 100,
      lancamentos: r.lancamentos,
    };
    return { numeros };
  }

  private async conferenciaGuardada(c: pg.PoolClient, mes: string) {
    const r = (await c.query<{ assinatura: string; conferido_em: string; conferido_por: string; numeros: Record<string, unknown>; itens: unknown; observacao: string | null }>(
      `select cm.assinatura, cm.conferido_em, u.nome conferido_por, cm.numeros, cm.itens, cm.observacao
         from app.conferencias_mensais cm join app.usuarios u on u.id = cm.conferido_por
        where cm.mes = $1::date`, [`${mes}-01`])).rows[0];
    if (!r) return null;
    // Comparar o texto dos dois objetos não serve: o jsonb do banco devolve as chaves em outra
    // ordem. A conferência é pela própria assinatura, que ordena as chaves antes de somar.
    const agora = (await this.numerosDoMes(c, mes)).numeros;
    const usuario = (await c.query<{ id: string }>(
      'select id from app.usuarios where nome = $1 limit 1', [r.conferido_por])).rows[0]?.id ?? '';
    const mudou = assinarConferencia(`${mes}-01`, agora, r.itens, usuario) !== r.assinatura;
    return {
      ...r,
      aindaFecha: !mudou,
      aviso: mudou
        ? 'Os números do mês mudaram depois da conferência: alguém mexeu em lançamento já conferido. A assinatura cobre o retrato antigo, que está guardado aqui.'
        : null,
    };
  }
  // --- Régua de cobrança: a mensagem do escritório (404) ----------------------------------------

  @Get('regua/textos')
  async textosRegua(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return {
        textos: (await c.query(
          'select id, dia, canal, assunto, texto, ativo from app.textos_regua order by dia, canal')).rows,
        campos: ['{cliente}', '{valor}', '{vencimento}', '{descricao}', '{escritorio}', '{link}'],
        aviso: 'Sem texto cadastrado para um passo, vale o texto padrão do SciAdv. O que você escrever aqui substitui o dele.',
      };
    });
  }

  @Post('regua/textos')
  async salvarTextoRegua(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dia = Number(b.dia);
    if (!Number.isInteger(dia) || dia < -90 || dia > 365) throw new BadRequestException('O dia do passo vai de -90 (antes) a 365 (depois).');
    const canal = umDe(b.canal, 'o canal', ['email', 'whatsapp'] as const)!;
    const texto_ = texto(b.texto, 'o texto', { max: 4000 })!;
    if (texto_.length < 10) throw new BadRequestException('O texto precisa de pelo menos 10 caracteres.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      await c.query(
        `insert into app.textos_regua (dia, canal, assunto, texto, ativo) values ($1, $2, $3, $4, true)
         on conflict (escritorio_id, dia, canal) do update set assunto = excluded.assunto,
           texto = excluded.texto, ativo = true, atualizado_em = now()`,
        [dia, canal, texto(b.assunto, 'o assunto', { max: 200, obrigatorio: false }), texto_]);
      return { ok: true };
    });
  }

  @Delete('regua/textos/:id')
  async apagarTextoRegua(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query('delete from app.textos_regua where id = $1', [id])).rowCount;
    });
    if (!n) throw new NotFoundException('Texto não encontrado.');
    return { ok: true, recado: 'Texto apagado: aquele passo volta a usar o texto padrão.' };
  }

  // --- Repasse com comprovante (405) ------------------------------------------------------------

  @Patch('repasses/:id/comprovante')
  async comprovanteRepasse(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const documentoId = uuid(b.documentoId, 'o comprovante')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const r = await c.query(
        'update app.repasses set comprovante_id = $2, observacao = coalesce($3, observacao) where id = $1 and pago_em is not null returning id',
        [id, documentoId, texto(b.observacao, 'a observação', { max: 1000, obrigatorio: false })]);
      if (!r.rowCount) throw new NotFoundException('Repasse não encontrado, ou ainda não foi pago.');
      return { ok: true, recado: 'Comprovante guardado no repasse.' };
    });
  }

  /** Os repasses pendentes de comprovante: é o que fecha o acerto com o correspondente. */
  @Get('repasses/sem-comprovante')
  async repassesSemComprovante(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query(
        `select r.id, r.valor::float valor, r.pago_em, coalesce(u.nome, pe.nome) para, l.descricao
           from app.repasses r
           join app.lancamentos l on l.id = r.lancamento_id
           left join app.usuarios u on u.id = r.usuario_id
           left join app.pessoas pe on pe.id = r.pessoa_id
          where r.pago_em is not null and r.comprovante_id is null and r.cancelado_em is null
          order by r.pago_em desc limit 100`)).rows;
    });
  }
  // --- Nota fiscal no município do escritório (408) ---------------------------------------------

  @Get('nfse/config')
  async configNfse(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const cfg = (await c.query(
        `select municipio_ibge, inscricao_municipal, codigo_servico, aliquota_iss::float aliquota_iss,
                regime, endereco, certificado_id
           from app.config_nfse where escritorio_id = app.tenant_atual()`)).rows[0] ?? null;
      const faltando: string[] = [];
      if (!cfg?.municipio_ibge) faltando.push('o código IBGE do município');
      if (!cfg?.inscricao_municipal) faltando.push('a inscrição municipal do escritório');
      if (!cfg?.codigo_servico) faltando.push('o código do serviço na lista do município');
      if (cfg?.aliquota_iss === null || cfg?.aliquota_iss === undefined) faltando.push('a alíquota do ISS');
      if (!cfg?.endereco) faltando.push('o endereço do serviço da prefeitura');
      if (!cfg?.certificado_id) faltando.push('o certificado A1 que assina a nota (no cofre)');
      return {
        config: cfg,
        faltando,
        aviso: 'A nota pelo provedor de cobrança (item 254) continua funcionando e é o caminho mais simples. '
          + 'A emissão direta na prefeitura precisa destes dados e de um adaptador para o padrão daquele município: '
          + 'não existe um só no Brasil, e o SciAdv não tem como adivinhar o da sua cidade. Com os dados aqui, '
          + 'o caminho fica montado; a conversa com a prefeitura é o passo que falta.',
      };
    });
  }

  @Post('nfse/config')
  async salvarConfigNfse(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ibge = texto(b.municipioIbge, 'o código IBGE', { max: 7, obrigatorio: false });
    if (ibge && !/^[0-9]{7}$/.test(ibge)) throw new BadRequestException('O código IBGE do município tem 7 dígitos.');
    const endereco = texto(b.endereco, 'o endereço do serviço', { max: 300, obrigatorio: false });
    if (endereco && !/^https?:\/\//.test(endereco)) throw new BadRequestException('O endereço do serviço começa com http:// ou https://.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('A configuração da nota fiscal é do sócio administrador.');
      await c.query(
        `insert into app.config_nfse (escritorio_id, municipio_ibge, inscricao_municipal, codigo_servico,
                                      aliquota_iss, regime, endereco, certificado_id)
         values (app.tenant_atual(), $1, $2, $3, $4, $5, $6, $7)
         on conflict (escritorio_id) do update set municipio_ibge = excluded.municipio_ibge,
           inscricao_municipal = excluded.inscricao_municipal, codigo_servico = excluded.codigo_servico,
           aliquota_iss = excluded.aliquota_iss, regime = excluded.regime, endereco = excluded.endereco,
           certificado_id = excluded.certificado_id, atualizado_em = now()`,
        [ibge, texto(b.inscricaoMunicipal, 'a inscrição municipal', { max: 40, obrigatorio: false }),
          texto(b.codigoServico, 'o código do serviço', { max: 20, obrigatorio: false }),
          b.aliquotaIss === undefined || b.aliquotaIss === '' ? null : num(b.aliquotaIss, 'a alíquota do ISS', { max: 100 }),
          umDe(b.regime, 'o regime', ['simples', 'presumido', 'real', 'mei'] as const, { obrigatorio: false }),
          endereco, uuid(b.certificadoId, 'o certificado', { obrigatorio: false })]);
      return { ok: true };
    });
  }
}
