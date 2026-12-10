// Importação de outros sistemas (backlog 200): planilhas exportadas do Astrea, ADVBOX, Projuris
// ou feitas à mão. Os títulos das colunas variam; cada tipo tem os nomes mais comuns. Sem banco:
// testado em equipe2.test.ts.

export type TipoImportacao = 'processos' | 'andamentos' | 'prazos' | 'financeiro';

export const SISTEMAS_ORIGEM = ['astrea', 'projuris', 'advbox', 'cpj', 'saj_adv', 'excel', 'outro'] as const;

const chave = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]/g, '');

const SINONIMOS: Record<TipoImportacao, Record<string, string[]>> = {
  processos: {
    numero: ['numero', 'numerodoprocesso', 'processo', 'numerocnj', 'cnj', 'nprocesso', 'numeroprocesso', 'numerounico', 'pasta'],
    cliente: ['cliente', 'clientes', 'nomedocliente', 'cliente1', 'cliente principal', 'parte', 'nossocliente'].map(chave),
    contraria: ['partecontraria', 'contraria', 'adverso', 'partesadversas', 'parteadversa', 'reu', 'contrario', 'outraparte'],
    area: ['area', 'areadodireito', 'ramo', 'materia', 'natureza'],
    responsavel: ['responsavel', 'advogado', 'advogadoresponsavel', 'emaildoresponsavel', 'responsavelemail'],
    valor: ['valordacausa', 'valor', 'valorcausa'],
    status: ['status', 'situacao', 'fase'],
    classe: ['classe', 'acao', 'tipodeacao', 'tipoacao'],
    vara: ['vara', 'orgao', 'orgaojulgador', 'juizo', 'comarcavara'],
    observacoes: ['observacoes', 'obs', 'observacao', 'anotacoes', 'descricao'],
  },
  prazos: {
    numero: ['numero', 'numerodoprocesso', 'processo', 'numerocnj', 'cnj', 'nprocesso'],
    descricao: ['descricao', 'prazo', 'tarefa', 'atividade', 'compromisso', 'titulo', 'assunto'],
    vencimento: ['vencimento', 'data', 'datafatal', 'prazofatal', 'datavencimento', 'datalimite', 'fatal'],
    responsavel: ['responsavel', 'advogado', 'executante', 'emaildoresponsavel'],
    observacoes: ['observacoes', 'obs', 'observacao'],
  },
  andamentos: {
    numero: ['numero', 'numerodoprocesso', 'processo', 'numerocnj', 'cnj', 'nprocesso'],
    data: ['data', 'datahora', 'datamovimentacao', 'dataandamento', 'movimentacaoem', 'publicacao'],
    descricao: ['descricao', 'andamento', 'movimentacao', 'historico', 'teor', 'texto', 'evento'],
  },
  financeiro: {
    tipo: ['tipo', 'natureza', 'receitaoudespesa', 'operacao', 'entradasaida'],
    descricao: ['descricao', 'historico', 'lancamento', 'titulo', 'referencia'],
    valor: ['valor', 'valortotal', 'valorr', 'montante'],
    vencimento: ['vencimento', 'datavencimento', 'data', 'datadevencimento'],
    pagoEm: ['pagoem', 'datapagamento', 'datadepagamento', 'pagamento', 'recebidoem', 'databaixa', 'liquidacao'],
    cliente: ['cliente', 'sacado', 'pagador', 'favorecido', 'pessoa', 'nome'],
    numero: ['processo', 'numerodoprocesso', 'numerocnj', 'cnj'],
    categoria: ['categoria', 'planodecontas', 'conta', 'centrodecusto'],
  },
};

const OBRIGATORIOS: Record<TipoImportacao, string[]> = {
  processos: ['numero'],
  andamentos: ['numero', 'data', 'descricao'],
  prazos: ['numero', 'descricao', 'vencimento'],
  financeiro: ['descricao', 'valor', 'vencimento'],
};

export const ROTULOS_IMPORTACAO: Record<string, string> = {
  numero: 'Número do processo', cliente: 'Cliente', contraria: 'Parte contrária', area: 'Área', responsavel: 'Responsável', valor: 'Valor',
  status: 'Situação', classe: 'Classe', vara: 'Vara', observacoes: 'Observações', descricao: 'Descrição', vencimento: 'Vencimento',
  data: 'Data', tipo: 'Receita ou despesa', pagoEm: 'Pago em', categoria: 'Categoria',
};

/**
 * Colunas reconhecidas pelo título ou ajustadas manualmente na tela (backlog 200 e 467–469).
 * `mapeamentoManual` recebe `{ [tituloDaColuna]: campoDestino }`.
 */
export function mapearColunas(cabecalho: string[], tipo: TipoImportacao, mapeamentoManual?: Record<string, string> | null) {
  const mapa = new Map(Object.entries(SINONIMOS[tipo]).flatMap(([campo, lista]) => lista.map((s) => [chave(s), campo] as const)));
  const camposValidos = new Set(Object.keys(SINONIMOS[tipo]));
  const usados = new Set<string>();
  const colunas = cabecalho.map((titulo, indice) => {
    const manual = mapeamentoManual?.[titulo];
    const candidato = manual && camposValidos.has(manual) ? manual : (mapa.get(chave(titulo)) ?? null);
    if (!candidato || usados.has(candidato)) return { indice, titulo, campo: null as string | null };
    usados.add(candidato);
    return { indice, titulo, campo: candidato };
  });
  const faltando = OBRIGATORIOS[tipo].filter((c) => !usados.has(c));
  return { colunas, faltando };
}

/** Gera CSV UTF-8 com BOM (RFC 4180) para portabilidade universal (backlog 476). */
export function gerarCsvDeLinhas(linhas: Record<string, unknown>[]): string {
  if (linhas.length === 0) return '\uFEFF';
  const colunas = [...new Set(linhas.flatMap((l) => Object.keys(l)))];
  const escaparCelula = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const txt = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/[",\r\n]/.test(txt)) return `"${txt.replace(/"/g, '""')}"`;
    return txt;
  };
  const linhasCsv = [
    colunas.map(escaparCelula).join(','),
    ...linhas.map((l) => colunas.map((c) => escaparCelula(l[c])).join(',')),
  ];
  return `\uFEFF${linhasCsv.join('\r\n')}\r\n`;
}

/** Número CNJ com os dígitos verificadores conferidos (20 dígitos, com ou sem pontuação). */
export function numeroCnj(v: string): string | null {
  const d = v.replace(/\D/g, '');
  if (d.length !== 20) return null;
  const n = d.slice(0, 7);
  const dv = d.slice(7, 9);
  const resto = d.slice(9);
  const calc = 98n - (BigInt(n + resto + '00') % 97n);
  return String(calc).padStart(2, '0') === dv ? d : null;
}

/** dd/mm/aaaa, dd/mm/aa, aaaa-mm-dd ou data do Excel já convertida. */
export function dataImportada(v: string): string | null {
  const t = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return valida(`${m[1]}-${m[2]}-${m[3]}`);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (!m) return null;
  const ano = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  return valida(`${ano}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`);
}
const valida = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
};

/** "R$ 1.234,56", "1234.56", "-150,00" (o sinal some: o tipo vem de outra coluna ou do próprio sinal). */
export function valorImportado(v: string): { valor: number; negativo: boolean } | null {
  const t = v.replace(/[R$\s]/g, '');
  if (!t) return null;
  const negativo = /^-|^\(.*\)$/.test(t);
  const limpo = t.replace(/[-()]/g, '');
  const n = Number(/,\d{1,2}$/.test(limpo) || (limpo.includes(',') && !limpo.includes('.')) ? limpo.replace(/\./g, '').replace(',', '.')
    : /^\d{1,3}(\.\d{3})+$/.test(limpo) ? limpo.replace(/\./g, '') : limpo.replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? { valor: Math.round(n * 100) / 100, negativo } : null;
}

const AREAS: [RegExp, string][] = [
  [/trabalh|reclamat/, 'trabalhista'], [/previd|inss|aposentad/, 'previdenciario'], [/tribut|fiscal/, 'tributario'],
  [/crim|penal/, 'criminal'], [/famil|divorc|alimentos|sucess|inventario/, 'familia'], [/consum/, 'consumidor'],
  [/administ|licita|servidor publico/, 'administrativo'], [/empres|societ|falenc|recupera/, 'empresarial'], [/civ|civel|indeniz|contrat/, 'civel'],
];
export function areaImportada(v: string): string | null {
  const t = v.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  if (!t.trim()) return null;
  return AREAS.find(([r]) => r.test(t))?.[1] ?? 'outra';
}

export function statusImportado(v: string): 'ativo' | 'suspenso' | 'arquivado' {
  const t = v.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  if (/arquiv|encerr|baixad|extint|finaliz|concluid|transitad/.test(t)) return 'arquivado';
  if (/suspen|sobrest/.test(t)) return 'suspenso';
  return 'ativo';
}

export function naturezaImportada(tipo: string, negativo: boolean): 'receita' | 'despesa' {
  const t = tipo.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  if (/despes|saida|pagar|debito|pagamento/.test(t)) return 'despesa';
  if (/receit|entrada|receber|credito|honorar/.test(t)) return 'receita';
  return negativo ? 'despesa' : 'receita';
}

const CATEGORIAS: [RegExp, string][] = [
  [/exito/, 'exito'], [/sucumb/, 'sucumbencia'], [/honorar/, 'honorarios'], [/reembols/, 'reembolso'], [/custa/, 'custas'], [/perici|perito/, 'pericia'],
  [/desloc|viagem|combust|uber|taxi/, 'deslocamento'], [/copia|cartorio|xerox/, 'copias'], [/aluguel|condomin/, 'aluguel'], [/salari|pro.?labore|folha/, 'salarios'],
  [/impost|simples|iss|darf|das\b/, 'impostos'], [/sistema|software|assinatura|internet/, 'sistemas'], [/tarifa|banco|bancari/, 'tarifas'],
];
export function categoriaImportada(v: string, natureza: 'receita' | 'despesa'): string {
  const t = v.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const achada = CATEGORIAS.find(([r]) => r.test(t))?.[1];
  const receitas = ['honorarios', 'exito', 'sucumbencia', 'reembolso'];
  if (achada && (natureza === 'receita') === receitas.includes(achada)) return achada;
  return natureza === 'receita' ? 'honorarios' : 'outros';
}
