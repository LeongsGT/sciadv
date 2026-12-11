import { BadRequestException, Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { type Celula, planilhas } from './xlsx.js';

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;

export const AREAS: Record<string, string> = {
  civel: 'Cível', trabalhista: 'Trabalhista', previdenciario: 'Previdenciário', tributario: 'Tributário', criminal: 'Criminal',
  familia: 'Família', consumidor: 'Consumidor', administrativo: 'Administrativo', empresarial: 'Empresarial', outra: 'Outra',
};
export const RESULTADOS: Record<string, string> = {
  procedente: 'Procedente', parcialmente_procedente: 'Parcialmente procedente', improcedente: 'Improcedente', acordo: 'Acordo',
  extinto_sem_merito: 'Extinto sem mérito', desistencia: 'Desistência', outro: 'Outro',
};
const STATUS: Record<string, string> = { ativo: 'Ativo', suspenso: 'Suspenso', arquivado: 'Encerrado' };
const RISCOS: Record<string, string> = { provavel: 'Provável', possivel: 'Possível', remoto: 'Remoto' };

/** Hoje e o período pedido (padrão: do dia 1º do mês até hoje), no fuso do escritório. */
async function periodo(c: pg.PoolClient, q: Record<string, string | undefined>) {
  const hoje = (await c.query<{ hoje: string }>(
    `select (now() at time zone fuso_horario)::date::text hoje from app.escritorios where id = app.tenant_atual()`)).rows[0]!.hoje;
  const de = q.de && DATA.test(q.de) ? q.de : `${hoje.slice(0, 8)}01`;
  const ate = q.ate && DATA.test(q.ate) ? q.ate : hoje;
  if (de > ate) throw new BadRequestException('O início do período precisa ser antes do fim.');
  return { hoje, de, ate };
}

export interface FiltroProcessos { clienteId?: string; status?: string; responsavelId?: string; de?: string; ate?: string }

/**
 * Relatórios e painel (backlog 95, 96, 98). O painel e os indicadores de êxito pedem a permissão
 * "relatorios"; o relatório de processos por cliente vale para todos, respeitando o sigilo (RLS).
 */
@Controller('relatorios')
@UseGuards(ContextoGuard)
export class RelatoriosController {
  constructor(private readonly banco: BancoService) {}

  /** Painel da gestão: produtividade por pessoa, prazos cumpridos no prazo, carteira por área e risco. */
  @Get('painel')
  async painel(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'relatorios', 'Você não tem permissão para ver os relatórios da gestão.');
      const p = await periodo(c, q);
      const fuso = `(select fuso_horario from app.escritorios where id = app.tenant_atual())`;
      const pessoas = (await c.query(
        `with pz as (
           select p.responsavel_id, p.status, p.data_vencimento, (p.baixado_em at time zone ${fuso})::date baixa
             from app.prazos p)
         select u.id, u.nome, u.papel,
                (select count(*)::int from pz where pz.responsavel_id = u.id and pz.status in ('cumprido', 'cumprido_sem_comprovante')
                    and pz.baixa between $1::date and $2::date) cumpridos,
                (select count(*)::int from pz where pz.responsavel_id = u.id and pz.status in ('cumprido', 'cumprido_sem_comprovante')
                    and pz.baixa between $1::date and $2::date and pz.baixa <= pz.data_vencimento) no_prazo,
                (select count(*)::int from pz where pz.responsavel_id = u.id and pz.status = 'aberto') abertos,
                (select count(*)::int from pz where pz.responsavel_id = u.id and pz.status = 'aberto' and pz.data_vencimento < $3::date) vencidos,
                (select count(*)::int from app.tarefas t where t.responsavel_id = u.id and t.status = 'concluida'
                    and (t.concluida_em at time zone ${fuso})::date between $1::date and $2::date) tarefas_concluidas,
                (select count(*)::int from app.tarefas t where t.responsavel_id = u.id and t.status not in ('concluida', 'cancelada')
                    and t.data_interna is not null and (t.data_interna at time zone ${fuso})::date < $3::date) tarefas_atrasadas,
                (select count(*)::int from app.processos pr where pr.excluido_em is null and pr.responsavel_id = u.id and pr.status = 'ativo' and pr.vinculo = 'carteira') processos
           from app.usuarios u
          where u.ativo
          order by u.nome`, [p.de, p.ate, p.hoje])).rows;
      const areas = (await c.query(
        `select coalesce(area::text, 'sem_area') area,
                count(*) filter (where status <> 'arquivado')::int ativos,
                coalesce(sum(valor_causa) filter (where status <> 'arquivado'), 0)::text valor_causa,
                coalesce(sum(valor_provisionado) filter (where status <> 'arquivado'), 0)::text provisionado,
                count(*) filter (where (criado_em at time zone ${fuso})::date between $1::date and $2::date)::int novos,
                count(*) filter (where encerrado_em between $1::date and $2::date)::int encerrados
           from app.processos where vinculo = 'carteira' and excluido_em is null group by 1 order by 2 desc, 1`, [p.de, p.ate])).rows;
      const risco = (await c.query(
        `select coalesce(risco, 'nao_avaliado') risco, count(*)::int processos, coalesce(sum(valor_provisionado), 0)::text provisionado
           from app.processos where status <> 'arquivado' and vinculo = 'carteira' and excluido_em is null group by 1 order by 1`)).rows;
      const intimacoes = (await c.query<{ n: number }>(
        `select count(*)::int n from app.intimacoes where (criado_em at time zone ${fuso})::date between $1::date and $2::date`, [p.de, p.ate])).rows[0]!.n;
      return { ...p, pessoas, areas, risco, intimacoes };
    });
  }

  /**
   * Êxito por área, vara e juiz (backlog 98): processos encerrados com resultado, lidos do lado do cliente
   * (procedente é êxito para quem pediu; para quem foi processado, êxito é a improcedência).
   */
  @Get('exito')
  async exito(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const de = q.de && DATA.test(q.de) ? q.de : null;
    const ate = q.ate && DATA.test(q.ate) ? q.ate : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'relatorios', 'Você não tem permissão para ver os relatórios da gestão.');
      const linhas = (await c.query<{ grupo: string; nome: string; favoravel: number; parcial: number; desfavoravel: number; acordo: number; outros: number }>(
        `with enc as (
           select pr.area::text area, nullif(trim(pr.orgao_julgador), '') vara, nullif(trim(pr.juiz), '') juiz, nullif(trim(pr.classe), '') tipo_acao, pr.resultado,
                  coalesce((select pp.polo::text from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente
                             order by pp.polo limit 1), 'ativo') polo
             from app.processos pr
            where pr.vinculo = 'carteira' and pr.resultado is not null and ($1::date is null or pr.encerrado_em >= $1::date) and ($2::date is null or pr.encerrado_em <= $2::date)),
         cls as (
           select *, case
                       when resultado = 'parcialmente_procedente' then 'parcial'
                       when resultado = 'acordo' then 'acordo'
                       when resultado = 'procedente' then case when polo = 'passivo' then 'desfavoravel' else 'favoravel' end
                       when resultado = 'improcedente' then case when polo = 'passivo' then 'favoravel' else 'desfavoravel' end
                       else 'outros' end classe
             from enc),
         grupos as (
           select 'area' grupo, coalesce(area, 'sem_area') nome, classe from cls
           union all select 'vara', coalesce(vara, 'Não informada'), classe from cls
           union all select 'juiz', coalesce(juiz, 'Não informado'), classe from cls
           union all select 'tipo', coalesce(tipo_acao, 'Não informado'), classe from cls)
         select grupo, nome,
                count(*) filter (where classe = 'favoravel')::int favoravel, count(*) filter (where classe = 'parcial')::int parcial,
                count(*) filter (where classe = 'desfavoravel')::int desfavoravel, count(*) filter (where classe = 'acordo')::int acordo,
                count(*) filter (where classe = 'outros')::int outros
           from grupos group by grupo, nome order by grupo, count(*) desc, nome`, [de, ate])).rows;
      const comTaxa = linhas.map((l) => {
        const julgados = l.favoravel + l.parcial + l.desfavoravel;
        return { ...l, total: julgados + l.acordo + l.outros, taxa: julgados ? Math.round(((l.favoravel + l.parcial / 2) / julgados) * 100) : null };
      });
      return {
        de, ate,
        area: comTaxa.filter((l) => l.grupo === 'area'),
        vara: comTaxa.filter((l) => l.grupo === 'vara'),
        juiz: comTaxa.filter((l) => l.grupo === 'juiz'),
        // Tipo de ação (backlog 263): a classe processual.
        tipo: comTaxa.filter((l) => l.grupo === 'tipo'),
      };
    });
  }

  /** Processos por cliente (backlog 96): tela e impressão (PDF pelo navegador). */
  @Get('processos')
  async processosJson(@Contexto() ctx: ContextoRequisicao, @Query() q: FiltroProcessos) {
    return relatorioCarteira(this.banco, ctx, q);
  }

  /** O mesmo relatório em planilha do Excel. */
  @Get('processos.xlsx')
  async processosXlsx(@Contexto() ctx: ContextoRequisicao, @Query() q: FiltroProcessos, @Res() res: Response) {
    const { arquivo, nome } = planilhaCarteira(await relatorioCarteira(this.banco, ctx, q));
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('content-length', String(arquivo.length));
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.end(arquivo);
  }
}

type LinhaCarteira = { cliente: string; numero_cnj: string; area: string | null; tribunal: string | null; status: string; valor_causa: string | null;
  risco: string | null; valor_provisionado: string | null; encerrado_em: string | null; criado_em: string };

/** Resumo da carteira para o cliente empresa (backlog 155): situação, risco e provisão, área, tribunal e período. */
export function resumoCarteira(linhas: LinhaCarteira[], de?: string, ate?: string) {
  const soma = (xs: (string | null)[]) => Math.round(xs.reduce((t, v) => t + (v ? Number(v) : 0), 0) * 100) / 100;
  const grupos = <K extends string | null>(f: (l: LinhaCarteira) => K) => {
    const m = new Map<K, LinhaCarteira[]>();
    for (const l of linhas) m.set(f(l), [...(m.get(f(l)) ?? []), l]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  };
  const data = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const [d, a] = [data(de), data(ate)];
  return {
    total: linhas.length,
    emAndamento: linhas.filter((l) => l.status !== 'arquivado').length,
    encerrados: linhas.filter((l) => l.status === 'arquivado').length,
    valorCausas: soma(linhas.map((l) => l.valor_causa)),
    provisaoTotal: soma(linhas.filter((l) => l.status !== 'arquivado').map((l) => l.valor_provisionado)),
    porRisco: ['provavel', 'possivel', 'remoto', null].map((risco) => {
      const ls = linhas.filter((l) => l.status !== 'arquivado' && l.risco === risco);
      return { risco, processos: ls.length, provisao: soma(ls.map((l) => l.valor_provisionado)) };
    }).filter((x) => x.processos > 0),
    porArea: grupos((l) => l.area).map(([nome, ls]) => ({ nome, processos: ls.length })),
    porTribunal: grupos((l) => l.tribunal).map(([nome, ls]) => ({ nome, processos: ls.length })),
    maioresProvisoes: linhas.filter((l) => l.status !== 'arquivado' && Number(l.valor_provisionado) > 0)
      .sort((x, y) => Number(y.valor_provisionado) - Number(x.valor_provisionado)).slice(0, 10)
      .map((l) => ({ cliente: l.cliente, numero_cnj: l.numero_cnj, valor: Number(l.valor_provisionado) })),
    periodo: d && a ? {
      de: d, ate: a,
      novos: linhas.filter((l) => l.criado_em >= d && l.criado_em <= a).length,
      encerrados: linhas.filter((l) => l.encerrado_em && l.encerrado_em >= d && l.encerrado_em <= a).length,
    } : null,
  };
}

/** Relatório da carteira (backlog 96), também usado nos envios agendados (backlog 266 e 269) com a pessoa que configurou. */
export async function relatorioCarteira(banco: BancoService, ctx: ContextoRequisicao, f: FiltroProcessos) {
  const clienteId = f.clienteId && UUID.test(f.clienteId) ? f.clienteId : null;
  const responsavelId = f.responsavelId && UUID.test(f.responsavelId) ? f.responsavelId : null;
  const status = f.status && ['ativo', 'suspenso', 'arquivado', 'em_andamento'].includes(f.status) ? f.status : null;
  return banco.comEscritorio(ctx, async (c) => {
    const cliente = clienteId ? (await c.query<{ nome: string; documento: string | null }>(
      'select nome, documento from app.pessoas where id = $1', [clienteId])).rows[0] ?? null : null;
    if (clienteId && !cliente) throw new BadRequestException('Cliente não encontrado.');
    const escritorio = (await c.query<{ nome: string; hoje: string }>(
      `select nome, (now() at time zone fuso_horario)::date::text hoje from app.escritorios where id = app.tenant_atual()`)).rows[0]!;
    const linhas = (await c.query<{
      id: string; cliente: string; numero_cnj: string; classe: string | null; assunto: string | null; area: string | null; tribunal: string | null;
      orgao_julgador: string | null; juiz: string | null; fase: string | null; status: string; responsavel: string | null; valor_causa: string | null;
      risco: string | null; valor_provisionado: string | null; chance_exito: number | null; parte_contraria: string | null; ultimo_andamento: string | null;
      ultimo_andamento_em: string | null; proximo_prazo: string | null; proximo_prazo_em: string | null; resultado: string | null;
      encerrado_em: string | null; criado_em: string;
    }>(
      `select pr.id, coalesce(cl.nome, '(sem cliente)') cliente, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.assunto, pr.area::text area,
              t.sigla tribunal, pr.orgao_julgador, pr.juiz, pr.fase, pr.status::text status, u.nome responsavel, pr.valor_causa::text valor_causa,
              pr.risco, pr.valor_provisionado::text valor_provisionado, pr.chance_exito,
              (select string_agg(pp.nome, '; ') from app.processo_partes pp where pp.processo_id = pr.id and not pp.eh_cliente and pp.polo <> 'terceiro') parte_contraria,
              an.descricao ultimo_andamento, (an.data_hora at time zone e.fuso_horario)::date::text ultimo_andamento_em,
              pz.descricao proximo_prazo, pz.data_vencimento::text proximo_prazo_em,
              pr.resultado, pr.encerrado_em::text encerrado_em, (pr.criado_em at time zone e.fuso_horario)::date::text criado_em
         from app.processos pr
         join app.escritorios e on e.id = pr.escritorio_id
         left join ref.tribunais t on t.id = pr.tribunal_id
         left join app.usuarios u on u.id = pr.responsavel_id
         left join lateral (select coalesce(pe.nome, pp.nome) nome, pp.pessoa_id from app.processo_partes pp
                              left join app.pessoas pe on pe.id = pp.pessoa_id
                             where pp.processo_id = pr.id and pp.eh_cliente
                               and ($1::uuid is null or pp.pessoa_id = $1)) cl on true
         left join lateral (select a.descricao, a.data_hora from app.andamentos a where a.processo_id = pr.id order by a.data_hora desc limit 1) an on true
         left join lateral (select p.descricao, p.data_vencimento from app.prazos p where p.processo_id = pr.id and p.status = 'aberto'
                             order by p.data_vencimento limit 1) pz on true
        where pr.vinculo = 'carteira' and ($1::uuid is null or cl.pessoa_id = $1)
          and ($2::text is null or ($2 = 'em_andamento' and pr.status <> 'arquivado') or pr.status::text = $2)
          and ($3::uuid is null or pr.responsavel_id = $3)
        order by lower(coalesce(cl.nome, 'zzz')), pr.status = 'arquivado', pr.criado_em desc`,
      [clienteId, status, responsavelId])).rows;
    return { escritorio: escritorio.nome, hoje: escritorio.hoje, cliente, linhas, resumo: resumoCarteira(linhas, f.de, f.ate) };
  });
}

/** Planilha do relatório da carteira (resumo e processos). */
export function planilhaCarteira(r: Awaited<ReturnType<typeof relatorioCarteira>>) {
  const br = (d: string) => d.split('-').reverse().join('/');
  const s = r.resumo;
  const resumo: Celula[][] = [
    ['Processos na carteira', s.total], ['Em andamento', s.emAndamento], ['Encerrados', s.encerrados],
    ['Valor das causas', { dinheiro: s.valorCausas }], ['Provisão total', { dinheiro: s.provisaoTotal }],
    ...(s.periodo ? [['Período', `${br(s.periodo.de)} a ${br(s.periodo.ate)}`], ['Novos no período', s.periodo.novos], ['Encerrados no período', s.periodo.encerrados]] as Celula[][] : []),
    [null, null],
    ['Risco', 'Processos', 'Provisão'],
    ...s.porRisco.map((x) => [x.risco ? RISCOS[x.risco] ?? x.risco : 'Não avaliado', x.processos, { dinheiro: x.provisao }] as Celula[]),
    [null, null],
    ['Área', 'Processos'], ...s.porArea.map((x) => [x.nome ? AREAS[x.nome] ?? x.nome : 'Sem área', x.processos] as Celula[]),
    [null, null],
    ['Tribunal', 'Processos'], ...s.porTribunal.map((x) => [x.nome ?? '—', x.processos] as Celula[]),
    [null, null],
    ['Maiores provisões', 'Processo', 'Provisão'], ...s.maioresProvisoes.map((x) => [x.cliente, x.numero_cnj, { dinheiro: x.valor }] as Celula[]),
  ];
  const arquivo = planilhas([{
    aba: 'Resumo',
    titulo: `${r.escritorio} · Carteira${r.cliente ? ` de ${r.cliente.nome}` : ''} · emitido em ${br(r.hoje)}`,
    colunas: [{ nome: 'Indicador', largura: 34 }, { nome: 'Valor', largura: 30 }, { nome: '', largura: 18 }],
    linhas: resumo,
  }, {
    aba: 'Processos',
    titulo: `${r.escritorio} · Processos${r.cliente ? ` de ${r.cliente.nome}` : ' por cliente'} · emitido em ${br(r.hoje)}`,
    colunas: [
      { nome: 'Cliente', largura: 30 }, { nome: 'Número', largura: 27 }, { nome: 'Parte contrária', largura: 30 }, { nome: 'Classe', largura: 26 },
      { nome: 'Área', largura: 14 }, { nome: 'Tribunal', largura: 10 }, { nome: 'Vara / órgão', largura: 30 }, { nome: 'Juiz', largura: 22 },
      { nome: 'Fase', largura: 16 }, { nome: 'Situação', largura: 12 }, { nome: 'Responsável', largura: 20 }, { nome: 'Valor da causa', largura: 16 },
      { nome: 'Risco', largura: 11 }, { nome: 'Chance de êxito', largura: 12 }, { nome: 'Provisionado', largura: 16 }, { nome: 'Último andamento', largura: 40 }, { nome: 'Data do andamento', largura: 12 },
      { nome: 'Próximo prazo', largura: 34 }, { nome: 'Vencimento', largura: 12 }, { nome: 'Resultado', largura: 20 }, { nome: 'Encerrado em', largura: 12 },
      { nome: 'Cadastrado em', largura: 12 },
    ],
    linhas: r.linhas.map((l) => [
      l.cliente, l.numero_cnj, l.parte_contraria, l.classe, l.area ? AREAS[l.area] ?? l.area : null, l.tribunal, l.orgao_julgador, l.juiz,
      l.fase, STATUS[l.status] ?? l.status, l.responsavel, { dinheiro: l.valor_causa }, l.risco ? RISCOS[l.risco] : null, l.chance_exito === null ? null : `${l.chance_exito}%`, { dinheiro: l.valor_provisionado },
      l.ultimo_andamento, { data: l.ultimo_andamento_em }, l.proximo_prazo, { data: l.proximo_prazo_em },
      l.resultado ? RESULTADOS[l.resultado] ?? l.resultado : null, { data: l.encerrado_em }, { data: l.criado_em },
    ]),
  }]);
  const nome = `processos${r.cliente ? `-${r.cliente.nome.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : ''}-${r.hoje}.xlsx`;
  return { arquivo, nome };
}
