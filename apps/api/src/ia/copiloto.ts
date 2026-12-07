// Copiloto do escritório (backlog 321 e 325): o catálogo de consultas prontas que ele pode usar.
//
// A IA NÃO escreve SQL. Ela só escolhe, pelo nome, uma das consultas abaixo e os argumentos. Cada
// consulta roda com o login de quem perguntou (RLS do banco), então a pessoa nunca vê pela pergunta
// o que não veria pela tela. Testado em copiloto.test.ts.

export type TipoArg = 'dias' | 'pessoa' | 'texto' | 'mes';

export interface Consulta {
  nome: string;
  /** O que ela responde, em português, para a IA escolher. */
  descricao: string;
  args: { nome: string; tipo: TipoArg; padrao?: number | string }[];
  /** SQL fixo. $1, $2... na ordem de `args`. */
  sql: string;
  /** Como montar a fonte clicável de cada linha. */
  fonte: { tipo: 'processo' | 'prazo' | 'tarefa' | 'cliente' | 'intimacao' | 'evento' | 'lancamento' | 'conversa' | null; id?: string; rotulo: string };
  /** Precisa ver o financeiro. */
  financeiro?: boolean;
}

export const CONSULTAS: Consulta[] = [
  {
    nome: 'prazos_que_vencem',
    descricao: 'Prazos em aberto que vencem nos próximos N dias (padrão 7), do mais urgente para o menos.',
    args: [{ nome: 'dias', tipo: 'dias', padrao: 7 }],
    sql: `select p.id, app.cnj_formatar(pr.numero_cnj) processo, p.processo_id, p.descricao prazo,
                 p.data_vencimento::text vence_em, (p.data_vencimento - current_date) dias, u.nome responsavel
            from app.prazos p
            join app.processos pr on pr.id = p.processo_id
            left join app.usuarios u on u.id = p.responsavel_id
           where p.status = 'aberto' and p.data_vencimento <= current_date + $1::int
           order by p.data_vencimento limit 50`,
    fonte: { tipo: 'prazo', id: 'id', rotulo: 'processo' },
  },
  {
    nome: 'prazos_vencidos',
    descricao: 'Prazos em aberto cuja data já passou (atrasados).',
    args: [],
    sql: `select p.id, app.cnj_formatar(pr.numero_cnj) processo, p.processo_id, p.descricao prazo,
                 p.data_vencimento::text vence_em, (current_date - p.data_vencimento) dias_atraso, u.nome responsavel
            from app.prazos p
            join app.processos pr on pr.id = p.processo_id
            left join app.usuarios u on u.id = p.responsavel_id
           where p.status = 'aberto' and p.data_vencimento < current_date
           order by p.data_vencimento limit 50`,
    fonte: { tipo: 'prazo', id: 'id', rotulo: 'processo' },
  },
  {
    nome: 'tarefas_atrasadas',
    descricao: 'Tarefas não concluídas com data interna já passada. Com o nome de uma pessoa, só as dela.',
    args: [{ nome: 'pessoa', tipo: 'pessoa', padrao: '' }],
    sql: `select t.id, t.titulo, t.data_interna::text para, u.nome responsavel, app.cnj_formatar(pr.numero_cnj) processo, t.processo_id
            from app.tarefas t
            left join app.usuarios u on u.id = t.responsavel_id
            left join app.processos pr on pr.id = t.processo_id
           where t.status <> 'concluida' and t.data_interna::date < current_date
             and ($1 = '' or app.sem_acento(u.nome) like '%' || app.sem_acento($1) || '%')
           order by t.data_interna limit 50`,
    fonte: { tipo: 'tarefa', id: 'id', rotulo: 'titulo' },
  },
  {
    nome: 'minha_semana',
    descricao: 'O que a própria pessoa que perguntou tem para os próximos N dias: prazos, tarefas e compromissos.',
    args: [{ nome: 'dias', tipo: 'dias', padrao: 7 }],
    sql: `select 'prazo' tipo, p.id, p.descricao titulo, p.data_vencimento::text quando, app.cnj_formatar(pr.numero_cnj) processo, p.processo_id
            from app.prazos p join app.processos pr on pr.id = p.processo_id
           where p.status = 'aberto' and p.responsavel_id = app.usuario_atual() and p.data_vencimento <= current_date + $1::int
          union all
          select 'tarefa', t.id, t.titulo, t.data_interna::date::text, app.cnj_formatar(pr.numero_cnj), t.processo_id
            from app.tarefas t left join app.processos pr on pr.id = t.processo_id
           where t.status <> 'concluida' and t.responsavel_id = app.usuario_atual()
             and t.data_interna is not null and t.data_interna::date <= current_date + $1::int
          union all
          select 'compromisso', e.id, e.titulo, (e.inicio at time zone 'America/Sao_Paulo')::date::text, app.cnj_formatar(pr.numero_cnj), e.processo_id
            from app.eventos e
            left join app.processos pr on pr.id = e.processo_id
            join app.evento_participantes ep on ep.evento_id = e.id and ep.usuario_id = app.usuario_atual()
           where e.cancelado_em is null and e.inicio::date between current_date and current_date + $1::int
          order by quando limit 60`,
    fonte: { tipo: null, rotulo: 'titulo' },
  },
  {
    nome: 'processos_parados',
    descricao: 'Processos ativos sem andamento novo há mais de N dias (padrão 60).',
    args: [{ nome: 'dias', tipo: 'dias', padrao: 60 }],
    sql: `select pr.id, app.cnj_formatar(pr.numero_cnj) processo, pr.classe, u.nome responsavel,
                 coalesce(max(a.data_hora)::date::text, 'sem andamento') ultimo_andamento,
                 (current_date - coalesce(max(a.data_hora)::date, pr.criado_em::date)) dias_parado
            from app.processos pr
            left join app.andamentos a on a.processo_id = pr.id
            left join app.usuarios u on u.id = pr.responsavel_id
           where pr.status = 'ativo'
           group by pr.id, pr.numero_cnj, pr.classe, u.nome, pr.criado_em
          having (current_date - coalesce(max(a.data_hora)::date, pr.criado_em::date)) > $1::int
           order by 6 desc limit 50`,
    fonte: { tipo: 'processo', id: 'id', rotulo: 'processo' },
  },
  {
    nome: 'carteira_por_pessoa',
    descricao: 'Quantos processos ativos, prazos abertos e tarefas em aberto cada pessoa da equipe tem.',
    args: [],
    sql: `select u.nome pessoa,
                 (select count(*)::int from app.processos p where p.responsavel_id = u.id and p.status = 'ativo') processos,
                 (select count(*)::int from app.prazos p where p.responsavel_id = u.id and p.status = 'aberto') prazos,
                 (select count(*)::int from app.tarefas t where t.responsavel_id = u.id and t.status <> 'concluida') tarefas
            from app.usuarios u where u.ativo order by 2 desc limit 50`,
    fonte: { tipo: null, rotulo: 'pessoa' },
  },
  {
    nome: 'intimacoes_pendentes',
    descricao: 'Intimações capturadas que ainda não foram triadas.',
    args: [],
    sql: `select i.id, app.cnj_formatar(i.numero_cnj) processo, i.processo_id, i.tipo_comunicacao tipo,
                 i.data_disponibilizacao::text recebida_em, left(i.teor, 200) inicio_do_teor
            from app.intimacoes i where i.status in ('pendente', 'verificar')
           order by i.data_disponibilizacao limit 50`,
    fonte: { tipo: 'intimacao', id: 'id', rotulo: 'processo' },
  },
  {
    nome: 'agenda_do_dia',
    descricao: 'Compromissos do escritório numa data (padrão hoje): audiências, reuniões, perícias.',
    args: [{ nome: 'dias', tipo: 'dias', padrao: 0 }],
    sql: `select e.id, e.titulo, e.tipo::text tipo, to_char(e.inicio at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') quando,
                 e.modalidade::text modalidade, app.cnj_formatar(pr.numero_cnj) processo, e.processo_id
            from app.eventos e left join app.processos pr on pr.id = e.processo_id
           where e.cancelado_em is null
             and (e.inicio at time zone 'America/Sao_Paulo')::date = current_date + $1::int
           order by e.inicio limit 50`,
    fonte: { tipo: 'evento', id: 'id', rotulo: 'titulo' },
  },
  {
    nome: 'processo_pelo_numero',
    descricao: 'A situação de um processo pelo número (ou por parte do número): partes, fase, responsável, prazos abertos.',
    args: [{ nome: 'texto', tipo: 'texto' }],
    sql: `select pr.id, app.cnj_formatar(pr.numero_cnj) processo, pr.classe, pr.assunto, pr.orgao_julgador vara,
                 pr.status::text situacao, pr.fase, u.nome responsavel,
                 (select count(*)::int from app.prazos p where p.processo_id = pr.id and p.status = 'aberto') prazos_abertos,
                 (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente) cliente
            from app.processos pr left join app.usuarios u on u.id = pr.responsavel_id
           where regexp_replace(pr.numero_cnj, '\\D', '', 'g') like '%' || regexp_replace($1, '\\D', '', 'g') || '%'
           limit 10`,
    fonte: { tipo: 'processo', id: 'id', rotulo: 'processo' },
  },
  {
    nome: 'processos_do_cliente',
    descricao: 'Os processos de um cliente, pelo nome (ou parte do nome).',
    args: [{ nome: 'texto', tipo: 'texto' }],
    sql: `select pr.id, app.cnj_formatar(pr.numero_cnj) processo, pr.classe, pr.status::text situacao, pr.fase,
                 pe.nome cliente, u.nome responsavel
            from app.processos pr
            join app.processo_partes pp on pp.processo_id = pr.id and pp.eh_cliente
            left join app.pessoas pe on pe.id = pp.pessoa_id
            left join app.usuarios u on u.id = pr.responsavel_id
           where app.sem_acento(coalesce(pe.nome, pp.nome)) like '%' || app.sem_acento($1) || '%'
           order by pr.status, pr.criado_em desc limit 50`,
    fonte: { tipo: 'processo', id: 'id', rotulo: 'processo' },
  },
  {
    nome: 'a_receber',
    descricao: 'Contas a receber em aberto e vencidas, com o cliente e o valor.',
    args: [],
    financeiro: true,
    sql: `select l.id, l.descricao, pe.nome cliente, l.valor::text valor, l.vencimento::text vencimento,
                 (current_date - l.vencimento) dias_vencido
            from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id
           where l.natureza = 'receita' and l.pago_em is null and l.cancelado_em is null
           order by l.vencimento limit 50`,
    fonte: { tipo: 'lancamento', id: 'id', rotulo: 'descricao' },
  },
  {
    nome: 'resultado_do_mes',
    descricao: 'Receita recebida, despesa paga e saldo de um mês (0 = este mês, 1 = o mês passado).',
    args: [{ nome: 'mes', tipo: 'mes', padrao: 0 }],
    financeiro: true,
    sql: `select to_char(date_trunc('month', current_date) - make_interval(months => $1::int), 'MM/YYYY') mes,
                 coalesce(sum(valor_pago) filter (where natureza = 'receita'), 0)::text recebido,
                 coalesce(sum(valor_pago) filter (where natureza = 'despesa'), 0)::text pago,
                 (coalesce(sum(valor_pago) filter (where natureza = 'receita'), 0)
                  - coalesce(sum(valor_pago) filter (where natureza = 'despesa'), 0))::text saldo
            from app.lancamentos
           where pago_em >= date_trunc('month', current_date) - make_interval(months => $1::int)
             and pago_em < date_trunc('month', current_date) - make_interval(months => $1::int - 1)`,
    fonte: { tipo: null, rotulo: 'mes' },
  },
  {
    nome: 'atendimento_sem_resposta',
    descricao: 'Conversas da caixa de atendimento que estão esperando resposta do escritório.',
    args: [],
    sql: `select cv.id, pe.nome pessoa, cv.canal, cv.assunto, u.nome atendente,
                 (extract(epoch from now() - coalesce(cv.primeira_em, cv.criado_em)) / 60)::int esperando_min
            from app.conversas cv join app.pessoas pe on pe.id = cv.pessoa_id
            left join app.usuarios u on u.id = cv.atendente_id
           where cv.estado = 'aberta' order by cv.primeira_em nulls last limit 50`,
    fonte: { tipo: 'conversa', id: 'id', rotulo: 'pessoa' },
  },
];

export const consultaPorNome = (nome: string) => CONSULTAS.find((c) => c.nome === nome);

/** O catálogo em texto, para a IA escolher. Só nome, o que responde e os argumentos. */
export function catalogoEmTexto(verFinanceiro: boolean): string {
  return CONSULTAS.filter((c) => verFinanceiro || !c.financeiro)
    .map((c) => `- ${c.nome}(${c.args.map((a) => a.nome).join(', ') || 'sem argumentos'}): ${c.descricao}`)
    .join('\n');
}

export interface Escolha { consulta: string; argumentos: Record<string, string | number> }

/**
 * Lê a escolha da IA (um JSON) e valida contra o catálogo. Devolve null quando não dá para
 * responder com os dados do escritório — e aí o copiloto diz isso, em vez de inventar.
 */
export function lerEscolha(resposta: string, verFinanceiro: boolean): Escolha | null {
  const bruto = resposta.replace(/^[^{]*/, '').replace(/[^}]*$/, '');
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(bruto || '{}') as Record<string, unknown>;
  } catch {
    return null;
  }
  const nome = typeof json.consulta === 'string' ? json.consulta.trim() : '';
  const c = consultaPorNome(nome);
  if (!c || (c.financeiro && !verFinanceiro)) return null;
  const dados = (json.argumentos ?? {}) as Record<string, unknown>;
  const argumentos: Record<string, string | number> = {};
  for (const a of c.args) {
    const v = dados[a.nome];
    if (a.tipo === 'dias' || a.tipo === 'mes') {
      const n = Number(v ?? a.padrao ?? 0);
      argumentos[a.nome] = Number.isFinite(n) ? Math.max(0, Math.min(a.tipo === 'mes' ? 24 : 365, Math.trunc(n))) : Number(a.padrao ?? 0);
    } else {
      const t = typeof v === 'string' ? v.trim().slice(0, 120) : String(a.padrao ?? '');
      if (a.tipo === 'texto' && !t) return null;      // a consulta não faz sentido sem o texto
      argumentos[a.nome] = t;
    }
  }
  return { consulta: c.nome, argumentos };
}

/** Os valores na ordem dos `$n` da consulta. */
export const valoresDa = (c: Consulta, argumentos: Record<string, string | number>) =>
  c.args.map((a) => argumentos[a.nome] ?? a.padrao ?? '');

/** As fontes clicáveis de cada linha (backlog 325): o que a pessoa abre para conferir. */
export function fontesDas(c: Consulta, linhas: Record<string, unknown>[]): { tipo: string; id: string; rotulo: string }[] {
  if (!c.fonte.tipo && !linhas.some((l) => 'tipo' in l && 'id' in l)) return [];
  const fontes: { tipo: string; id: string; rotulo: string }[] = [];
  for (const l of linhas.slice(0, 20)) {
    const tipo = c.fonte.tipo ?? (typeof l.tipo === 'string' ? l.tipo : null);
    const id = c.fonte.id ? l[c.fonte.id] : l.id;
    if (!tipo || typeof id !== 'string') continue;
    const rotulo = String(l[c.fonte.rotulo] ?? l.titulo ?? l.processo ?? id);
    fontes.push({ tipo, id, rotulo: rotulo.slice(0, 120) });
  }
  return fontes;
}

/** As linhas em texto para a IA escrever a resposta: sem ids, que não dizem nada a ela. */
export function linhasEmTexto(linhas: Record<string, unknown>[]): string {
  if (!linhas.length) return '(a consulta não trouxe nenhuma linha)';
  const campos = Object.keys(linhas[0]!).filter((k) => !k.endsWith('_id') && k !== 'id');
  return [campos.join(' | '), ...linhas.slice(0, 50).map((l) => campos.map((k) => String(l[k] ?? '—')).join(' | '))].join('\n');
}
