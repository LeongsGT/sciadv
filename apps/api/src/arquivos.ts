import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { config } from './config.js';
import { texto } from './validacao.js';
import type { S3 } from './s3.js';

export const LIMITE_ARQUIVO = 50 * 1024 * 1024;

// Abertos direto na janela (visualização); o resto vai como download. HTML, SVG e XML nunca abrem
// direto: na origem do SciAdv, um script dentro deles rodaria como a pessoa que abriu o link.
const VISUALIZAVEIS = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/;
export const modoAbertura = (mime: string | null | undefined): 'inline' | 'attachment' =>
  VISUALIZAVEIS.test(mime ?? '') ? 'inline' : 'attachment';

export interface ArquivoGuardado { nome: string; chave: string; mime: string; tamanho: number; sha256: string }

/** Diferencia falha de autenticação AES-GCM (arquivo corrompido ou chave errada) de arquivo ausente. */
export class ErroArquivoCorrompido extends BadRequestException {}

// Anexos cifrados em disco (backlog 12): AES-256-GCM, com a chave do arquivo "chave-anexos" da pasta
// de dados (o app de desktop passa em SCIADV_CHAVE_ARQUIVOS). Quem copiar só a pasta de arquivos, ou um
// backup, não lê os documentos. Formato: "SCIAENC1" + iv (12) + tag (16) + conteúdo cifrado.
const MAGICO = Buffer.from('SCIAENC1');

function chaveArquivos(): Buffer {
  const env = process.env.SCIADV_CHAVE_ARQUIVOS;
  if (env) {
    const k = Buffer.from(env, 'base64');
    if (k.length === 32) return k;
  }
  // Desenvolvimento e testes: derivada do segredo do servidor.
  return createHash('sha256').update(`${config.segredoSessao}|arquivos`).digest();
}

/** A chave dos anexos em uso (vai, cifrada com a senha, na cópia externa do backup). */
export const chaveAnexosAtual = () => chaveArquivos();

export const estaCifrado = (dados: Buffer) => dados.length > 36 && dados.subarray(0, 8).equals(MAGICO);

export function cifrarArquivo(dados: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chaveArquivos(), iv);
  const corpo = Buffer.concat([c.update(dados), c.final()]);
  return Buffer.concat([MAGICO, iv, c.getAuthTag(), corpo]);
}

function decifrarArquivo(dados: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', chaveArquivos(), dados.subarray(8, 20));
  d.setAuthTag(dados.subarray(20, 36));
  try {
    return Buffer.concat([d.update(dados.subarray(36)), d.final()]);
  } catch {
    throw new ErroArquivoCorrompido(
      'Não foi possível abrir este arquivo: o arquivo está corrompido ou a chave dos anexos deste computador é outra. Se trocou de computador, importe a chave de recuperação em Sobre o SciAdv.',
    );
  }
}

function caminhoSeguro(chave: string): string {
  const caminho = normalize(join(config.pastaArquivos, chave));
  if (!caminho.startsWith(normalize(config.pastaArquivos))) throw new BadRequestException('Arquivo inválido.');
  return caminho;
}

/** Grava um arquivo já cifrado, de forma atômica (arquivo temporário e troca de nome). */
export function gravarArquivo(chave: string, dados: Buffer): void {
  const caminho = caminhoSeguro(chave);
  mkdirSync(dirname(caminho), { recursive: true });
  const tmp = `${caminho}.tmp-${process.pid}`;
  writeFileSync(tmp, cifrarArquivo(dados));
  renameSync(tmp, caminho);
}

/** Chave nova (nunca colide) para um arquivo do escritório. */
export const novaChaveArquivo = (escritorioId: string, nome: string) => `${escritorioId}/${randomUUID()}-${nome.replace(/[^\w.\- ]/g, '_')}`;

/**
 * Grava o arquivo enviado em base64 na pasta do escritório (SCIADV_ARQUIVOS_DIR/<escritório>/)
 * e devolve os metadados para app.documentos.
 */
export function guardarArquivo(escritorioId: string, b: Record<string, unknown>, oQue = 'o arquivo'): ArquivoGuardado {
  const nome = texto(b.arquivoNome, oQue, { max: 200 })!;
  const conteudo = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
  if (conteudo.length === 0) throw new BadRequestException(`Anexe ${oQue}.`);
  if (conteudo.length > LIMITE_ARQUIVO) throw new BadRequestException(`${oQue[0]!.toUpperCase()}${oQue.slice(2)} pode ter no máximo 50 MB.`);
  const chave = novaChaveArquivo(escritorioId, nome);
  gravarArquivo(chave, conteudo);
  return {
    nome, chave, tamanho: conteudo.length,
    mime: texto(b.mime, 'o tipo do arquivo', { obrigatorio: false, max: 200 }) || 'application/octet-stream',
    sha256: createHash('sha256').update(conteudo).digest('hex'),
  };
}

// Anexos no armazenamento S3 (backlog 125): o arquivo é gravado na pasta local e a rotina
// "anexos_nuvem" envia para o S3 (já cifrado). Depois de alguns dias a cópia local pode ser apagada;
// a leitura busca no S3 o que não está mais na pasta.
let nuvem: S3 | null = null;
export const definirNuvem = (s3: S3 | null) => { nuvem = s3; };
export const chaveNaNuvem = (chave: string) => `anexos/${chave}`;

/** Lê o arquivo guardado (decifrando); a chave vem do banco, mas ainda assim não sai da pasta de arquivos. */
export async function lerArquivo(chave: string): Promise<Buffer> {
  const caminho = caminhoSeguro(chave);
  let dados: Buffer;
  try {
    dados = await readFile(caminho);
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== 'ENOENT' || !nuvem) throw erro;
    const remoto = await nuvem.baixarBuffer(chaveNaNuvem(chave));
    if (!remoto) throw new NotFoundException('O arquivo não está na pasta do servidor nem no armazenamento S3.');
    dados = remoto;
  }
  return estaCifrado(dados) ? decifrarArquivo(dados) : dados;
}

/**
 * Eliminação (LGPD, backlog 131 e 132): apaga o arquivo da pasta e da cópia na pasta de backups.
 * O S3 e a cópia externa são tratados pelos serviços deles.
 */
export function eliminarArquivoLocal(chave: string): void {
  rmSync(caminhoSeguro(chave), { force: true });
  const backups = process.env.SCIADV_BACKUP_DIR;
  if (backups) {
    const copia = normalize(join(backups, 'arquivos', chave));
    if (copia.startsWith(normalize(join(backups, 'arquivos')))) rmSync(copia, { force: true });
  }
}

/** Cifra um arquivo antigo que ainda está em texto aberto. Devolve false se já estava cifrado. */
export function cifrarArquivoExistente(chave: string): boolean {
  const caminho = caminhoSeguro(chave);
  const dados = readFileSync(caminho);
  if (estaCifrado(dados)) return false;
  const tmp = `${caminho}.tmp-${process.pid}`;
  writeFileSync(tmp, cifrarArquivo(dados));
  renameSync(tmp, caminho);
  return true;
}

/** Confere se o arquivo existe, decifra sem corrupção AES-GCM e bate com o SHA-256 registrado (backlog 427). */
export async function conferirArquivoIntegridade(
  chave: string,
  sha256Esperado: string,
): Promise<{ ok: true } | { ok: false; motivo: 'ausente' | 'corrompido' | 'hash_diferente'; detalhe: string }> {
  try {
    const conteudo = await lerArquivo(chave);
    const calculado = createHash('sha256').update(conteudo).digest('hex');
    if (calculado.toLowerCase() !== sha256Esperado.toLowerCase()) {
      return { ok: false, motivo: 'hash_diferente', detalhe: 'O SHA-256 do arquivo em disco não confere com o registrado no banco.' };
    }
    return { ok: true };
  } catch (erro) {
    if (erro instanceof ErroArquivoCorrompido) {
      return { ok: false, motivo: 'corrompido', detalhe: 'Falha na autenticação AES-GCM: arquivo corrompido em disco ou chave dos anexos divergente.' };
    }
    if ((erro as NodeJS.ErrnoException).code === 'ENOENT' || erro instanceof NotFoundException) {
      return { ok: false, motivo: 'ausente', detalhe: 'Arquivo não encontrado na pasta de anexos nem no S3.' };
    }
    return { ok: false, motivo: 'corrompido', detalhe: (erro as Error).message || 'Erro ao ler o arquivo.' };
  }
}
