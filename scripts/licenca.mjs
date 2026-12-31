#!/usr/bin/env node
// Chaves de ativação offline do SciAdv (backlog 490), para quem vende o SciAdv.
//
// A instalação do escritório só recebe a chave PÚBLICA (SCIADV_LICENCA_CHAVE_PUBLICA): com ela o
// servidor confere a chave de ativação, mas não consegue emitir uma. A chave PRIVADA fica só neste
// computador, fora do repositório, e é com ela que se emite cada chave de ativação.
//
//   node scripts/licenca.mjs gerar-par
//     Cria o par uma vez. Guarda a privada em ~/.sciadv-licenca/privada.txt e grava a pública em
//     apps/api/src/infra/licenca-publica.ts, que vai dentro do executável: faça o commit desse arquivo.
//
//   node scripts/licenca.mjs publica [--gravar]
//     Mostra a pública (e, com --gravar, grava de novo no arquivo acima).
//
//   node scripts/licenca.mjs emitir --escritorio <id> --plano profissional --assentos 15 --ate 2027-12-31
//     Emite a chave SCIA2... para um escritório. O id do escritório aparece em Licença e plano.
//
// Perder a privada não apaga licenças já ativadas, mas impede emitir novas com o mesmo par: guarde
// uma cópia em lugar seguro. Se ela vazar, gere outro par e troque a pública nas instalações.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PASTA = join(homedir(), '.sciadv-licenca');
const ARQUIVO = join(PASTA, 'privada.txt');
const PLANOS = ['teste', 'essencial', 'profissional', 'completo'];

const [comando, ...resto] = process.argv.slice(2);
const opcao = (nome) => {
  const i = resto.indexOf(`--${nome}`);
  return i >= 0 ? resto[i + 1] : undefined;
};
const parar = (msg) => { console.error(msg); process.exit(1); };

// A pública vai no código do servidor, para cada executável já sair sabendo conferir as chaves.
const ARQUIVO_PUBLICA = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'api', 'src', 'infra', 'licenca-publica.ts');
const gravarPublica = (publica) => {
  const atual = readFileSync(ARQUIVO_PUBLICA, 'utf8');
  const novo = atual.replace(/export const CHAVE_PUBLICA_DO_SCIADV = '[^']*';/, `export const CHAVE_PUBLICA_DO_SCIADV = '${publica}';`);
  if (novo === atual && !atual.includes(publica)) parar(`Não achei onde gravar a chave em ${ARQUIVO_PUBLICA}.`);
  writeFileSync(ARQUIVO_PUBLICA, novo);
  console.log(`Chave pública gravada em ${ARQUIVO_PUBLICA}. Faça o commit desse arquivo para ela ir no próximo executável.`);
};

if (comando === 'gerar-par') {
  if (existsSync(ARQUIVO)) parar(`Já existe uma chave privada em ${ARQUIVO}. Para trocar de par, mova esse arquivo antes.`);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(PASTA, { recursive: true });
  writeFileSync(ARQUIVO, privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), { mode: 0o600 });
  console.log(`Chave privada guardada em ${ARQUIVO} (não envie para ninguém nem para o Git).`);
  const publica = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  console.log(`Chave pública: ${publica}`);
  gravarPublica(publica);
} else if (comando === 'publica') {
  if (!existsSync(ARQUIVO)) parar('Ainda não há par de chaves. Rode: node scripts/licenca.mjs gerar-par');
  const privada = createPrivateKey({ key: Buffer.from(readFileSync(ARQUIVO, 'utf8').trim(), 'base64'), format: 'der', type: 'pkcs8' });
  const publica = createPublicKey(privada).export({ type: 'spki', format: 'der' }).toString('base64');
  console.log(publica);
  if (resto.includes('--gravar')) gravarPublica(publica);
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
  parar('Uso: node scripts/licenca.mjs gerar-par | publica [--gravar] | emitir --escritorio <id> --plano <plano> --assentos <n> --ate AAAA-MM-DD');
}
