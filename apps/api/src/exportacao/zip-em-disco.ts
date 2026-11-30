import { closeSync, openSync, writeSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

// ZIP gravado direto em arquivo, entrada por entrada, sem montar tudo na memória (exportação com
// todos os documentos do escritório). Comprime com deflate; até 4 GB no total (sem ZIP64).

const TABELA = (() => {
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
  for (const b of dados) c = TABELA[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const LIMITE = 0xfffffff0;
// Caracteres que o Windows não aceita em nome de arquivo (inclui os de controle).
const PROIBIDOS = new RegExp('[<>:"|?*\u0000-\u001f]', 'g');

export class ZipEmDisco {
  private readonly fd: number;
  private offset = 0;
  private readonly central: Buffer[] = [];
  private readonly nomes = new Set<string>();
  private total = 0;

  constructor(caminho: string) {
    this.fd = openSync(caminho, 'w');
  }

  private escrever(b: Buffer) {
    writeSync(this.fd, b);
    this.offset += b.length;
    if (this.offset > LIMITE) throw new Error('A exportação passou de 4 GB. Exporte por cliente.');
  }

  /** Nome único dentro do zip (repete com " (2)" se precisar). */
  private nomeUnico(nome: string): string {
    const limpo = nome.replace(/\\/g, '/').replace(PROIBIDOS, '_').replace(/^\/+/, '');
    if (!this.nomes.has(limpo)) { this.nomes.add(limpo); return limpo; }
    const ponto = limpo.lastIndexOf('.');
    for (let i = 2; ; i++) {
      const outro = ponto > limpo.lastIndexOf('/') ? `${limpo.slice(0, ponto)} (${i})${limpo.slice(ponto)}` : `${limpo} (${i})`;
      if (!this.nomes.has(outro)) { this.nomes.add(outro); return outro; }
    }
  }

  adicionar(nomeDesejado: string, dados: Buffer, data = new Date()) {
    const nome = Buffer.from(this.nomeUnico(nomeDesejado), 'utf8');
    const comprimido = deflateRawSync(dados);
    const usarDeflate = comprimido.length < dados.length;
    const corpo = usarDeflate ? comprimido : dados;
    const crc = crc32(dados);
    const hora = (data.getHours() << 11) | (data.getMinutes() << 5) | Math.floor(data.getSeconds() / 2);
    const dia = ((data.getFullYear() - 1980) << 9) | ((data.getMonth() + 1) << 5) | data.getDate();
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(usarDeflate ? 8 : 0, 8); local.writeUInt16LE(hora, 10); local.writeUInt16LE(dia, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(corpo.length, 18); local.writeUInt32LE(dados.length, 22);
    local.writeUInt16LE(nome.length, 26); local.writeUInt16LE(0, 28);
    const inicio = this.offset;
    this.escrever(local); this.escrever(nome); this.escrever(corpo);
    const cab = Buffer.alloc(46);
    cab.writeUInt32LE(0x02014b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(20, 6); cab.writeUInt16LE(0x0800, 8);
    cab.writeUInt16LE(usarDeflate ? 8 : 0, 10); cab.writeUInt16LE(hora, 12); cab.writeUInt16LE(dia, 14);
    cab.writeUInt32LE(crc, 16); cab.writeUInt32LE(corpo.length, 20); cab.writeUInt32LE(dados.length, 24);
    cab.writeUInt16LE(nome.length, 28); cab.writeUInt32LE(inicio, 42);
    this.central.push(cab, nome);
    this.total++;
  }

  fechar() {
    const inicio = this.offset;
    for (const b of this.central) this.escrever(b);
    const tamanho = this.offset - inicio;
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(Math.min(this.total, 0xffff), 8); fim.writeUInt16LE(Math.min(this.total, 0xffff), 10);
    fim.writeUInt32LE(tamanho, 12); fim.writeUInt32LE(inicio, 16);
    this.escrever(fim);
    closeSync(this.fd);
  }
}
