import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { texto, umDe } from '../validacao.js';
import { PrazosCalculoService } from '../prazos/calculo.service.js';
import { dataNoAno, escopoDoItem, importarItem, type ItemCatalogo } from './catalogo.js';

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
  // Comarca sem tribunal: o feriado municipal vale para todos os tribunais da cidade.
  if (abrangencia === 'tribunal' || (abrangencia === 'comarca' && b.tribunalId)) {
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
      -- Desde a disponibilização: um feriado no dia seguinte a ela muda a publicação e o início da
      -- contagem, e o prazo ficava de fora por começar depois do feriado.
      where p.status = 'aberto'
        and coalesce(p.data_disponibilizacao, p.data_publicacao, p.data_inicio_contagem) <= $2
        and greatest(p.data_vencimento, p.vencimento_calculado) >= $1
      order by p.data_vencimento`, [inicio, fim])).rows;
}

/**
 * Calendário forense do escritório (backlog 52 e 53): feriados estaduais e municipais e
 * portarias de suspensão que entram no cálculo dos prazos. Só gestão cadastra e exclui.
 */
const ROTULO_EFEITO: Record<string, string> = {
  dia_nao_util: 'Dia não útil', suspensao_prazos: 'Suspensão de prazos', indisponibilidade_sistema: 'Sistema do tribunal fora do ar',
};

@Controller('calendario')
@UseGuards(ContextoGuard)
export class CalendarioController {
  constructor(private readonly banco: BancoService, private readonly calculo: PrazosCalculoService) {}

  /**
   * Portaria de suspensão, indisponibilidade ou feriado novo (backlog 144): os prazos em aberto
   * atingidos são recalculados na hora e o responsável recebe o aviso com a data nova.
   */
  private async recalcularAfetados(c: pg.PoolClient, inicio: string, fim: string, motivo: string) {
    const lista = await afetados(c, inicio, fim);
    const resultado: { id: string; numero_cnj: string; descricao: string; antes?: string; depois?: string; mudou?: boolean; erro?: string }[] = [];
    for (const p of lista) {
      try {
        const r = await this.calculo.recalcular(c, p.id, motivo);
        resultado.push({ id: p.id, numero_cnj: p.numero_cnj, descricao: p.descricao, antes: r.antes, depois: r.depois, mudou: r.mudou });
      } catch (erro) {
        if (!(erro instanceof BadRequestException)) throw erro;
        resultado.push({ id: p.id, numero_cnj: p.numero_cnj, descricao: p.descricao, erro: erro.message });
      }
    }
    return resultado;
  }

  private async gestao(c: pg.PoolClient) {
    exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
  }

  // --- 231: revisão anual do calendário ----------------------------------------------------------

  /** O que há no calendário do ano e se o escritório já conferiu. */
  @Get('revisao')
  async revisao(@Contexto() ctx: ContextoRequisicao, @Query('ano') ano?: string) {
    const a = ano && /^\d{4}$/.test(ano) ? Number(ano) : new Date().getFullYear() + 1;
    await this.banco.comoSistema((s) => s.query('select app.gerar_calendario_nacional($1)', [a]));
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ nacionais: number; recesso: boolean; locais: number; do_catalogo: number }>(
        `select (select count(*)::int from ref.calendario_eventos where nivel = 'nacional' and efeito = 'dia_nao_util' and extract(year from data_inicio) = $1) nacionais,
                exists (select 1 from ref.calendario_eventos where nivel = 'nacional' and efeito = 'suspensao_prazos' and data_inicio = make_date($1::int, 12, 20)) recesso,
                (select count(*)::int from app.calendario_escritorio where extract(year from data_inicio) = $1) locais,
                (select count(*)::int from app.calendario_escritorio where catalogo_id is not null and extract(year from data_inicio) = $1) do_catalogo`, [a])).rows[0]!;
      const revisao = (await c.query<{ conferido_em: string; observacao: string | null; por: string }>(
        `select r.conferido_em, r.observacao, u.nome por from app.calendario_revisoes r join app.usuarios u on u.id = r.conferido_por where r.ano = $1`, [a])).rows[0] ?? null;
      return { ano: a, ...r, revisao };
    });
  }

  @Post('revisao')
  async marcarRevisao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ano = Number(b.ano);
    if (!Number.isInteger(ano) || ano < 2000 || ano > 2200) throw new BadRequestException('Ano inválido.');
    const observacao = texto(b.observacao, 'a observação', { max: 1000, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      await c.query(
        `insert into app.calendario_revisoes (ano, observacao) values ($1, $2)
         on conflict (escritorio_id, ano) do update set observacao = excluded.observacao, conferido_por = app.usuario_atual(), conferido_em = now()`, [ano, observacao]);
      return { ano };
    });
  }

  // --- 240: exportar e importar o calendário do escritório ---------------------------------------

  /** Arquivo com os feriados e as suspensões do escritório, para levar a outra instalação. */
  @Get('escritorio/exportar')
  async exportarCalendario(@Contexto() ctx: ContextoRequisicao, @Query('ano') ano?: string) {
    const a = ano && /^\d{4}$/.test(ano) ? Number(ano) : null;
    return this.banco.comEscritorio(ctx, async (c) => ({
      formato: 'sciadv-calendario', versao: 1, exportadoEm: new Date().toISOString(),
      eventos: (await c.query(
        `select c.descricao, c.efeito, c.data_inicio::text inicio, c.data_fim::text fim, c.abrangencia, c.uf, t.sigla tribunal, c.comarca, c.fonte
           from app.calendario_escritorio c left join ref.tribunais t on t.id = c.tribunal_id
          where $1::int is null or extract(year from c.data_inicio) = $1 or extract(year from c.data_fim) = $1
          order by c.data_inicio, c.descricao`, [a])).rows,
    }));
  }

  /** Importa um arquivo exportado por outra instalação. Repetidos ficam de fora; os prazos atingidos são recalculados. */
  @Post('escritorio/importar')
  async importarCalendario(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const arq = b.arquivo as { formato?: unknown; eventos?: unknown } | undefined;
    if (!arq || arq.formato !== 'sciadv-calendario' || !Array.isArray(arq.eventos)) throw new BadRequestException('Arquivo de calendário inválido: use o exportado pelo SciAdv.');
    if (arq.eventos.length > 2000) throw new BadRequestException('Arquivo grande demais (até 2.000 eventos).');
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      let novos = 0;
      const ignorados: string[] = [];
      const datas: string[] = [];
      for (const [k, ev] of (arq.eventos as Record<string, unknown>[]).entries()) {
        try {
          const inicio = dataFlexivel(String(ev.inicio ?? ''));
          const fim = dataFlexivel(String(ev.fim ?? ev.inicio ?? ''));
          if (!inicio || !fim || fim < inicio) throw new BadRequestException('datas inválidas');
          const tribunal = ev.tribunal ? (await c.query<{ id: number }>('select id from ref.tribunais where sigla = $1', [String(ev.tribunal)])).rows[0]?.id : null;
          if (ev.tribunal && !tribunal) throw new BadRequestException(`tribunal ${String(ev.tribunal)} desconhecido`);
          const e = lerEscopo({ ...ev, tribunalId: tribunal ?? undefined });
          const descricao = texto(ev.descricao, 'a descrição', { max: 300 })!;
          const existe = (await c.query(
            `select 1 from app.calendario_escritorio where descricao = $1 and data_inicio = $2 and data_fim = $3 and abrangencia = $4
                and uf is not distinct from $5 and tribunal_id is not distinct from $6 and coalesce(comarca, '') = coalesce($7, '')`,
            [descricao, inicio, fim, e.abrangencia, e.uf, e.tribunalId, e.comarca])).rowCount;
          if (existe) continue;
          await inserir(c, { ...e, fonte: e.fonte ? `${e.fonte} (importado)` : 'Importado de outra instalação do SciAdv' }, descricao, inicio, fim);
          datas.push(inicio, fim);
          novos++;
        } catch (erro) {
          ignorados.push(`Linha ${k + 1}: ${(erro as Error).message}`);
        }
      }
      datas.sort();
      const recalculados = datas.length ? await this.recalcularAfetados(c, datas[0]!, datas.at(-1)!, 'Calendário importado') : [];
      return { novos, ignorados, recalculados };
    });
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
      if (b.recalcular === false || b.recalcular === 'false') return { id, afetados: await afetados(c, inicio, fim), recalculados: [] };
      const recalculados = await this.recalcularAfetados(c, inicio, fim, `${ROTULO_EFEITO[escopo.efeito]} (${descricao})`);
      await c.query('update app.calendario_escritorio set prazos_recalculados = $2 where id = $1', [id, recalculados.filter((x) => x.mudou).length]);
      return { id, afetados: [], recalculados };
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
      const recalculados = await this.recalcularAfetados(c, datas[0]!, datas.at(-1)!, `${ROTULO_EFEITO[escopo.efeito]} (datas importadas)`);
      return { importados: itens.length, afetados: [], recalculados };
    });
  }

  // --- Catálogo de feriados (backlog 143) ----------------------------------------------------

  /** Feriados prontos para a UF e o município, com a data em cada ano e se já foram importados. */
  @Get('catalogo')
  async catalogo(@Contexto() ctx: ContextoRequisicao, @Query('uf') uf?: string, @Query('municipio') municipio?: string, @Query('ano') ano?: string) {
    const a = ano && /^\d{4}$/.test(ano) ? Number(ano) : new Date().getFullYear();
    const u = uf ? umDe(uf.toUpperCase(), 'a UF', UFS) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const itens = (await c.query<ItemCatalogo>(
        `select * from ref.feriados_catalogo
          where abrangencia in ('movel', 'forense') or (abrangencia = 'estadual' and uf = $1)
             or (abrangencia = 'municipal' and uf = $1 and ($2::text is null or app.normalizar(municipio) = app.normalizar($2)))
          order by case abrangencia when 'estadual' then 1 when 'municipal' then 2 when 'forense' then 4 else 3 end, municipio, mes, dia, id`, [u, municipio?.trim() || null])).rows;
      const importados = new Set((await c.query<{ chave: string }>(
        `select catalogo_id || ':' || extract(year from data_inicio) chave from app.calendario_escritorio where catalogo_id is not null`)).rows.map((x) => x.chave));
      const municipios = (await c.query<{ municipio: string }>(
        `select distinct municipio from ref.feriados_catalogo where abrangencia = 'municipal' and uf = $1 order by 1`, [u])).rows.map((x) => x.municipio);
      return {
        ano: a, municipios,
        itens: itens.map((i) => ({
          ...i, datas: [a, a + 1].map((ano2) => ({ ano: ano2, data: dataNoAno(i, ano2), importado: importados.has(`${i.id}:${ano2}`) })),
        })),
      };
    });
  }

  /**
   * Importa os feriados marcados (depois de conferidos na fonte) para os anos escolhidos. Móveis
   * valem para todos os processos, para um tribunal ou para uma comarca. Os prazos atingidos são recalculados.
   */
  @Post('catalogo/importar')
  async importarCatalogo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ids = (Array.isArray(b.ids) ? b.ids : [b.ids]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (!ids.length) throw new BadRequestException('Marque os feriados conferidos.');
    if (b.conferido !== true && b.conferido !== 'true' && b.conferido !== 'on') throw new BadRequestException('Confirme que conferiu cada feriado na fonte (lei ou portaria).');
    const anoAtual = new Date().getFullYear();
    const anos = (Array.isArray(b.anos) ? b.anos : [b.anos ?? anoAtual]).map(Number).filter((n) => n >= anoAtual - 1 && n <= anoAtual + 2);
    if (!anos.length) throw new BadRequestException('Escolha o ano.');
    const tribunalId = Number(b.tribunalId) > 0 ? Number(b.tribunalId) : null;
    const comarca = typeof b.comarca === 'string' && b.comarca.trim() ? texto(b.comarca, 'a comarca', { max: 120 }) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      const itens = (await c.query<ItemCatalogo>('select * from ref.feriados_catalogo where id = any($1::int[])', [ids])).rows;
      let importados = 0;
      const datas: string[] = [];
      for (const it of itens) {
        for (const ano of anos) {
          if (await importarItem(c, it, ano, escopoDoItem(it, { comarca, tribunalId }))) {
            importados++;
            datas.push(dataNoAno(it, ano));
          }
        }
      }
      datas.sort();
      const recalculados = datas.length ? await this.recalcularAfetados(c, datas[0]!, datas.at(-1)!, 'Feriado novo no calendário') : [];
      return { importados, recalculados };
    });
  }

  @Delete('eventos/:id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestao(c);
      const r = await c.query<{ inicio: string; fim: string }>(
        'delete from app.calendario_escritorio where id = $1 returning data_inicio::text inicio, data_fim::text fim', [id]);
      if (!r.rows[0]) throw new NotFoundException('Data não encontrada.');
      // Feriado ou suspensão cadastrado por engano: os prazos que ele empurrou voltam para a data certa.
      const recalculados = await this.recalcularAfetados(c, r.rows[0].inicio, r.rows[0].fim, 'Data removida do calendário');
      return { id, recalculados };
    });
  }
}
