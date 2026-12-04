// Planilha .xlsx mínima (Office Open XML) sem dependências: um zip "store" com as partes do
// pacote. Basta para o Excel, o LibreOffice e o Google Planilhas abrirem com colunas e cabeçalho.

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(dados: Buffer): number {
  let c = 0xffffffff;
  for (const b of dados) c = TABELA_CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zip sem compressão (método 0). */
export function zip(arquivos: { nome: string; dados: Buffer }[]): Buffer {
  const partes: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const a of arquivos) {
    const nome = Buffer.from(a.nome, 'utf8');
    const crc = crc32(a.dados);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(a.dados.length, 18); local.writeUInt32LE(a.dados.length, 22); local.writeUInt16LE(nome.length, 26); local.writeUInt16LE(0, 28);
    partes.push(local, nome, a.dados);
    const cab = Buffer.alloc(46);
    cab.writeUInt32LE(0x02014b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(20, 6); cab.writeUInt16LE(0x0800, 8); cab.writeUInt16LE(0, 10);
    cab.writeUInt16LE(0, 12); cab.writeUInt16LE(0x21, 14); cab.writeUInt32LE(crc, 16); cab.writeUInt32LE(a.dados.length, 20);
    cab.writeUInt32LE(a.dados.length, 24); cab.writeUInt16LE(nome.length, 28); cab.writeUInt32LE(offset, 42);
    central.push(cab, nome);
    offset += 30 + nome.length + a.dados.length;
  }
  const tamCentral = central.reduce((s, b) => s + b.length, 0);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, ...central, fim]);
}

// Caracteres de controle não são aceitos em XML.
const CONTROLE = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f]', 'g');
const xml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(CONTROLE, '');

function coluna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export type Celula = string | number | null | undefined | { data: string | null } | { dinheiro: number | string | null };

export interface Aba { aba: string; titulo: string; colunas: { nome: string; largura?: number }[]; linhas: Celula[][] }

/** Gera o .xlsx de uma tabela (atalho para uma aba só). */
export function planilha(o: Aba): Buffer {
  return planilhas([o]);
}

/**
 * Gera o .xlsx com uma ou mais abas: em cada uma, título na linha 1, cabeçalho em negrito na linha 3,
 * dados abaixo. Datas ({ data: 'AAAA-MM-DD' }) e valores ({ dinheiro }) viram números formatados no Excel.
 */
export function planilhas(abas: Aba[]): Buffer {
  const celula = (v: Celula, ref: string, estiloTexto = 0): string => {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    if (typeof v === 'object' && 'data' in v) {
      if (!v.data) return '';
      const [a, m, d] = v.data.slice(0, 10).split('-').map(Number);
      const serial = (Date.UTC(a!, m! - 1, d!) - Date.UTC(1899, 11, 30)) / 86_400_000;
      return `<c r="${ref}" s="2"><v>${serial}</v></c>`;
    }
    if (typeof v === 'object' && 'dinheiro' in v) {
      const n = v.dinheiro === null ? NaN : Number(v.dinheiro);
      return Number.isFinite(n) ? `<c r="${ref}" s="3"><v>${n}</v></c>` : '';
    }
    return `<c r="${ref}" t="inlineStr"${estiloTexto ? ` s="${estiloTexto}"` : ''}><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
  };
  const folha = (o: Aba) => {
  const linhas = [
    `<row r="1">${celula(o.titulo, 'A1', 4)}</row>`,
    `<row r="3">${o.colunas.map((c, i) => celula(c.nome, `${coluna(i)}3`, 1)).join('')}</row>`,
    ...o.linhas.map((l, j) => `<row r="${j + 4}">${l.map((v, i) => celula(v, `${coluna(i)}${j + 4}`)).join('')}</row>`),
  ];
  const ultima = `${coluna(o.colunas.length - 1)}${o.linhas.length + 3}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${o.colunas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.largura ?? 18}" customWidth="1"/>`).join('')}</cols>
<sheetData>${linhas.join('')}</sheetData>
${o.linhas.length ? `<autoFilter ref="A3:${ultima}"/>` : ''}
</worksheet>`;
  };
  const estilos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`;
  const nomes = abas.map((o) => xml(o.aba.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)));
  const filtros = abas.map((o, i) => (o.linhas.length
    ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${nomes[i]!.replace(/'/g, "''")}'!$A$3:$${coluna(o.colunas.length - 1)}$${o.linhas.length + 3}</definedName>`
    : '')).join('');
  const filtro = filtros ? `<definedNames>${filtros}</definedNames>` : '';
  const arquivos: [string, string][] = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nomes.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filtro}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${abas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', estilos],
    ...abas.map((o, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, folha(o)]),
  ];
  return zip(arquivos.map(([nome, t]) => ({ nome, dados: Buffer.from(t, 'utf8') })));
}
