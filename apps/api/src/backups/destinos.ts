import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { S3, type ConfigS3 } from '../s3.js';

/** Onde a cópia externa fica: uma pasta (sincronizada com a nuvem, HD externo, rede) ou um S3. */
export interface Destino {
  descricao: string;
  enviar(nome: string, corpo: Readable, tamanho: number): Promise<void>;
  enviarBuffer(nome: string, dados: Buffer): Promise<void>;
  baixar(nome: string): Promise<Readable | null>;
  baixarBuffer(nome: string): Promise<Buffer | null>;
  listar(prefixo: string): Promise<{ nome: string; tamanho: number; em: string }[]>;
  apagar(nome: string): Promise<void>;
}

export type ConfigDestino = { tipo: 'pasta'; pasta: string } | ({ tipo: 's3' } & ConfigS3);

class DestinoPasta implements Destino {
  constructor(private readonly raiz: string) {}

  get descricao() { return this.raiz; }

  private caminho(nome: string) {
    const c = normalize(join(this.raiz, nome));
    if (!c.startsWith(normalize(this.raiz))) throw new Error('Nome inválido na cópia externa.');
    return c;
  }

  private conferirRaiz() {
    if (!existsSync(this.raiz)) throw new Error(`A pasta ${this.raiz} não existe ou não está acessível (HD externo desconectado? pasta da rede fora do ar?).`);
  }

  async enviar(nome: string, corpo: Readable, _tamanho: number) {
    this.conferirRaiz();
    const destino = this.caminho(nome);
    mkdirSync(dirname(destino), { recursive: true });
    const tmp = `${destino}.parcial`;
    await pipeline(corpo, createWriteStream(tmp));
    renameSync(tmp, destino);
  }

  async enviarBuffer(nome: string, dados: Buffer) {
    this.conferirRaiz();
    const destino = this.caminho(nome);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(`${destino}.parcial`, dados);
    renameSync(`${destino}.parcial`, destino);
  }

  async baixar(nome: string) {
    const c = this.caminho(nome);
    return existsSync(c) ? createReadStream(c) : null;
  }

  async baixarBuffer(nome: string) {
    const c = this.caminho(nome);
    return existsSync(c) ? readFileSync(c) : null;
  }

  async listar(prefixo: string) {
    this.conferirRaiz();
    const itens: { nome: string; tamanho: number; em: string }[] = [];
    const andar = (pasta: string) => {
      if (!existsSync(pasta)) return;
      for (const e of readdirSync(pasta, { withFileTypes: true })) {
        const c = join(pasta, e.name);
        if (e.isDirectory()) andar(c);
        else if (!e.name.endsWith('.parcial')) {
          const s = statSync(c);
          itens.push({ nome: relative(this.raiz, c).split(sep).join('/'), tamanho: s.size, em: s.mtime.toISOString() });
        }
      }
    };
    const pastaPrefixo = prefixo.includes('/') ? prefixo.slice(0, prefixo.lastIndexOf('/')) : '';
    andar(join(this.raiz, pastaPrefixo));
    return itens.filter((i) => i.nome.startsWith(prefixo));
  }

  async apagar(nome: string) {
    rmSync(this.caminho(nome), { force: true });
  }
}

class DestinoS3 implements Destino {
  private readonly s3: S3;

  constructor(private readonly cfg: ConfigS3) {
    this.s3 = new S3(cfg);
  }

  get descricao() { return `s3://${this.cfg.bucket}/${this.cfg.prefixo ?? ''}`; }

  enviar(nome: string, corpo: Readable, tamanho: number) { return this.s3.enviar(nome, corpo, tamanho); }
  enviarBuffer(nome: string, dados: Buffer) { return this.s3.enviar(nome, dados); }
  baixar(nome: string) { return this.s3.baixar(nome); }
  baixarBuffer(nome: string) { return this.s3.baixarBuffer(nome); }
  async listar(prefixo: string) {
    return (await this.s3.listar(prefixo)).map((i) => ({ nome: i.chave, tamanho: i.tamanho, em: i.em }));
  }
  apagar(nome: string) { return this.s3.apagar(nome); }
}

export function abrirDestino(cfg: ConfigDestino): Destino {
  return cfg.tipo === 'pasta' ? new DestinoPasta(cfg.pasta) : new DestinoS3(cfg);
}
