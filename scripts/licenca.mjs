#!/usr/bin/env node
// Chaves de ativação offline do SciAdv (backlog 490), para quem vende o SciAdv.
//
// A instalação do escritório só recebe a chave PÚBLICA (SCIADV_LICENCA_CHAVE_PUBLICA): com ela o
// servidor confere a chave de ativação, mas não consegue emitir uma. A chave PRIVADA fica só neste
// computador, fora do repositório, e é com ela que se emite cada chave de ativação.
//
//   node scripts/licenca.mjs gerar-par
//     Cria o par uma vez. Guarda a privada em ~/.sciadv-licenca/privada.txt e mostra a pública,
//     que vai na configuração das instalações.
//
//   node scripts/licenca.mjs emitir --escritorio <id> --plano profissional --assentos 15 --ate 2027-12-31
//     Emite a chave SCIA2... para um escritório. O id do escritório aparece em Licença e plano.
//
// Perder a privada não apaga licenças já ativadas, mas impede emitir novas com o mesmo par: guarde
// uma cópia em lugar seguro. Se ela vazar, gere outro par e troque a pública nas instalações.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PASTA = join(homedir(), '.sciadv-licenca');
const ARQUIVO = join(PASTA, 'privada.txt');
const PLANOS = ['teste', 'essencial', 'profissional', 'completo'];

const [comando, ...resto] = process.argv.slice(2);
const opcao = (nome) => {
  const i = resto.indexOf(`--${nome}`);
  return i >= 0 ? resto[i + 1] : undefined;
};
const parar = (msg) => { console.error(msg); process.exit(1); };

if (comando === 'gerar-par') {
  if (existsSync(ARQUIVO)) parar(`Já existe uma chave privada em ${ARQUIVO}. Para trocar de par, mova esse arquivo antes.`);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(PASTA, { recursive: true });
  writeFileSync(ARQUIVO, privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), { mode: 0o600 });
  console.log(`Chave privada guardada em ${ARQUIVO} (não envie para ninguém nem para o Git).`);
  console.log('Chave pública, para SCIADV_LICENCA_CHAVE_PUBLICA nas instalações:');
  console.log(publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
} else if (comando === 'publica') {
  if (!existsSync(ARQUIVO)) parar('Ainda não há par de chaves. Rode: node scripts/licenca.mjs gerar-par');
  const privada = createPrivateKey({ key: Buffer.from(readFileSync(ARQUIVO, 'utf8').trim(), 'base64'), format: 'der', type: 'pkcs8' });
  console.log(createPublicKey(privada).export({ type: 'spki', format: 'der' }).toString('base64'));
} else if (comando === 'emitir') {
  if (!existsSync(ARQUIVO)) parar('Ainda não há par de chaves. Rode: node scripts/licenca.mjs gerar-par');
  const escritorioId = (opcao('escritorio') ?? '').toLowerCase();
  const plano = opcao('plano');
  const assentos = Number(opcao('assentos'));
  const validaAte = opcao('ate');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(escritorioId)) parar('Informe --escritorio com o id do escritório (aparece em Licença e plano).');
  if (!PLANOS.includes(plano)) parar(`Informe --plano: ${PLANOS.join(', ')}.`);
  if (!Number.isInteger(assentos) || assentos < 1 || assentos > 10000) parar('Informe --assentos entre 1 e 10000.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validaAte ?? '')) parar('Informe --ate no formato AAAA-MM-DD.');
  const privada = createPrivateKey({ key: Buffer.from(readFileSync(ARQUIVO, 'utf8').trim(), 'base64'), format: 'der', type: 'pkcs8' });
  const corpo = Buffer.from(JSON.stringify({ plano, assentos, validaAte, escritorioId }), 'utf8').toString('base64url');
  console.log(`SCIA2.${corpo}.${sign(null, Buffer.from(`SCIA2.${corpo}`), privada).toString('base64url')}`);
} else {
  parar('Uso: node scripts/licenca.mjs gerar-par | publica | emitir --escritorio <id> --plano <plano> --assentos <n> --ate AAAA-MM-DD');
}
