import { inflateRawSync } from 'node:zlib';

// Texto de dentro dos documentos, para a busca (backlog 78): PDF com texto, Word (.docx), ODT e texto puro.
// PDF digitalizado (só imagem) fica como "sem_texto": precisaria de OCR.

export type ResultadoTexto = { status: 'extraido' | 'sem_texto' | 'nao_suportado' | 'erro'; texto: string | null };

const LIMITE_TEXTO = 1_000_000;

/** Até onde um zip pode crescer ao ser aberto. Ver o comentário de `lerZip`. */
export const LIMITE_ZIP_POR_ARQUIVO = 50 * 1024 * 1024;
export const LIMITE_ZIP_TOTAL = 500 * 1024 * 1024;

/** O zip pede para crescer mais do que o permitido; quem chama transforma em recusa para a tela. */
export class ErroZipGrande extends Error {}

/**
 * Lê as entradas de um zip (docx/odt, ou o pacote de documentos da importação) pelo diretório
 * central.
 *
 * Os limites não são capricho. O que chega pela rede é o arquivo **compactado**, e o tamanho do
 * pedido é o que o servidor consegue barrar na porta — 70 MB, hoje. Um zip pode ter uma taxa de
 * compressão enorme: 70 MB de zeros viram muitos gigabytes ao abrir. Como abrir acontece antes de
 * qualquer conferência de quantidade ou de tamanho por arquivo, um único pedido derrubava o
 * processo da API — e, numa instalação com vários escritórios, derrubava para todos.
 *
 * Por isso cada entrada tem teto (o mesmo 50 MB que a importação já recusa por arquivo depois, de
 * modo que nada legítimo se perde) e o conjunto tem teto. O teto por entrada vai para o próprio
 * descompactador: ele para no meio em vez de alocar o todo e só então reclamar.
 */
export function lerZip(dados: Buffer, limites: { porArquivo?: number; total?: number } = {}): Map<string, Buffer> {
  const porArquivo = limites.porArquivo ?? LIMITE_ZIP_POR_ARQUIVO;
  const total = limites.total ?? LIMITE_ZIP_TOTAL;
  let somado = 0;
  const arquivos = new Map<string, Buffer>();
  let fim = -1;
  for (let i = dados.length - 22; i >= Math.max(0, dados.length - 66_000); i--) {
    if (dados.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error('zip inválido');
  const entradas = dados.readUInt16LE(fim + 10);
  let p = dados.readUInt32LE(fim + 16);
  for (let n = 0; n < entradas; n++) {
    if (dados.readUInt32LE(p) !== 0x02014b50) throw new Error('zip inválido');
    const metodo = dados.readUInt16LE(p + 10);
    const tamComprimido = dados.readUInt32LE(p + 20);
    const tamNome = dados.readUInt16LE(p + 28);
    const tamExtra = dados.readUInt16LE(p + 30);
    const tamComentario = dados.readUInt16LE(p + 32);
    const offsetLocal = dados.readUInt32LE(p + 42);
    const tamDeclarado = dados.readUInt32LE(p + 24);
    const nome = dados.subarray(p + 46, p + 46 + tamNome).toString('utf8');
    const inicio = offsetLocal + 30 + dados.readUInt16LE(offsetLocal + 26) + dados.readUInt16LE(offsetLocal + 28);
    const bruto = dados.subarray(inicio, inicio + tamComprimido);

    // O tamanho declarado no índice do zip é só uma dica, e pode estar mentindo: serve para recusar
    // de graça, antes de descompactar. Quem garante é o teto passado ao descompactador.
    if (tamDeclarado > porArquivo) {
      throw new ErroZipGrande(`O arquivo "${nome}" dentro do .zip passa de ${Math.floor(porArquivo / (1024 * 1024))} MB.`);
    }

    let conteudo: Buffer;
    if (metodo === 0) conteudo = bruto;
    else if (metodo === 8) {
      try {
        conteudo = inflateRawSync(bruto, { maxOutputLength: porArquivo });
      } catch (erro) {
        // O zlib recusa com ERR_BUFFER_TOO_LARGE quando passa do teto; qualquer outro erro é zip
        // corrompido de verdade e segue como antes.
        const codigo = (erro as { code?: string }).code;
        if (codigo === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength/i.test((erro as Error).message)) {
          throw new ErroZipGrande(`O arquivo "${nome}" dentro do .zip passa de ${Math.floor(porArquivo / (1024 * 1024))} MB ao ser aberto.`);
        }
        throw erro;
      }
    } else {
      p += 46 + tamNome + tamExtra + tamComentario;
      continue;
    }

    somado += conteudo.length;
    if (somado > total) {
      throw new ErroZipGrande(`O conteúdo do .zip passa de ${Math.floor(total / (1024 * 1024))} MB ao ser aberto. Separe em pacotes menores.`);
    }
    arquivos.set(nome, conteudo);
    p += 46 + tamNome + tamExtra + tamComentario;
  }
  return arquivos;
}

const entidades = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Texto de um XML de Word/ODT: cada parágrafo numa linha. */
function textoDoXml(xml: string): string {
  return entidades(xml
    .replace(/<w:tab\/>|<text:tab\/>/g, '\t')
    .replace(/<\/w:p>|<\/text:p>|<\/text:h>|<w:br\/>|<text:line-break\/>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const limpar = (t: string) => t.replace(/\u0000/g, '').replace(/[ \t]{2,}/g, ' ').trim().slice(0, LIMITE_TEXTO);

export async function extrairTexto(dados: Buffer, mime: string, nome: string): Promise<ResultadoTexto> {
  const ext = nome.toLowerCase().split('.').pop() ?? '';
  try {
    if (mime === 'application/pdf' || ext === 'pdf') {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(dados));
      const { text } = await extractText(pdf, { mergePages: true });
      const t = limpar(Array.isArray(text) ? text.join('\n') : text);
      return t.replace(/\s/g, '').length >= 20 ? { status: 'extraido', texto: t } : { status: 'sem_texto', texto: null };
    }
    if (ext === 'docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const xml = lerZip(dados).get('word/document.xml');
      if (!xml) return { status: 'erro', texto: null };
      const t = limpar(textoDoXml(xml.toString('utf8')));
      return t ? { status: 'extraido', texto: t } : { status: 'sem_texto', texto: null };
    }
    if (ext === 'odt' || mime === 'application/vnd.oasis.opendocument.text') {
      const xml = lerZip(dados).get('content.xml');
      if (!xml) return { status: 'erro', texto: null };
      const t = limpar(textoDoXml(xml.toString('utf8')));
      return t ? { status: 'extraido', texto: t } : { status: 'sem_texto', texto: null };
    }
    if (mime.startsWith('text/') || ['txt', 'csv', 'md', 'rtf', 'html', 'htm', 'xml'].includes(ext)) {
      let t = dados.toString('utf8');
      if (ext === 'rtf') t = t.replace(/\\[a-z]+-?\d* ?|[{}]/g, ' ');
      if (ext === 'html' || ext === 'htm' || ext === 'xml') t = entidades(t.replace(/<[^>]+>/g, ' '));
      t = limpar(t);
      return t ? { status: 'extraido', texto: t } : { status: 'sem_texto', texto: null };
    }
    return { status: 'nao_suportado', texto: null };
  } catch {
    return { status: 'erro', texto: null };
  }
}
