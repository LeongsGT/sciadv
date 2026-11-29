import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { texto, umDe } from '../validacao.js';

const EFEITOS = ['dia_nao_util', 'suspensao_prazos', 'indisponibilidade_sistema'] as const;
const ABRANGENCIAS = ['todos', 'uf', 'tribunal', 'comarca'] as const;
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
  'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO'] as const;

/** "02/05/2026" ou "2026-05-02" → "2026-05-02"; confere se a data existe. */
export function dataFlexivel(v: string): string | null {
  const t = v.trim();
  let a: number, m: number, d: number;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (br) [d, m, a] = [Number(br[1]), Number(br[2]), Number(br[3])];
  else if (iso) [a, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return null;
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

interface Escopo { abrangencia: string; uf: string | null; tribunalId: number | null; comarca: string | null; efeito: string; fonte: string | null }

function lerEscopo(b: Record<string, unknown>): Escopo {
  const abrangencia = umDe(b.abrangencia, 'a abrangência', ABRANGENCIAS)!;
  const uf = abrangencia === 'uf' ? umDe(typeof b.uf === 'string' ? b.uf.toUpperCase() : b.uf, 'a UF', UFS)! : null;
  let tribunalId: number | null = null;
  if (abrangencia === 'tribunal' || abrangencia === 'comarca') {
    tribunalId = Number(b.tribunalId);
    if (!Number.isInteger(tribunalId) || tribunalId <= 0) throw new BadRequestException('Escolha o tribunal.');
  }
  const comarca = abrangencia === 'comarca' ? texto(b.comarca, 'a comarca', { max: 120 }) : null;
  return {
    abrangencia, uf, tribunalId, comarca,
    efeito: umDe(b.efeito, 'o efeito', EFEITOS, { obrigatorio: false }) ?? 'dia_nao_util',
    fonte: texto(b.fonte, 'a fonte', { obrigatorio: false, max: 500 }),
  };
}

async function inserir(c: pg.PoolClient, e: Escopo, descricao: string, inicio: string, fim: string) {
  const r = await c.query<{ id: string }>(
    `insert into app.calendario_escritorio (descricao, efeito, data_inicio, data_fim, abrangencia, uf, tribunal_id, comarca, fonte, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, app.usuario_atual()) returning id`,
    [descricao, e.efeito, inicio, fim, e.abrangencia, e.uf, e.tribunalId, e.comarca, e.fonte]);
  return r.rows[0]!.id;
}

/** Prazos em aberto cujo período de contagem cruza as datas novas: precisam ser recalculados e conferidos. */
async function afetados(c: pg.PoolClient, inicio: string, fim: string) {
  return (await c.query(
    `select p.id, p.descricao, p.data_vencimento::text data_vencimento, app.cnj_formatar(pr.numero_cnj) numero_cnj, p.processo_id
       from app.prazos p join app.processos pr on pr.id = p.processo_id
      where p.status = 'aberto' and p.data_inicio_contagem <= $2 and p.data_vencimento >= $1
      order by p.data_vencimento`, [inicio, fim])).rows;
}

/**
 * Calendário forense do escritório (backlog 52 e 53): feriados estaduais e municipais e
 * portarias de suspensão que entram no cálculo dos prazos. Só gestão cadastra e exclui.
 */
@Controller('calendario')
@UseGuards(ContextoGuard)
export class CalendarioController {
  constructor(private readonly banco: BancoService) {}

  private async gestao(c: pg.PoolClient) {
    exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
  }

  /** Eventos do ano: os de referência (nacionais e por tribunal) e os do escritório. */
  @Get('eventos')
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('ano') ano?: string) {
    const a = ano && /^\d{4}$/.test(ano) ? Number(ano) : new Date().getFullYear();
    return this.banco.comEscritorio(ctx, async (c) => {
      const referencia = await c.query(
        `select e.id::text, e.descricao, e.efeito, e.data_inicio::text data_inicio, e.data_fim::text data_fim, e.nivel abrangencia,
                e.uf, t.sigla tribunal, e.fonte_descricao fonte
           from ref.calendario_eventos e left join ref.tribunais t on t.id = e.tribunal_id
          where e.data_inicio <= make_date($1, 12, 31) and e.data_fim >= make_date($1, 1, 1)
          order by e.data_inicio`, [a]);
      const escritorio = await c.query(
        `select c.id, c.descricao, c.efeito, c.data_inicio::text data_inicio, c.data_fim::text data_fim, c.abrangencia, c.uf,
                t.sigla tribunal, c.tribunal_id, c.comarca, c.fonte, u.nome criado_por
           from app.calendario_escritorio c
           left join ref.tribunais t on t.id = c.tribunal_id
           left join app.usuarios u on u.id = c.criado_por
          where c.data_inicio <= make_date($1, 12, 31) and c.data_fim >= make_date($1, 1, 1)
          order by c.data_inicio`, [a]);
      return { ano: a, referencia: referencia.rows, escritorio: escritorio.rows };
    });
  }

  @Post('eventos')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const descricao = texto(b.descricao, 'a descrição', { max: 300 })!;
    const inicio = typeof b.dataInicio === 'string' ? dataFlexivel(b.dataInicio) : null;
    const fim = typeof b.dataFim === 'string' && b.dataFim ? dataFlexivel(b.dataFim) : inicio;
    if (!inicio || !fim) throw new BadRequestException('Data inválida.');
    if (fim < inicio) throw new BadRequestException('A data final precisa ser depois da inicial.');
    const escopo = lerEscopo(b);
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      const id = await inserir(c, escopo, descricao, inicio, fim);
      return { id, afetados: await afetados(c, inicio, fim) };
    });
  }

  /**
   * Importação colada (uma data por linha): "02/05/2026 Aniversário da cidade" ou
   * "20/12/2026 a 06/01/2027 Recesso local"; separadores ";", tab ou espaço. Tudo ou nada.
   */
  @Post('importar')
  async importar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const linhas = String(b.texto ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!linhas.length) throw new BadRequestException('Cole ao menos uma linha.');
    if (linhas.length > 500) throw new BadRequestException('No máximo 500 linhas por vez.');
    const escopo = lerEscopo(b);
    const DATA = '(\\d{1,2}/\\d{1,2}/\\d{4}|\\d{4}-\\d{2}-\\d{2})';
    const padrao = new RegExp(`^${DATA}(?:\\s*(?:a|até|-|–)\\s*${DATA})?[\\s;,\\t-]+(.{3,300})$`, 'i');
    const itens = linhas.map((linha, i) => {
      const r = padrao.exec(linha);
      const inicio = r ? dataFlexivel(r[1]!) : null;
      const fim = r?.[2] ? dataFlexivel(r[2]) : inicio;
      if (!r || !inicio || !fim || fim < inicio) {
        throw new BadRequestException(`Linha ${i + 1} não entendida: "${linha.slice(0, 80)}". Use "dd/mm/aaaa Descrição" ou "dd/mm/aaaa a dd/mm/aaaa Descrição".`);
      }
      return { inicio, fim, descricao: r[3]!.trim() };
    });
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      for (const it of itens) await inserir(c, escopo, it.descricao, it.inicio, it.fim);
      const datas = itens.flatMap((i) => [i.inicio, i.fim]).sort();
      return { importados: itens.length, afetados: await afetados(c, datas[0]!, datas.at(-1)!) };
    });
  }

  @Delete('eventos/:id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      const r = await c.query('delete from app.calendario_escritorio where id = $1 returning id', [id]);
      if (!r.rows[0]) throw new NotFoundException('Data não encontrada.');
      return { id };
    });
  }
}
