import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { lerArquivo } from '../arquivos.js';
import type { ContextoRequisicao } from '../auth/contexto.js';
import type { BancoService } from '../banco/banco.service.js';
import { inteiro, texto } from '../validacao.js';
import { normalizarDocumento } from './assinatura-propria.js';

const hash = (valor: string) => createHash('sha256').update(valor).digest('hex');

/**
 * Cria a assinatura própria do SciAdv (backlog 420) para um documento em PDF: um link por
 * signatário, com o token devolvido só aqui (o banco guarda o sha-256). Usada pela tela do
 * documento e pelo envio do contrato do cliente para assinar (392).
 */
export async function criarAssinaturaSciadv(banco: BancoService, ctx: ContextoRequisicao, id: string, b: Record<string, unknown>) {
    const lista = Array.isArray(b.signatarios) ? (b.signatarios as Record<string, unknown>[]) : [];
    if (!lista.length || lista.length > 20) throw new BadRequestException('Informe de 1 a 20 signatários.');
    const dias = b.validadeDias !== undefined && b.validadeDias !== ''
      ? inteiro(b.validadeDias, 'A validade (dias)', { min: 1, max: 90 })
      : 15;
    const mostrarSignatarios = b.mostrarSignatarios !== false && b.mostrarSignatarios !== 'false';

    const pessoas = lista.map((s, idx) => {
      const nome = texto(s.nome, 'o nome do signatário', { max: 200 })!;
      if (nome.length < 3) throw new BadRequestException('Informe o nome completo de cada signatário (mínimo 3 caracteres).');
      const email = typeof s.email === 'string' && s.email.trim() ? s.email.trim().toLowerCase() : null;
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException(`E-mail inválido: ${email}`);
      const telBruto = typeof s.telefone === 'string' ? s.telefone.trim() : '';
      const telefone = telBruto ? telBruto.replace(/[^0-9+() -]/g, '').slice(0, 20) : null;
      if (telefone && telefone.length < 8) throw new BadRequestException(`Telefone inválido para ${nome}.`);
      const docBruto = typeof s.documento === 'string' ? s.documento.trim() : '';
      const documento = docBruto ? normalizarDocumento(docBruto) : null;
      if (docBruto && !documento) throw new BadRequestException(`CPF ou CNPJ inválido para ${nome}.`);
      const token = randomBytes(32).toString('base64url');
      return { nome, email, telefone, documento, ordem: idx + 1, token, tokenHash: hash(token) };
    });

    const doc = await banco.comEscritorio(ctx, async (c) => {
      const d = (await c.query<{ storage_key: string; mime_type: string }>(
        'select storage_key, mime_type from app.documentos where id = $1 and excluido_em is null', [id])).rows[0];
      if (!d) throw new NotFoundException('Documento não encontrado.');
      if ((await c.query("select 1 from app.assinaturas where documento_id = $1 and status = 'pendente'", [id])).rowCount) {
        throw new BadRequestException('Este documento já está aguardando assinatura. Cancele o envio anterior para mandar de novo.');
      }
      return d;
    });
    const pdf = await lerArquivo(doc.storage_key);
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('Para assinar pelo SciAdv, o documento precisa estar em PDF.');
    }

    return banco.comEscritorio(ctx, async (c) => {
      const resumo = pessoas.map((p) => ({
        nome: p.nome, email: p.email, telefone: p.telefone, status: 'aguardando', link: null, assinado_em: null,
      }));
      const a = (await c.query<{ id: string }>(
        `insert into app.assinaturas (documento_id, provedor, signatarios, mostrar_signatarios, criado_por, consultado_em)
         values ($1, 'sciadv', $2, $3, app.usuario_atual(), now()) returning id`,
        [id, JSON.stringify(resumo), mostrarSignatarios])).rows[0]!;
      const criados: { id: string; nome: string; ordem: number; token: string; expiraEm: string }[] = [];
      for (const p of pessoas) {
        const s = (await c.query<{ id: string; expira_em: string }>(
          `insert into app.assinatura_signatarios
             (assinatura_id, nome, email, telefone, documento, token_hash, expira_em, ordem)
           values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7), $8)
           returning id, expira_em`,
          [a.id, p.nome, p.email, p.telefone, p.documento, p.tokenHash, dias, p.ordem])).rows[0]!;
        criados.push({ id: s.id, nome: p.nome, ordem: p.ordem, token: p.token, expiraEm: s.expira_em });
      }
      return { id: a.id, mostrarSignatarios, signatarios: criados };
    });
}
