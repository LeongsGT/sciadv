import { lerZip } from '../documentos/texto.js';

// Leitura da planilha de clientes (backlog 29): CSV (vírgula, ponto e vírgula ou tab; UTF-8 ou
// Windows-1252, como o Excel salva) e Excel .xlsx (primeira aba). Devolve as linhas como texto.

const chave = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]/g, '');

/** Cabeçalho da planilha → campo do cadastro. */
const SINONIMOS: Record<string, string[]> = {
  nome: ['nome', 'nomecompleto', 'cliente', 'razaosocial', 'nomerazaosocial', 'nomecliente'],
  documento: ['cpf', 'cnpj', 'cpfcnpj', 'documento', 'cpfoucnpj', 'doc'],
  email: ['email', 'mail', 'correioeletronico'],
  telefone: ['telefone', 'fone', 'tel', 'celular', 'telefone1', 'contato'],
  whatsapp: ['whatsapp', 'zap', 'wpp', 'whats'],
  nascimento: ['nascimento', 'datanascimento', 'datadenascimento', 'aniversario', 'dtnascimento', 'nasc'],
  rg: ['rg', 'identidade', 'carteiradeidentidade'],
  nacionalidade: ['nacionalidade'],
  estadoCivil: ['estadocivil'],
  profissao: ['profissao', 'ocupacao'],
  representante: ['representante', 'representantelegal', 'socioadministrador'],
  cep: ['cep'],
  logradouro: ['endereco', 'logradouro', 'rua', 'avenida'],
  numero: ['numero', 'n', 'no', 'num'],
  complemento: ['complemento', 'compl'],
  bairro: ['bairro'],
  cidade: ['cidade', 'municipio'],
  uf: ['uf', 'estado'],
  observacoes: ['observacoes', 'observacao', 'obs', 'anotacoes'],
};
const PARA_CAMPO = new Map(Object.entries(SINONIMOS).flatMap(([campo, lista]) => lista.map((s) => [s, campo] as const)));

export const ROTULOS: Record<string, string> = {
  nome: 'Nome', documento: 'CPF/CNPJ', email: 'E-mail', telefone: 'Telefone', whatsapp: 'WhatsApp', nascimento: 'Nascimento',
  rg: 'RG', nacionalidade: 'Nacionalidade', estadoCivil: 'Estado civil', profissao: 'Profissão', representante: 'Representante',
  cep: 'CEP', logradouro: 'Endereço', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', uf: 'UF',
  observacoes: 'Observações',
};

function lerCsv(texto: string): string[][] {
  const primeira = texto.split(/\r?\n/, 1)[0] ?? '';
  const sep = [';', '\t', ','].map((s) => [s, primeira.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const linhas: string[][] = [];
  let campo = '';
  let linha: string[] = [];
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]!;
    if (aspas) {
      if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') aspas = false;
      else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += ch;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.some((c) => c.trim()));
}

const entidades = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Data serial do Excel → AAAA-MM-DD. */
const dataExcel = (n: number) => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000).toISOString().slice(0, 10);

function lerXlsx(dados: Buffer): string[][] {
  const zip = lerZip(dados);
  const texto = (nome: string) => zip.get(nome)?.toString('utf8') ?? '';
  const comuns = [...texto('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => entidades([...m[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  // Primeira aba pelo workbook e pelos relacionamentos.
  const rid = /<sheet [^>]*r:id="([^"]+)"/.exec(texto('xl/workbook.xml'))?.[1];
  const alvo = rid ? new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="${rid}"`).exec(texto('xl/_rels/workbook.xml.rels')) : null;
  const caminho = alvo ? `xl/${(alvo[1] ?? alvo[2])!.replace(/^\/?xl\//, '')}` : 'xl/worksheets/sheet1.xml';
  // Estilos de data (para o nascimento salvo como número).
  const estilos = texto('xl/styles.xml');
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(estilos)?.[1] ?? '';
  const formatosData = new Set([14, 15, 16, 17, 22, ...[...estilos.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]+)"/g)]
    .filter((m) => /[dy]/i.test(m[2]!) && !/[h]/i.test(m[2]!)).map((m) => Number(m[1]))]);
  const estiloData = [...xfs.matchAll(/<xf [^>]*numFmtId="(\d+)"/g)].map((m) => formatosData.has(Number(m[1])));
  const linhas: string[][] = [];
  for (const row of texto(caminho).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const linha: string[] = [];
    for (const c of row[1]!.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]!;
      const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1] ?? '';
      const col = [...ref].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const tipo = /t="([^"]+)"/.exec(attrs)?.[1];
      const estilo = Number(/s="(\d+)"/.exec(attrs)?.[1] ?? -1);
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1];
      let valor = '';
      if (tipo === 's' && v !== undefined) valor = comuns[Number(v)] ?? '';
      else if (tipo === 'inlineStr') valor = entidades([...(c[2] ?? '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
      else if (v !== undefined) valor = estiloData[estilo] && /^\d+(\.\d+)?$/.test(v) ? dataExcel(Number(v)) : entidades(v);
      if (col >= 0) linha[col] = valor;
    }
    linhas.push(Array.from(linha, (x) => x ?? ''));
  }
  return linhas.filter((l) => l.some((c) => c && c.trim()));
}

export interface Planilha { colunas: { indice: number; titulo: string; campo: string | null }[]; linhas: Record<string, string>[] }

/** Lê o arquivo e mapeia as colunas pelo cabeçalho. */
/** A planilha como tabela de textos (.xlsx, primeira aba, ou .csv). Usada também na importação de outros sistemas. */
export function lerTabela(dados: Buffer, nome: string): string[][] {
  const ext = nome.toLowerCase().split('.').pop();
  if (ext === 'xlsx') return lerXlsx(dados);
  if (ext === 'csv' || ext === 'txt') {
    let t = dados.toString('utf8').replace(/^﻿/, '');
    if (t.includes('�')) t = dados.toString('latin1');
    return lerCsv(t);
  }
  throw new Error('Envie a planilha em .xlsx (Excel) ou .csv.');
}

export function lerPlanilha(dados: Buffer, nome: string): Planilha {
  const tabela = lerTabela(dados, nome);
  if (tabela.length < 2) throw new Error('A planilha precisa ter a linha de títulos e ao menos um cliente.');
  const usados = new Set<string>();
  const colunas = tabela[0]!.map((titulo, indice) => {
    const campo = PARA_CAMPO.get(chave(titulo)) ?? null;
    if (!campo || usados.has(campo)) return { indice, titulo, campo: null };
    usados.add(campo);
    return { indice, titulo, campo };
  });
  if (!usados.has('nome')) throw new Error('Não achei a coluna do nome. Dê à coluna o título "Nome".');
  const linhas = tabela.slice(1).map((l) => Object.fromEntries(colunas.filter((c) => c.campo).map((c) => [c.campo!, (l[c.indice] ?? '').trim()])));
  return { colunas, linhas };
}

/** dd/mm/aaaa → aaaa-mm-dd (o resto passa como está para a validação). */
export const dataBrParaIso = (v: string) => {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v.trim());
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : v.trim();
};
