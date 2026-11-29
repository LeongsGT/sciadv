import { zip } from '../relatorios/xlsx.js';

// Documento do Word (.docx) a partir do texto do modelo já preenchido, sem dependências.
// Marcação simples: "# Título" (centralizado, negrito), "## Subtítulo" (negrito), **negrito** no meio
// do texto, e o bloco de assinatura (linha de sublinhados e as linhas logo abaixo) centralizado.
// Formatação no padrão de peça: Times New Roman 12, entrelinha 1,5, margens 3/2/3/2 cm.

const CONTROLE = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f]', 'g');
const xml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(CONTROLE, '');

function runs(texto: string, negritoTudo = false): string {
  return texto.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((pedaco) => {
    const negrito = negritoTudo || /^\*\*[^*]+\*\*$/.test(pedaco);
    const t = negrito && !negritoTudo ? pedaco.slice(2, -2) : pedaco;
    return `<w:r>${negrito ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;
  }).join('');
}

const paragrafo = (conteudo: string, { alinhamento = 'both', tamanho, depois = 120 }: { alinhamento?: string; tamanho?: number; depois?: number } = {}) =>
  `<w:p><w:pPr><w:spacing w:after="${depois}" w:line="360" w:lineRule="auto"/><w:jc w:val="${alinhamento}"/>${tamanho ? `<w:rPr><w:sz w:val="${tamanho}"/></w:rPr>` : ''}</w:pPr>${conteudo}</w:p>`;

export function gerarDocx(texto: string, titulo: string): Buffer {
  const linhas = texto.replace(/\r\n/g, '\n').split('\n');
  const corpo: string[] = [];
  let assinatura = false;
  let vazias = 0;
  for (const bruta of linhas) {
    const linha = bruta.trimEnd();
    if (!linha.trim()) {
      assinatura = false;
      if (++vazias === 1) corpo.push(paragrafo('', { depois: 0 }));
      continue;
    }
    vazias = 0;
    if (/^_{5,}$/.test(linha.trim())) {
      assinatura = true;
      corpo.push(paragrafo(runs(linha.trim()), { alinhamento: 'center', depois: 0 }));
    } else if (linha.startsWith('# ')) {
      corpo.push(paragrafo(runs(linha.slice(2).trim(), true).replace(/<w:rPr><w:b\/><\/w:rPr>/g, '<w:rPr><w:b/><w:sz w:val="28"/></w:rPr>'), { alinhamento: 'center', depois: 240 }));
    } else if (linha.startsWith('## ')) {
      corpo.push(paragrafo(runs(linha.slice(3).trim(), true), { alinhamento: 'left' }));
    } else {
      corpo.push(paragrafo(runs(linha.trim()), { alinhamento: assinatura ? 'center' : 'both', depois: assinatura ? 0 : 120 }));
    }
  }
  const documento = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${corpo.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1701" w:right="1134" w:bottom="1134" w:left="1701" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const estilos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
  const partes: [string, string][] = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', estilos],
    ['word/document.xml', documento],
    ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(titulo)}</dc:title><dc:creator>SciAdv</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`],
  ];
  return zip(partes.map(([nome, t]) => ({ nome, dados: Buffer.from(t, 'utf8') })));
}
