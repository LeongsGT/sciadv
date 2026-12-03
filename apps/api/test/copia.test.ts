// Unidades da cópia externa (backlog 121) e do S3 (125): assinatura V4 com os exemplos da
// documentação da AWS e o formato cifrado da cópia (em fluxo e em memória).
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vitest';
import { abrirIndice, cifradorCopia, cifrarCopia, decifradorCopia, decifrarCopia, EXTRA_COPIA, novoIndice } from '../src/backups/formato-copia.js';
import { assinarV4 } from '../src/s3.js';

const credAws = { chaveAcesso: 'AKIAIOSFODNN7EXAMPLE', segredo: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', regiao: 'us-east-1' };
const vazio = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('assinatura V4 (exemplos da documentação do Amazon S3)', () => {
  it('GET de objeto com Range', () => {
    const { assinatura } = assinarV4({
      metodo: 'GET', host: 'examplebucket.s3.amazonaws.com', caminho: '/test.txt', query: {},
      cabecalhos: { range: 'bytes=0-9', 'x-amz-content-sha256': vazio }, hashCorpo: vazio,
    }, credAws, new Date('2013-05-24T00:00:00Z'));
    expect(assinatura).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });

  it('GET do bucket com consulta (max-keys e prefix)', () => {
    const { assinatura } = assinarV4({
      metodo: 'GET', host: 'examplebucket.s3.amazonaws.com', caminho: '/', query: { 'max-keys': '2', prefix: 'J' },
      cabecalhos: { 'x-amz-content-sha256': vazio }, hashCorpo: vazio,
    }, credAws, new Date('2013-05-24T00:00:00Z'));
    expect(assinatura).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
  });
});

const juntar = async (fonte: Readable) => {
  const partes: Buffer[] = [];
  for await (const p of fonte) partes.push(p as Buffer);
  return Buffer.concat(partes);
};

describe('formato da cópia', () => {
  it('a senha certa abre o índice; a errada não', async () => {
    const { indice, chave } = await novoIndice('senha-da-copia-123');
    expect((await abrirIndice(indice, 'senha-da-copia-123'))?.equals(chave)).toBe(true);
    expect(await abrirIndice(indice, 'outra-senha-qualquer')).toBeNull();
  });

  it('em fluxo: arquivo grande ida e volta, tamanho previsível, e qualquer alteração é percebida', async () => {
    const chave = randomBytes(32);
    const original = randomBytes(3 * 1024 * 1024 + 7);
    const cifrado = await juntar(Readable.from([original.subarray(0, 1000), original.subarray(1000)]).pipe(cifradorCopia(chave)));
    expect(cifrado.length).toBe(original.length + EXTRA_COPIA);
    expect(cifrado.includes(original.subarray(0, 64))).toBe(false);
    // Em pedaços pequenos e desencontrados (como chega da rede).
    const pedacos = Array.from({ length: Math.ceil(cifrado.length / 7777) }, (_, i) => cifrado.subarray(i * 7777, (i + 1) * 7777));
    expect((await juntar(Readable.from(pedacos).pipe(decifradorCopia(chave)))).equals(original)).toBe(true);
    expect(decifrarCopia(chave, cifrado).equals(original)).toBe(true);

    const alterado = Buffer.from(cifrado);
    alterado[5000] = alterado[5000]! ^ 1;
    await expect(pipeline(Readable.from([alterado]), decifradorCopia(chave), async (f: AsyncIterable<Buffer>) => { for await (const _ of f) void _; }))
      .rejects.toThrow(/alterada ou senha errada/);
    expect(() => decifrarCopia(randomBytes(32), cifrado)).toThrow(/alterada ou senha errada/);
  });

  it('arquivo vazio e em memória', async () => {
    const chave = randomBytes(32);
    const vazioCifrado = await juntar(Readable.from([]).pipe(cifradorCopia(chave)));
    expect(vazioCifrado.length).toBe(EXTRA_COPIA);
    expect(decifrarCopia(chave, vazioCifrado).length).toBe(0);
    expect(decifrarCopia(chave, cifrarCopia(chave, Buffer.from('documento'))).toString()).toBe('documento');
  });
});
