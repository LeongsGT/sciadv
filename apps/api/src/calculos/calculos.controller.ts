import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, uuid } from '../validacao.js';
import { calcular, type Correcao, type Juros, mesesEntre, type ParametrosCalculo, type SerieIndice, seriesNecessarias, type TabelaIndices } from './calculo.js';

// Índices do Banco Central (SGS): variação mensal em %. Ficam guardados em ref.indices; o que falta é
// buscado na hora (o mês corrente só sai no mês seguinte).
const CODIGO_SGS: Record<SerieIndice, number> = { ipca: 433, inpc: 188, ipca_e: 10764, igpm: 189, selic: 4390 };
const BCB = () => process.env.SCIADV_BCB_URL ?? 'https://api.bcb.gov.br';

@Injectable()
export class IndicesService {
  private readonly log = new Logger('Indices');

  constructor(private readonly banco: BancoService) {}

  /** Garante os meses pedidos no banco (busca no Banco Central o que falta) e devolve a tabela. */
  async tabela(series: SerieIndice[], de: string, ate: string): Promise<TabelaIndices> {
    const meses = mesesEntre(de, ate);
    const t: TabelaIndices = {};
    if (!meses.length) return t;
    for (const s of series) {
      const ler = async () => (await this.banco.comoSistema(async (c) => (await c.query<{ mes: string; valor: string }>(
        `select to_char(mes, 'YYYY-MM') mes, valor::text valor from ref.indices where serie = $1 and mes >= $2::date and mes <= $3::date`,
        [s, `${meses[0]}-01`, `${meses.at(-1)}-01`])).rows));
      let linhas = await ler();
      if (linhas.length < meses.length) {
        try {
          await this.buscar(s, meses[0]!, meses.at(-1)!);
          linhas = await ler();
        } catch (erro) {
          this.log.warn(`Índice ${s}: ${(erro as Error).message}`);
        }
      }
      t[s] = Object.fromEntries(linhas.map((l) => [l.mes, Number(l.valor)]));
    }
    return t;
  }

  private async buscar(serie: SerieIndice, de: string, ate: string) {
    const d = (m: string) => `01/${m.slice(5, 7)}/${m.slice(0, 4)}`;
    const url = `${BCB()}/dados/serie/bcdata.sgs.${CODIGO_SGS[serie]}/dados?formato=json&dataInicial=${d(de)}&dataFinal=${d(ate)}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (r.status === 404) return; // série sem dados no período
    if (!r.ok) throw new Error(`Banco Central respondeu ${r.status}`);
    const dados = (await r.json()) as { data: string; valor: string }[];
    if (!Array.isArray(dados)) return;
    await this.banco.comoSistema(async (c) => {
      for (const x of dados) {
        const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(x.data);
        const v = Number(String(x.valor).replace(',', '.'));
        if (!m || !Number.isFinite(v)) continue;
        await c.query(
          `insert into ref.indices (serie, mes, valor) values ($1, $2, $3)
           on conflict (serie, mes) do update set valor = excluded.valor, atualizado_em = now()`,
          [serie, `${m[3]}-${m[2]}-01`, v]);
      }
    });
  }
}

const CORRECOES = ['ipca', 'inpc', 'ipca_e', 'igpm', 'selic', 'nenhuma'] as const;
const JUROS = ['nenhum', 'simples', 'selic_menos_ipca'] as const;

function lerParametros(b: Record<string, unknown>): ParametrosCalculo {
  const data = (v: unknown, nome: string) => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException(`Informe ${nome} (AAAA-MM-DD).`);
    return v;
  };
  const parcelas = (Array.isArray(b.parcelas) ? b.parcelas : []).map((p, i) => {
    const x = p as Record<string, unknown>;
    const valor = Number(String(x.valor ?? '').replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(valor) || valor <= 0) throw new BadRequestException(`Valor inválido na parcela ${i + 1}.`);
    return { descricao: typeof x.descricao === 'string' && x.descricao.trim() ? x.descricao.trim().slice(0, 120) : `Parcela ${i + 1}`, valor, data: data(x.data, `a data da parcela ${i + 1}`) };
  });
  if (!parcelas.length || parcelas.length > 200) throw new BadRequestException('Informe de 1 a 200 parcelas.');
  const dataCalculo = data(b.dataCalculo, 'a data do cálculo');
  if (parcelas.some((p) => p.data > dataCalculo)) throw new BadRequestException('Há parcela com data depois da data do cálculo.');
  const correcao = CORRECOES.includes(b.correcao as Correcao) ? (b.correcao as Correcao) : 'ipca';
  const juros = JUROS.includes(b.juros as Juros) ? (b.juros as Juros) : 'nenhum';
  const num = (v: unknown, max: number) => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > max) throw new BadRequestException('Percentual inválido.');
    return n;
  };
  const sim = (v: unknown) => v === true || v === 'true' || v === 'on';
  return {
    parcelas, dataCalculo, correcao, juros,
    taxaJurosMensal: num(b.taxaJurosMensal, 10) ?? 1,
    jurosDesde: typeof b.jurosDesde === 'string' && b.jurosDesde ? data(b.jurosDesde, 'o início dos juros') : null,
    multa523: sim(b.multa523), honorariosCumprimento: sim(b.honorariosCumprimento),
    honorariosPercentual: num(b.honorariosPercentual, 30),
  };
}

/** Cálculos judiciais (backlog 157): simular, guardar no processo, listar e apagar. */
@Controller('calculos')
@UseGuards(ContextoGuard)
export class CalculosController {
  constructor(private readonly banco: BancoService, private readonly indices: IndicesService) {}

  private async rodar(p: ParametrosCalculo) {
    const de = p.parcelas.map((x) => x.data).sort()[0]!;
    const tabela = await this.indices.tabela(seriesNecessarias(p), p.jurosDesde && p.jurosDesde < de ? p.jurosDesde : de, p.dataCalculo);
    return calcular(p, tabela);
  }

  @Post('simular')
  async simular(@Body() b: Record<string, unknown>) {
    const p = lerParametros(b);
    return { parametros: p, resultado: await this.rodar(p) };
  }

  @Post()
  async guardar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const p = lerParametros(b);
    const titulo = texto(b.titulo, 'o título do cálculo', { max: 200 })!;
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const resultado = await this.rodar(p);
    return this.banco.comEscritorio(ctx, async (c) => {
      if (processoId && !(await c.query('select 1 from app.processos where id = $1', [processoId])).rowCount) throw new NotFoundException('Processo não encontrado.');
      return (await c.query('insert into app.calculos (processo_id, titulo, parametros, resultado) values ($1, $2, $3, $4) returning id, titulo, criado_em',
        [processoId, titulo, JSON.stringify(p), JSON.stringify(resultado)])).rows[0];
    });
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('processoId') processoId?: string) {
    const pid = uuid(processoId, 'o processo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select k.id, k.titulo, k.processo_id, (k.resultado->>'total')::numeric total, k.criado_em, u.nome criado_por
         from app.calculos k join app.usuarios u on u.id = k.criado_por
        where ($1::uuid is null or k.processo_id = $1) order by k.criado_em desc limit 200`, [pid])).rows);
  }

  @Get(':id')
  async ver(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select k.*, u.nome criado_por_nome, app.cnj_formatar(pr.numero_cnj) numero_cnj
         from app.calculos k join app.usuarios u on u.id = k.criado_por left join app.processos pr on pr.id = k.processo_id where k.id = $1`, [id])).rows[0]);
    if (!r) throw new NotFoundException('Cálculo não encontrado.');
    return r;
  }

  @Delete(':id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.banco.comEscritorio(ctx, (c) => c.query('delete from app.calculos where id = $1 and (criado_por = app.usuario_atual() or app.papel_atual() in (\'socio_admin\', \'coordenador\'))', [id]));
    if (!r.rowCount) throw new NotFoundException('Cálculo não encontrado (ou de outra pessoa).');
    return { ok: true };
  }
}
