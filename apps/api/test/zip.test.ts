// Abrir um .zip não pode derrubar o servidor: o tamanho do pedido limita o compactado, não o que
// ele vira na memória. Ver o comentário de lerZip.
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ErroZipGrande, lerZip } from '../src/documentos/texto.js';

/** Monta um zip de uma entrada só, podendo mentir o tamanho descompactado no índice. */
function zipDeUmArquivo(nome: string, conteudo: Buffer, tamanhoDeclarado = conteudo.length): Buffer {
  const comprimido = deflateRawSync(conteudo);
  const nomeBuf = Buffer.from(nome, 'utf8');

  const local = Buffer.alloc(30 + nomeBuf.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8); // método: deflate
  local.writeUInt32LE(comprimido.length, 18);
  local.writeUInt32LE(tamanhoDeclarado, 22);
  local.writeUInt16LE(nomeBuf.length, 26);
  nomeBuf.copy(local, 30);

  const central = Buffer.alloc(46 + nomeBuf.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(comprimido.length, 20);
  central.writeUInt32LE(tamanhoDeclarado, 24);
  central.writeUInt16LE(nomeBuf.length, 28);
  central.writeUInt32LE(0, 42); // onde começa o cabeçalho local
  nomeBuf.copy(central, 46);

  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(1, 8);
  fim.writeUInt16LE(1, 10);
  fim.writeUInt32LE(central.length, 12);
  fim.writeUInt32LE(local.length + comprimido.length, 16);

  return Buffer.concat([local, comprimido, central, fim]);
}

describe('lerZip', () => {
  it('abre um zip comum', () => {
    const zip = zipDeUmArquivo('oi.txt', Buffer.from('bom dia, doutora'));
    expect(lerZip(zip).get('oi.txt')?.toString('utf8')).toBe('bom dia, doutora');
  });

  it('recusa a entrada que cresce além do teto, sem alocar o todo', () => {
    // 4 MB de zeros comprimem para alguns quilobytes: é a forma mais simples da bomba.
    const zip = zipDeUmArquivo('bomba.bin', Buffer.alloc(4 * 1024 * 1024));
    expect(() => lerZip(zip, { porArquivo: 1024 })).toThrow(ErroZipGrande);
    // E a mensagem fala em MB, para quem lê na tela entender o que fazer.
    expect(() => lerZip(zip, { porArquivo: 2 * 1024 * 1024 })).toThrow(/passa de 2 MB/);
  });

  it('recusa mesmo quando o índice do zip mente o tamanho', () => {
    // O tamanho declarado serve só para recusar de graça; quem garante é o teto do descompactador.
    const zip = zipDeUmArquivo('mentiroso.bin', Buffer.alloc(4 * 1024 * 1024), 10);
    expect(() => lerZip(zip, { porArquivo: 64 * 1024 })).toThrow(ErroZipGrande);
  });

  it('recusa pelo total, mesmo com cada entrada dentro do teto', () => {
    const zip = zipDeUmArquivo('medio.bin', Buffer.alloc(512 * 1024));
    expect(() => lerZip(zip, { porArquivo: 1024 * 1024, total: 64 * 1024 })).toThrow(/passa de 0 MB|Separe em pacotes menores/);
  });

  it('zip corrompido continua sendo zip inválido, e não "grande demais"', () => {
    expect(() => lerZip(Buffer.from('isto não é um zip'))).toThrow(/zip inválido/);
  });
});
