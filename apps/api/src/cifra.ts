import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { config } from './config.js';

// Segredos guardados no banco (senha do SMTP, chave do 2FA) vão cifrados com AES-256-GCM,
// com uma chave derivada do segredo do servidor e da finalidade.
const chave = (finalidade: string) => createHash('sha256').update(`${config.segredoSessao}|${finalidade}`).digest();

export function cifrar(texto: string, finalidade = 'smtp'): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave(finalidade), iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64')).join('.');
}

export function decifrar(guardado: string, finalidade = 'smtp'): string {
  const [iv, tag, dados] = guardado.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = createDecipheriv('aes-256-gcm', chave(finalidade), iv!);
  d.setAuthTag(tag!);
  return Buffer.concat([d.update(dados!), d.final()]).toString('utf8');
}
