import { Injectable, Logger } from '@nestjs/common';
import { cifrarArquivoExistente, lerArquivo } from '../arquivos.js';
import { BancoService } from '../banco/banco.service.js';
import { extrairTexto } from './texto.js';
import { ocrComPosicoes, type PaginaOcr } from './ocr.js';

/**
 * Extrai o texto dos documentos para a busca (backlog 78), fora da requisição de envio: chamado
 * logo depois do envio e, para os antigos ou os que falharam por estar fora do ar, pelo vigia.
 * Uma conexão por vez (banco embutido): lê, fecha, extrai, e só então grava.
 */
@Injectable()
export class DocumentosService {
  private readonly log = new Logger('Documentos');
  private rodando = false;

  async extrairPendentes(limite = 10): Promise<number> {
    if (this.rodando) return 0;
    this.rodando = true;
    try {
      const docs = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; storage_key: string; mime_type: string; nome_arquivo: string }>(
        `select id, storage_key, mime_type, nome_arquivo from app.documentos
          where texto_status is null and excluido_em is null order by criado_em desc limit $1`, [limite])).rows);
      for (const d of docs) {
        let r: Awaited<ReturnType<typeof extrairTexto>>;
        try {
          r = await extrairTexto(await lerArquivo(d.storage_key), d.mime_type, d.nome_arquivo);
        } catch {
          r = { status: 'erro', texto: null };
        }
        await this.banco.comoSistema((c) => c.query(
          `update app.documentos set texto = $2, texto_status = $3, texto_extraido_em = now() where id = $1`, [d.id, r.texto, r.status]));
      }
      return docs.length;
    } catch (erro) {
      this.log.error(`Falha ao extrair texto: ${(erro as Error).message}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }

  private reconhecendo = false;

  /**
   * OCR (backlog 80) dos documentos sem texto: PDF escaneado e imagens. Lento, por isso poucos por
   * volta do vigia e depois da extração comum. SCIADV_OCR=desligado desliga.
   */
  async ocrPendentes(limite = 2): Promise<number> {
    if (this.reconhecendo || process.env.SCIADV_OCR === 'desligado') return 0;
    this.reconhecendo = true;
    try {
      const docs = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; storage_key: string; mime_type: string }>(
        `select id, storage_key, mime_type from app.documentos
          where excluido_em is null and ocr_em is null
            and (texto_status = 'sem_texto' or (texto_status = 'nao_suportado' and mime_type ~* '^image/(png|jpe?g|bmp|tiff|webp)$'))
          order by criado_em desc limit $1`, [limite])).rows);
      for (const d of docs) {
        let texto = '';
        let paginas: PaginaOcr[] = [];
        try {
          const r = await ocrComPosicoes(await lerArquivo(d.storage_key), d.mime_type);
          texto = r.texto.replace(/\u0000/g, '').slice(0, 1_000_000);
          paginas = r.paginas;
        } catch (erro) {
          this.log.warn(`OCR do documento ${d.id}: ${(erro as Error).message}`);
        }
        const temTexto = texto.replace(/\s/g, '').length >= 20;
        // As posições (426) vão junto do texto: busca dentro da foto, tabelas e página endireitada.
        await this.banco.comoSistema((c) => c.query(
          `update app.documentos set ocr_em = now(), texto = case when $2 then $3 else texto end,
                  ocr_paginas = case when $2 then $4::jsonb else ocr_paginas end,
                  texto_status = case when $2 then 'ocr' else texto_status end, texto_extraido_em = now() where id = $1`,
          [d.id, temTexto, texto, JSON.stringify(paginas).replace(/\\u0000/g, '')]));
      }
      return docs.length;
    } finally {
      this.reconhecendo = false;
    }
  }

  private cifrando = false;

  /** Cifra os anexos guardados antes da criptografia em disco (backlog 12), alguns por volta do vigia. */
  async cifrarPendentes(limite = 20): Promise<number> {
    if (this.cifrando) return 0;
    this.cifrando = true;
    try {
      const docs = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; storage_key: string }>(
        'select id, storage_key from app.documentos where not arquivo_cifrado order by criado_em limit $1', [limite])).rows);
      for (const d of docs) {
        try {
          cifrarArquivoExistente(d.storage_key);
        } catch (erro) {
          // Arquivo sumido da pasta: não há o que cifrar; o aviso fica no registro.
          this.log.warn(`Documento ${d.id} sem arquivo para cifrar: ${(erro as Error).message}`);
        }
        await this.banco.comoSistema((c) => c.query('update app.documentos set arquivo_cifrado = true where id = $1', [d.id]));
      }
      return docs.length;
    } finally {
      this.cifrando = false;
    }
  }

  constructor(private readonly banco: BancoService) {}
}
