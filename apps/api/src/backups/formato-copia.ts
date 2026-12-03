import { createCipheriv, createDecipheriv, type DecipherGCM, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Transform, type TransformCallback } from 'node:stream';

// Formato da cópia externa do backup (backlog 121). Tudo o que sai do computador vai cifrado com
// uma chave derivada da SENHA DA CÓPIA, que o escritório anota e guarda fora do computador: sem
// ela, quem tiver acesso à pasta na nuvem ou ao S3 não lê nada; com ela, um computador novo
// restaura tudo (até os anexos, porque a chave dos anexos vai junto, cifrada).
//
// Arquivo cifrado: "SCIACOP1" + iv (12) + conteúdo (AES-256-GCM) + tag (16). Tamanho = original + 36.
// Na raiz do destino, sciadv-copia.json guarda o sal da senha e um verificador (HMAC).
// Este módulo não depende do Nest: o app de desktop também o usa (servidor reserva).

export const MAGICO_COPIA = Buffer.from('SCIACOP1');
export const EXTRA_COPIA = 8 + 12 + 16;
export const INDICE_COPIA = 'sciadv-copia.json';

export interface IndiceCopia { formato: 1; sal: string; verificador: string; criadoEm: string }

export function derivarChave(senha: string, sal: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(senha.normalize('NFC'), sal, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (erro, chave) => (erro ? reject(erro) : resolve(chave)));
  });
}

const verificadorDe = (chave: Buffer) => createHmac('sha256', chave).update('sciadv-copia').digest();

export async function novoIndice(senha: string): Promise<{ indice: IndiceCopia; chave: Buffer }> {
  const sal = randomBytes(16);
  const chave = await derivarChave(senha, sal);
  return { chave, indice: { formato: 1, sal: sal.toString('base64'), verificador: verificadorDe(chave).toString('base64'), criadoEm: new Date().toISOString() } };
}

/** Confere a senha com o índice do destino. Devolve a chave, ou null se a senha não confere. */
export async function abrirIndice(indice: IndiceCopia, senha: string): Promise<Buffer | null> {
  if (indice?.formato !== 1 || !indice.sal || !indice.verificador) throw new Error('O destino tem um sciadv-copia.json que não é do SciAdv.');
  const chave = await derivarChave(senha, Buffer.from(indice.sal, 'base64'));
  const esperado = Buffer.from(indice.verificador, 'base64');
  const calculado = verificadorDe(chave);
  return esperado.length === calculado.length && timingSafeEqual(esperado, calculado) ? chave : null;
}

/** Cifra em fluxo (para arquivos grandes, sem carregar tudo na memória). */
export function cifradorCopia(chave: Buffer): Transform {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave, iv);
  let inicio = true;
  return new Transform({
    transform(pedaco: Buffer, _enc, feito: TransformCallback) {
      if (inicio) { this.push(Buffer.concat([MAGICO_COPIA, iv])); inicio = false; }
      feito(null, c.update(pedaco));
    },
    flush(feito: TransformCallback) {
      if (inicio) this.push(Buffer.concat([MAGICO_COPIA, iv]));
      this.push(c.final());
      feito(null, c.getAuthTag());
    },
  });
}

/** Decifra em fluxo. Falha (no fim) se a senha estiver errada ou o arquivo tiver sido alterado. */
export function decifradorCopia(chave: Buffer): Transform {
  let cabeca = Buffer.alloc(0);
  let d: DecipherGCM | null = null;
  let cauda = Buffer.alloc(0);
  return new Transform({
    transform(pedaco: Buffer, _enc, feito: TransformCallback) {
      if (!d) {
        cabeca = Buffer.concat([cabeca, pedaco]);
        if (cabeca.length < 20) return feito();
        if (!cabeca.subarray(0, 8).equals(MAGICO_COPIA)) return feito(new Error('Arquivo que não é uma cópia do SciAdv.'));
        d = createDecipheriv('aes-256-gcm', chave, cabeca.subarray(8, 20));
        pedaco = cabeca.subarray(20);
      }
      const junto = Buffer.concat([cauda, pedaco]);
      cauda = junto.subarray(Math.max(0, junto.length - 16));
      feito(null, d.update(junto.subarray(0, junto.length - cauda.length)));
    },
    flush(feito: TransformCallback) {
      if (!d || cauda.length < 16) return feito(new Error('Cópia incompleta.'));
      try {
        d.setAuthTag(cauda);
        feito(null, d.final());
      } catch {
        feito(new Error('Cópia alterada ou senha errada: o conteúdo não confere.'));
      }
    },
  });
}

/** Versões em memória, para arquivos pequenos (documentos, chave dos anexos). */
export function cifrarCopia(chave: Buffer, dados: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave, iv);
  return Buffer.concat([MAGICO_COPIA, iv, c.update(dados), c.final(), c.getAuthTag()]);
}

export function decifrarCopia(chave: Buffer, dados: Buffer): Buffer {
  if (dados.length < EXTRA_COPIA || !dados.subarray(0, 8).equals(MAGICO_COPIA)) throw new Error('Arquivo que não é uma cópia do SciAdv.');
  const d = createDecipheriv('aes-256-gcm', chave, dados.subarray(8, 20));
  d.setAuthTag(dados.subarray(dados.length - 16));
  try {
    return Buffer.concat([d.update(dados.subarray(20, dados.length - 16)), d.final()]);
  } catch {
    throw new Error('Cópia alterada ou senha errada: o conteúdo não confere.');
  }
}
