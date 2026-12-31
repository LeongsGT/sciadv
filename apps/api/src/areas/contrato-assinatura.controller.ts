import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { BadRequestException, Body, Controller, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { RelacionamentoService } from '../clientes/relacionamento.service.js';
import { criarAssinaturaSciadv } from '../documentos/assinatura-sciadv.js';
import { EmailService } from '../notificacoes/email.service.js';
import { uuid } from '../validacao.js';

/**
 * Contrato do cliente até a assinatura (backlog 392): o PDF do contrato vai para a assinatura
 * própria do SciAdv (420), o contrato passa a "assinatura", cada signatário com e-mail recebe o
 * link dele, e quando todos assinam o contrato vira vigente com a data (ver a assinatura própria).
 */
@Controller('contratos-cliente')
@UseGuards(ContextoGuard, RecursoGuard)
export class ContratoAssinaturaController {
  constructor(private readonly banco: BancoService, private readonly email: EmailService, private readonly rel: RelacionamentoService) {}

  // Colher a assinatura do contrato usa a assinatura propria do SciAdv (420).
  @Post(':id/assinatura')
  @ExigirRecurso('assinatura_propria')
  async enviar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const documentoId = uuid(b.documentoId, 'o PDF do contrato')!;
    const { contrato, cliente } = await this.banco.comEscritorio(ctx, async (c) => {
      const contrato = (await c.query<{ id: string; objeto: string; estado: string; pessoa_id: string; contraparte: string | null }>(
        'select id, objeto, estado, pessoa_id, contraparte from app.contratos_cliente where id = $1 for update', [id])).rows[0];
      if (!contrato) throw new NotFoundException('Contrato não encontrado.');
      if (contrato.estado === 'vigente' || contrato.estado === 'encerrado') throw new BadRequestException('Este contrato já está assinado ou encerrado.');
      if (contrato.estado === 'assinatura') throw new BadRequestException('Este contrato já está aguardando assinatura. Cancele o envio anterior para mandar de novo.');
      const cliente = (await c.query<{ nome: string; email: string | null; documento: string | null }>(
        'select nome, email, documento from app.pessoas where id = $1', [contrato.pessoa_id])).rows[0]!;
      // Reserva o contrato na mesma transação da conferência: com a linha travada, um segundo clique
      // espera, encontra 'assinatura' e é recusado, em vez de criar outra assinatura e mandar os
      // e-mails duas vezes.
      await c.query(`update app.contratos_cliente set estado = 'assinatura' where id = $1`, [id]);
      return { contrato, cliente };
    });
    // Sem lista, quem assina é o cliente do contrato, com o e-mail e o CPF/CNPJ do cadastro.
    const signatarios = Array.isArray(b.signatarios) && b.signatarios.length
      ? b.signatarios
      : [{ nome: cliente.nome, email: cliente.email, documento: cliente.documento }];
    let a: Awaited<ReturnType<typeof criarAssinaturaSciadv>>;
    try {
      a = await criarAssinaturaSciadv(this.banco, ctx, documentoId, { signatarios, validadeDias: b.validadeDias });
    } catch (erro) {
      // Sem assinatura criada, o contrato volta ao estado em que estava.
      await this.banco.comEscritorio(ctx, (c) => c.query(
        `update app.contratos_cliente set estado = $2 where id = $1 and estado = 'assinatura'`,
        [id, contrato.estado]));
      throw erro;
    }
    await this.banco.comEscritorio(ctx, (c) => c.query(
      `update app.contratos_cliente set estado = 'assinatura', assinatura_id = $2 where id = $1`, [id, a.id]));

    // Envio automático: quem tem e-mail recebe o link dele. Sem e-mail configurado, os links voltam
    // para o escritório mandar por outro meio.
    const base = await this.rel.enderecoPublico(ctx.escritorioId);
    const emails = new Map(signatarios.map((s, i) => [i + 1, typeof (s as { email?: unknown }).email === 'string' ? (s as { email: string }).email.trim() : '']));
    const links = [];
    for (const s of a.signatarios) {
      const link = `${base}/assinar/${s.token}`;
      const para = emails.get(s.ordem) ?? '';
      let enviado = false;
      if (para) {
        try {
          const texto = `Olá, ${s.nome}.\n\nO contrato "${contrato.objeto}" está pronto para a sua assinatura. Abra o link abaixo, confira o documento e assine:\n${link}\n\nO link é só seu e vale até ${new Date(s.expiraEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`;
          await this.email.enviar(ctx.escritorioId, para, `Contrato para assinar: ${contrato.objeto}`.slice(0, 150), texto,
            `<p>${texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').split('\n\n').join('</p><p>').replace(link, `<a href="${link}">${link}</a>`)}</p>`);
          enviado = true;
        } catch {
          enviado = false;
        }
      }
      links.push({ nome: s.nome, link, email: para || null, enviado, expiraEm: s.expiraEm });
    }
    return { contratoId: id, assinaturaId: a.id, estado: 'assinatura', signatarios: links };
  }
}
