// Leitura do teor da intimação para sugerir o próximo passo (backlog 47 e 48).
// É só sugestão: a pessoa confere o tipo, os dias e a data antes de salvar.

export interface SugestaoPrazo {
  tipoCodigo: string;
  quantidade: number | null;      // dias citados no texto; null = usar o padrão do tipo
  unidade: 'dias_uteis' | 'dias_corridos';
  trecho: string;
}
export interface SugestaoAudiencia {
  data: string;                   // AAAA-MM-DD
  hora: string | null;            // HH:MM
  titulo: string;
  virtual: boolean;
  trecho: string;
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const NUMEROS: Record<string, number> = {
  um: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  quinze: 15, vinte: 20, trinta: 30, quarenta: 40, sessenta: 60, noventa: 90,
};

/** Minúsculas, sem acento e com espaços normalizados (para casar padrões). */
export const normalizar = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

function trechoEm(original: string, norm: string, i: number, tamanho = 160): string {
  // As posições batem porque normalizar() só remove acentos (mesmo número de letras) e junta espaços.
  const inicio = Math.max(0, i - 40);
  void norm;
  return original.replace(/\s+/g, ' ').slice(inicio, inicio + tamanho).trim();
}

/** Contexto do processo: justiça do trabalho (J=5) e juizado mudam o recurso cabível. */
export interface ContextoIntimacao { trabalhista: boolean; juizado: boolean }

export function sugerirPrazo(teor: string, ctx: ContextoIntimacao): SugestaoPrazo | null {
  const t = normalizar(teor);
  // Dias citados: "prazo de 15 (quinze) dias", "no prazo de cinco dias úteis", "em 10 dias".
  const dias = /(?:prazo(?: comum)?(?: legal)? de|no prazo de|em|dentro de|por) (\d{1,3}|[a-z]+)(?: \([^)]{1,30}\))? (dias?|horas?)(?: (uteis|corridos))?/.exec(t);
  let quantidade: number | null = null;
  let unidade: SugestaoPrazo['unidade'] = 'dias_uteis';
  if (dias && dias[2]!.startsWith('dia')) {
    const n = /^\d+$/.test(dias[1]!) ? Number(dias[1]) : NUMEROS[dias[1]!] ?? null;
    if (n && n > 0 && n <= 365) quantidade = n;
    if (dias[3] === 'corridos') unidade = 'dias_corridos';
  }

  const regras: [RegExp, string | ((m: RegExpExecArray) => string)][] = [
    [/contrarrazo(?:es|ar)|contra-?arrazoar/, () => (ctx.trabalhista ? 'contrarrazoes_ro' : 'contrarrazoes_apelacao')],
    [/embargos de declaracao/, () => (ctx.trabalhista ? 'embargos_declaracao_trab' : 'embargos_declaracao')],
    [/replica|impugna(?:r|cao) a contestacao|manifest(?:ar|e)-?se? sobre a contestacao|sobre a contestacao/, 'replica'],
    [/apresent(?:ar|e) contestacao|contestar|ofere(?:cer|ca) contestacao|prazo para (?:a )?defesa|para responder/, 'contestacao'],
    [/art\.? 523|pagamento voluntario|pag(?:ar|ue) o debito|efetu(?:ar|e) o pagamento/, 'pagamento_voluntario'],
    [/sentenca|julgo (?:totalmente |parcialmente )?(?:im)?procedente|julgo extint/, () =>
      (ctx.trabalhista ? 'recurso_ordinario_trab' : ctx.juizado ? 'recurso_inominado' : 'apelacao')],
    [/acordao/, () => (ctx.trabalhista ? 'embargos_declaracao_trab' : 'recurso_especial')],
    [/manifest|diga a parte|digam as partes|ciencia as partes|vista as partes|especificar provas|especifiquem/, 'manifestacao'],
  ];
  for (const [re, tipo] of regras) {
    const m = re.exec(t);
    if (!m) continue;
    const codigo = typeof tipo === 'string' ? tipo : tipo(m);
    return { tipoCodigo: codigo, quantidade, unidade, trecho: trechoEm(teor, t, dias?.index ?? m.index) };
  }
  if (quantidade) return { tipoCodigo: 'manifestacao', quantidade, unidade, trecho: trechoEm(teor, t, dias!.index) };
  return null;
}

/** Audiência designada no teor: data (numérica ou por extenso), hora e se é virtual. */
export function sugerirAudiencia(teor: string): SugestaoAudiencia | null {
  const t = normalizar(teor);
  const ini = t.search(/audiencia|sessao de (?:conciliacao|mediacao)/);
  if (ini < 0) return null;
  const janela = t.slice(ini, ini + 400);
  let data: string | null = null;
  let resto = janela;
  const num = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(janela);
  const ext = /(\d{1,2}) de ([a-z]+) de (\d{4})/.exec(janela);
  const valida = (a: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(a, m - 1, d));
    return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
  };
  if (num && (!ext || num.index < ext.index)) {
    const ano = Number(num[3]!.length === 2 ? `20${num[3]}` : num[3]);
    data = valida(ano, Number(num[2]), Number(num[1]));
    resto = janela.slice(num.index);
  } else if (ext && MESES.includes(ext[2]!)) {
    data = valida(Number(ext[3]), MESES.indexOf(ext[2]!) + 1, Number(ext[1]));
    resto = janela.slice(ext.index);
  }
  if (!data) return null;
  const h = /(?:as|a partir das|horario:?) ?(\d{1,2})(?:h| ?horas?|:)(\d{2})?/.exec(resto) ?? /\b(\d{1,2})h(\d{2})?\b/.exec(resto) ?? /\b(\d{1,2}):(\d{2})\b/.exec(resto);
  const hora = h && Number(h[1]) < 24 && Number(h[2] ?? 0) < 60 ? `${h[1]!.padStart(2, '0')}:${(h[2] ?? '00').padStart(2, '0')}` : null;
  const tipo = /conciliacao|mediacao/.test(janela) ? 'Audiência de conciliação'
    : /instrucao e julgamento|instrucao/.test(janela) ? 'Audiência de instrução e julgamento'
      : /\buna\b/.test(janela) ? 'Audiência una' : /inicial/.test(janela) ? 'Audiência inicial' : 'Audiência';
  return {
    data, hora, titulo: tipo,
    virtual: /videoconferencia|virtual|telepresencial|teams|zoom|meet\.google|link de acesso|por video/.test(t),
    trecho: trechoEm(teor, t, ini, 220),
  };
}
