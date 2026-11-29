import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { config } from './config.js';
import { texto } from './validacao.js';

export const LIMITE_ARQUIVO = 50 * 1024 * 1024;

export interface ArquivoGuardado { nome: string; chave: string; mime: string; tamanho: number; sha256: string }

/**
 * Grava o arquivo enviado em base64 na pasta do escritório (SCIADV_ARQUIVOS_DIR/<escritório>/)
 * e devolve os metadados para app.documentos. O nome no disco leva um UUID para nunca colidir.
 */
export function guardarArquivo(escritorioId: string, b: Record<string, unknown>, oQue = 'o arquivo'): ArquivoGuardado {
  const nome = texto(b.arquivoNome, oQue, { max: 200 })!;
  const conteudo = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
  if (conteudo.length === 0) throw new BadRequestException(`Anexe ${oQue}.`);
  if (conteudo.length > LIMITE_ARQUIVO) throw new BadRequestException(`${oQue[0]!.toUpperCase()}${oQue.slice(2)} pode ter no máximo 50 MB.`);
  mkdirSync(join(config.pastaArquivos, escritorioId), { recursive: true });
  const chave = `${escritorioId}/${randomUUID()}-${nome.replace(/[^\w.\- ]/g, '_')}`;
  writeFileSync(join(config.pastaArquivos, chave), conteudo);
  return {
    nome, chave, tamanho: conteudo.length,
    mime: texto(b.mime, 'o tipo do arquivo', { obrigatorio: false, max: 200 }) || 'application/octet-stream',
    sha256: createHash('sha256').update(conteudo).digest('hex'),
  };
}

/** Lê o arquivo guardado; a chave vem do banco, mas ainda assim não sai da pasta de arquivos. */
export function lerArquivo(chave: string): Buffer {
  const caminho = normalize(join(config.pastaArquivos, chave));
  if (!caminho.startsWith(normalize(config.pastaArquivos))) throw new BadRequestException('Arquivo inválido.');
  return readFileSync(caminho);
}
