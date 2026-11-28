// Conversão do HTML das comunicações do DJEN para texto legível.

const ENTIDADES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª', sect: '§', deg: '°',
  ccedil: 'ç', Ccedil: 'Ç', atilde: 'ã', Atilde: 'Ã', otilde: 'õ', Otilde: 'Õ', ntilde: 'ñ', Ntilde: 'Ñ',
  aacute: 'á', Aacute: 'Á', eacute: 'é', Eacute: 'É', iacute: 'í', Iacute: 'Í', oacute: 'ó', Oacute: 'Ó',
  uacute: 'ú', Uacute: 'Ú', acirc: 'â', Acirc: 'Â', ecirc: 'ê', Ecirc: 'Ê', ocirc: 'ô', Ocirc: 'Ô',
  agrave: 'à', Agrave: 'À', uuml: 'ü', Uuml: 'Ü', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·', bull: '•',
};

export function decodificarEntidades(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (inteira, nome: string) => {
    if (nome[0] === '#') {
      const n = nome[1] === 'x' || nome[1] === 'X' ? parseInt(nome.slice(2), 16) : parseInt(nome.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : inteira;
    }
    return ENTIDADES[nome] ?? inteira;
  });
}

export function htmlParaTexto(html: string): string {
  const semBlocos = html
    .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr|li|h\d|header|article|table)>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodificarEntidades(semBlocos)
    .split('\n')
    .map((linha) => linha.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

/** Número CNJ com 20 dígitos e dígito verificador correto, ou null. */
export function cnjValido(v: unknown): string | null {
  const n = typeof v === 'string' ? v.replace(/\D/g, '') : '';
  if (n.length !== 20) return null;
  const base = BigInt(n.slice(0, 7) + n.slice(9, 20) + '00');
  return 98n - (base % 97n) === BigInt(n.slice(7, 9)) ? n : null;
}
