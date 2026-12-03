import { createHash } from 'node:crypto';
import type pg from 'pg';
import { gravarArquivo, novaChaveArquivo } from '../arquivos.js';

/**
 * Grava um arquivo recebido de fora (inteiro teor do tribunal, contrato assinado) nos documentos do
 * processo ou do cliente. O texto para a busca é extraído depois, pela rotina dos documentos.
 * Funciona com a conexão do usuário ou com a do sistema (escritorio_id explícito).
 */
export async function salvarDocumento(c: pg.PoolClient, d: {
  escritorioId: string; processoId: string | null; pessoaId: string | null; tipo: string; descricao: string;
  nome: string; mime: string; dados: Buffer; enviadoPor: string;
}): Promise<string> {
  const chave = novaChaveArquivo(d.escritorioId, d.nome);
  gravarArquivo(chave, d.dados);
  const r = await c.query<{ id: string }>(
    `insert into app.documentos (escritorio_id, processo_id, pessoa_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
    [d.escritorioId, d.processoId, d.pessoaId, d.tipo, d.descricao.slice(0, 500), d.nome.slice(0, 200), chave, d.mime, d.dados.length,
      createHash('sha256').update(d.dados).digest('hex'), d.enviadoPor]);
  return r.rows[0]!.id;
}
