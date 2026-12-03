import { createHash, createHmac } from 'node:crypto';
import { request as http, type IncomingMessage } from 'node:http';
import { request as https } from 'node:https';
import type { Readable } from 'node:stream';

// Cliente S3 mínimo (assinatura AWS Signature V4), sem o SDK da AWS para não pesar no instalador.
// Serve para AWS S3 e compatíveis (Backblaze B2, Cloudflare R2, Wasabi, MinIO). Usado pela cópia
// externa do backup (backlog 121) e pelos anexos na nuvem (backlog 125).

export interface ConfigS3 {
  /** Ex.: https://s3.sa-east-1.amazonaws.com, https://<conta>.r2.cloudflarestorage.com */
  endpoint: string;
  regiao: string;
  bucket: string;
  /** Pasta dentro do bucket (opcional), ex.: "sciadv/". */
  prefixo?: string;
  chaveAcesso: string;
  segredo: string;
}

export class ErroS3 extends Error {
  constructor(mensagem: string, readonly status: number) {
    super(mensagem);
  }
}

const sha256 = (d: string | Buffer) => createHash('sha256').update(d).digest('hex');
const hmac = (k: Buffer | string, d: string) => createHmac('sha256', k).update(d).digest();
/** RFC 3986: só letras, números e -_.~ ficam como estão. */
const codificar = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export interface PedidoAssinavel {
  metodo: string;
  host: string;
  caminho: string; // já codificado
  query: Record<string, string>;
  cabecalhos: Record<string, string>; // nomes em minúsculas, sem host
  hashCorpo: string;
}

/** Assinatura V4 (exportada para os testes com os exemplos da documentação da AWS). */
export function assinarV4(p: PedidoAssinavel, cred: { chaveAcesso: string; segredo: string; regiao: string; servico?: string }, data: Date) {
  const servico = cred.servico ?? 's3';
  const amzData = data.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = amzData.slice(0, 8);
  const cab: Record<string, string> = { ...p.cabecalhos, host: p.host, 'x-amz-date': amzData };
  const nomes = Object.keys(cab).map((n) => n.toLowerCase()).sort();
  const canonCab = nomes.map((n) => `${n}:${String(cab[n]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const assinados = nomes.join(';');
  const canonQuery = Object.keys(p.query).sort().map((k) => `${codificar(k)}=${codificar(p.query[k]!)}`).join('&');
  const canonico = [p.metodo, p.caminho, canonQuery, canonCab, assinados, p.hashCorpo].join('\n');
  const escopo = `${dia}/${cred.regiao}/${servico}/aws4_request`;
  const paraAssinar = ['AWS4-HMAC-SHA256', amzData, escopo, sha256(canonico)].join('\n');
  const chave = hmac(hmac(hmac(hmac(`AWS4${cred.segredo}`, dia), cred.regiao), servico), 'aws4_request');
  const assinatura = createHmac('sha256', chave).update(paraAssinar).digest('hex');
  return {
    cabecalhos: { ...cab, authorization: `AWS4-HMAC-SHA256 Credential=${cred.chaveAcesso}/${escopo}, SignedHeaders=${assinados}, Signature=${assinatura}` },
    assinatura,
  };
}

interface Resposta { status: number; cabecalhos: IncomingMessage['headers']; corpo: IncomingMessage }

export class S3 {
  private readonly base: URL;
  private readonly virtual: boolean;

  constructor(private readonly cfg: ConfigS3) {
    this.base = new URL(cfg.endpoint);
    // AWS: endereço com o bucket no nome do servidor; demais (R2, B2, MinIO): bucket no caminho.
    this.virtual = /(^|\.)amazonaws\.com$/.test(this.base.hostname);
  }

  private chaveCompleta(chave: string) {
    const prefixo = (this.cfg.prefixo ?? '').replace(/^\/+/, '');
    return `${prefixo && !prefixo.endsWith('/') ? `${prefixo}/` : prefixo}${chave}`;
  }

  private pedir(metodo: string, chave: string | null, o: { query?: Record<string, string>; corpo?: Buffer | Readable; tamanho?: number; tipo?: string } = {}): Promise<Resposta> {
    const host = this.virtual ? `${this.cfg.bucket}.${this.base.host}` : this.base.host;
    const partes = this.virtual ? [] : [this.cfg.bucket];
    if (chave !== null) partes.push(...this.chaveCompleta(chave).split('/'));
    const basePath = this.base.pathname.replace(/\/+$/, '');
    const caminho = `${basePath}/${partes.map(codificar).join('/')}`;
    const query = o.query ?? {};
    const corpoBuffer = Buffer.isBuffer(o.corpo) ? o.corpo : null;
    const cabecalhos: Record<string, string> = {
      'x-amz-content-sha256': corpoBuffer ? sha256(corpoBuffer) : o.corpo ? 'UNSIGNED-PAYLOAD' : sha256(''),
    };
    if (o.corpo) cabecalhos['content-length'] = String(corpoBuffer ? corpoBuffer.length : o.tamanho ?? 0);
    if (o.tipo) cabecalhos['content-type'] = o.tipo;
    const { cabecalhos: assinados } = assinarV4(
      { metodo, host, caminho, query, cabecalhos, hashCorpo: cabecalhos['x-amz-content-sha256']! },
      { chaveAcesso: this.cfg.chaveAcesso, segredo: this.cfg.segredo, regiao: this.cfg.regiao }, new Date());
    const qs = Object.keys(query).sort().map((k) => `${codificar(k)}=${codificar(query[k]!)}`).join('&');
    const fazer = this.base.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      const req = fazer({
        method: metodo, protocol: this.base.protocol, hostname: this.virtual ? host : this.base.hostname, port: this.base.port || undefined,
        path: `${caminho}${qs ? `?${qs}` : ''}`, headers: assinados, timeout: 120_000,
      }, (res) => resolve({ status: res.statusCode ?? 0, cabecalhos: res.headers, corpo: res }));
      req.on('timeout', () => req.destroy(new Error('O armazenamento S3 demorou demais para responder.')));
      req.on('error', (e) => reject(new Error(`Não foi possível falar com o armazenamento S3 (${this.base.host}): ${e.message}`)));
      if (!o.corpo) req.end();
      else if (corpoBuffer) req.end(corpoBuffer);
      else (o.corpo as Readable).on('error', (e) => req.destroy(e)).pipe(req);
    });
  }

  private static async texto(r: Resposta) {
    const partes: Buffer[] = [];
    for await (const p of r.corpo) partes.push(p as Buffer);
    return Buffer.concat(partes).toString('utf8');
  }

  private static async falhar(r: Resposta, oQue: string): Promise<never> {
    const xml = await S3.texto(r).catch(() => '');
    const codigo = /<Code>([^<]+)<\/Code>/.exec(xml)?.[1];
    const motivo: Record<string, string> = {
      InvalidAccessKeyId: 'chave de acesso inválida', SignatureDoesNotMatch: 'segredo da chave de acesso incorreto',
      NoSuchBucket: 'o bucket não existe', AccessDenied: 'acesso negado (confira as permissões da chave)',
    };
    throw new ErroS3(`Falha ao ${oQue} no S3: ${codigo ? motivo[codigo] ?? codigo : `HTTP ${r.status}`}.`, r.status);
  }

  async enviar(chave: string, corpo: Buffer | Readable, tamanho?: number, tipo = 'application/octet-stream'): Promise<void> {
    const r = await this.pedir('PUT', chave, { corpo, tamanho, tipo });
    if (r.status >= 300) await S3.falhar(r, 'enviar');
    r.corpo.resume();
  }

  /** Baixa um objeto em fluxo; null se não existe. */
  async baixar(chave: string): Promise<Readable | null> {
    const r = await this.pedir('GET', chave);
    if (r.status === 404) { r.corpo.resume(); return null; }
    if (r.status >= 300) await S3.falhar(r, 'baixar');
    return r.corpo;
  }

  async baixarBuffer(chave: string): Promise<Buffer | null> {
    const fluxo = await this.baixar(chave);
    if (!fluxo) return null;
    const partes: Buffer[] = [];
    for await (const p of fluxo) partes.push(p as Buffer);
    return Buffer.concat(partes);
  }

  async apagar(chave: string): Promise<void> {
    const r = await this.pedir('DELETE', chave);
    if (r.status >= 300 && r.status !== 404) await S3.falhar(r, 'apagar');
    r.corpo.resume();
  }

  /** Lista os objetos com o prefixo (relativo ao prefixo da configuração). */
  async listar(prefixo = ''): Promise<{ chave: string; tamanho: number; em: string }[]> {
    const base = this.chaveCompleta('');
    const itens: { chave: string; tamanho: number; em: string }[] = [];
    let token: string | undefined;
    do {
      const query: Record<string, string> = { 'list-type': '2', prefix: `${base}${prefixo}` };
      if (token) query['continuation-token'] = token;
      const r = await this.pedir('GET', null, { query });
      if (r.status >= 300) await S3.falhar(r, 'listar');
      const xml = await S3.texto(r);
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const chave = /<Key>([^<]*)<\/Key>/.exec(m[1]!)?.[1] ?? '';
        itens.push({
          chave: desescapar(chave).slice(base.length),
          tamanho: Number(/<Size>(\d+)<\/Size>/.exec(m[1]!)?.[1] ?? 0),
          em: /<LastModified>([^<]+)<\/LastModified>/.exec(m[1]!)?.[1] ?? '',
        });
      }
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? desescapar(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '') || undefined : undefined;
    } while (token);
    return itens;
  }
}

const desescapar = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
