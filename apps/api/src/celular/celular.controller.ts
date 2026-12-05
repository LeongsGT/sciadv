import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { gravarArquivo, lerArquivo, novaChaveArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, umDe } from '../validacao.js';
import { linksRota } from './celular.js';

// Celular e acesso, terceira rodada (backlog 293, 294, 296 e 297): ação direto da notificação,
// modo audiência e assinatura do cliente na tela.

@Controller()
@UseGuards(ContextoGuard)
export class CelularController {
  constructor(private readonly banco: BancoService) {}

  // --- 293: ação direto da notificação ----------------------------------------------------------

  /**
   * Prazo: marca como cumprido (o banco só aceita sem comprovante de quem pode; senão a resposta pede
   * para abrir o prazo). Tarefa: conclui ou adia um dia. Sempre dá ciência no alerta.
   */
  @Post('alertas/:id/acao')
  @HttpCode(200)
  async acao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const acao = umDe(b.acao, 'a ação', ['cumprido', 'concluir', 'adiar'] as const)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ prazo_id: string | null; tarefa_id: string | null; processo_id: string | null }>(
        'select prazo_id, tarefa_id, processo_id from app.alertas where id = $1 and destinatario_id = app.usuario_atual()', [id])).rows[0];
      if (!a) throw new NotFoundException('Aviso não encontrado.');
      const abrir = a.prazo_id && a.processo_id ? `/processos/${a.processo_id}` : a.tarefa_id ? `/tarefas?abrir=${a.tarefa_id}` : '/alertas';
      if (acao === 'cumprido') {
        if (!a.prazo_id) throw new BadRequestException('Este aviso não é de prazo.');
        const pode = (await c.query<{ ok: boolean }>(`select app.papel_atual() in ('socio_admin', 'coordenador') and app.pode('dar_baixa') ok`)).rows[0]!.ok;
        if (!pode) return { feito: false, abrir, mensagem: 'Anexe o comprovante de protocolo para dar baixa.' };
        const r = await c.query(
          `update app.prazos set status = 'cumprido_sem_comprovante', justificativa_baixa = 'Marcado como cumprido pela notificação do celular.'
            where id = $1 and status = 'aberto'`, [a.prazo_id]);
        if (!r.rowCount) return { feito: false, abrir, mensagem: 'Este prazo já foi baixado ou cancelado.' };
      } else {
        if (!a.tarefa_id) throw new BadRequestException('Este aviso não é de tarefa.');
        const r = acao === 'concluir'
          ? await c.query(`update app.tarefas set status = 'concluida', concluida_em = now() where id = $1 and status not in ('concluida', 'cancelada')`, [a.tarefa_id])
          : await c.query(`update app.tarefas set data_interna = coalesce(data_interna, now()) + interval '1 day' where id = $1 and status not in ('concluida', 'cancelada')`, [a.tarefa_id]);
        if (!r.rowCount) return { feito: false, abrir, mensagem: 'Esta tarefa já foi concluída ou cancelada.' };
      }
      await c.query('update app.alertas set lido_em = coalesce(lido_em, now()), ciente_em = coalesce(ciente_em, now()) where id = $1', [id]);
      return { feito: true, mensagem: { cumprido: 'Prazo marcado como cumprido.', concluir: 'Tarefa concluída.', adiar: 'Tarefa adiada para amanhã.' }[acao] };
    });
  }

  // --- 294 e 297: modo audiência ------------------------------------------------------------------

  @Get('eventos/:id/audiencia')
  async audiencia(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const ev = (await c.query<{ processo_id: string | null; endereco: string | null; [k: string]: unknown }>(
        `select ev.id, ev.tipo, ev.titulo, ev.inicio, ev.fim, ev.modalidade, ev.endereco, ev.link_sala, ev.observacoes, ev.processo_id,
                ev.resultado, ev.realizado_em, u.nome resultado_por
           from app.eventos ev left join app.usuarios u on u.id = ev.resultado_por where ev.id = $1 and ev.cancelado_em is null`, [id])).rows[0];
      if (!ev) throw new NotFoundException('Compromisso não encontrado.');
      const rota = ev.endereco ? linksRota(ev.endereco) : null;
      if (!ev.processo_id) return { evento: ev, rota, processo: null };
      const pid = ev.processo_id;
      const processo = (await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.classe, pr.assunto, pr.orgao_julgador vara, pr.juiz, pr.fase, pr.valor_causa,
                pr.risco, pr.chance_exito, u.nome responsavel
           from app.processos pr left join app.usuarios u on u.id = pr.responsavel_id where pr.id = $1`, [pid])).rows[0];
      const [partes, andamentos, prazos, notas, documentos] = await Promise.all([
        c.query(`select coalesce(pe.nome, pp.nome) nome, pp.polo::text polo, pp.eh_cliente, pe.telefone, pe.whatsapp from app.processo_partes pp left join app.pessoas pe on pe.id = pp.pessoa_id
                  where pp.processo_id = $1 order by pp.eh_cliente desc, pp.polo`, [pid]),
        c.query(`select data_hora, descricao from app.andamentos where processo_id = $1 order by data_hora desc limit 8`, [pid]),
        c.query(`select id, descricao, data_vencimento::text vencimento from app.prazos where processo_id = $1 and status = 'aberto' order by data_vencimento limit 10`, [pid]),
        c.query(`select cm.corpo, cm.criado_em, u.nome autor from app.comentarios cm join app.usuarios u on u.id = cm.autor_id where cm.processo_id = $1 order by cm.criado_em desc limit 6`, [pid]),
        c.query(`select id, nome_arquivo, tipo::text tipo, criado_em from app.documentos where processo_id = $1 and excluido_em is null order by criado_em desc limit 10`, [pid]),
      ]);
      return { evento: ev, rota, processo, partes: partes.rows, andamentos: andamentos.rows, prazos: prazos.rows, notas: notas.rows, documentos: documentos.rows };
    });
  }

  /** Resultado da audiência: fica no compromisso e vira nota no processo. */
  @Post('eventos/:id/resultado')
  @HttpCode(200)
  async resultado(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const resultado = texto(b.resultado, 'o resultado', { max: 5000 })!;
    if (resultado.length < 3) throw new BadRequestException('Descreva o resultado.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const ev = (await c.query<{ processo_id: string | null; titulo: string }>(
        `update app.eventos set resultado = $2, realizado_em = now(), resultado_por = app.usuario_atual() where id = $1 and cancelado_em is null returning processo_id, titulo`, [id, resultado])).rows[0];
      if (!ev) throw new NotFoundException('Compromisso não encontrado.');
      if (ev.processo_id) {
        await c.query('insert into app.comentarios (processo_id, autor_id, corpo, mencoes) values ($1, app.usuario_atual(), $2, $3)',
          [ev.processo_id, `Resultado (${ev.titulo}): ${resultado}`.slice(0, 5000), []]);
      }
      return { ok: true };
    });
  }

  // --- 296: assinatura do cliente na tela ---------------------------------------------------------

  /**
   * O cliente assina com o dedo na tela. Sai um PDF novo: o documento original (se for PDF) e uma
   * página com a assinatura, o nome, o CPF, a data e hora, o IP e o hash do original. Assinatura
   * eletrônica simples (Lei 14.063/2020, art. 4º, I): vale para o que não exige certificado.
   */
  @Post('documentos/:id/assinar-na-tela')
  async assinarNaTela(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome de quem assina', { max: 200 })!;
    const cpf = String(b.cpf ?? '').replace(/\D/g, '');
    if (cpf && cpf.length !== 11) throw new BadRequestException('CPF com 11 números (ou deixe em branco).');
    const declaracao = texto(b.declaracao, 'a declaração', { obrigatorio: false, max: 1000 }) ?? 'Li e concordo com o documento acima.';
    const png = typeof b.assinaturaPng === 'string' ? b.assinaturaPng.replace(/^data:image\/png;base64,/, '') : '';
    const imagem = Buffer.from(png, 'base64');
    if (imagem.length < 200 || imagem.length > 2_000_000 || !imagem.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      throw new BadRequestException('Assinatura vazia ou inválida: assine no quadro.');
    }
    const doc = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ nome_arquivo: string; mime_type: string; storage_key: string; sha256: string | null; processo_id: string | null; pessoa_id: string | null }>(
      'select nome_arquivo, mime_type, storage_key, sha256, processo_id, pessoa_id from app.documentos where id = $1 and excluido_em is null', [id])).rows[0]);
    if (!doc) throw new NotFoundException('Documento não encontrado.');
    const original = await lerArquivo(doc.storage_key);
    const hashOriginal = doc.sha256 ?? createHash('sha256').update(original).digest('hex');
    const pdf = doc.mime_type === 'application/pdf' ? await PDFDocument.load(original, { ignoreEncryption: true }).catch(() => null) : null;
    const saida = pdf ?? await PDFDocument.create();
    const pagina = saida.addPage([595.28, 841.89]);
    const fonte = await saida.embedFont(StandardFonts.Helvetica);
    const negrito = await saida.embedFont(StandardFonts.HelveticaBold);
    const quando = new Date();
    const linhas = [
      ['Assinatura na tela', negrito, 16],
      [`Documento: ${doc.nome_arquivo}`, fonte, 10],
      [`SHA-256 do original: ${hashOriginal}`, fonte, 8],
      [declaracao, fonte, 11],
    ] as const;
    let y = 790;
    for (const [t, f, tam] of linhas) {
      for (const parte of (t.match(/.{1,90}(\s|$)/g) ?? [t])) { pagina.drawText(parte.trim().replace(/[^\x20-\xff]/g, '?'), { x: 50, y, size: tam, font: f }); y -= tam * 1.6; }
      y -= 6;
    }
    const img = await saida.embedPng(imagem);
    const escala = Math.min(400 / img.width, 160 / img.height, 1);
    pagina.drawImage(img, { x: 50, y: y - img.height * escala, width: img.width * escala, height: img.height * escala });
    y -= img.height * escala + 12;
    pagina.drawLine({ start: { x: 50, y }, end: { x: 450, y }, thickness: 0.8 });
    y -= 16;
    for (const t of [nome, cpf ? `CPF ${cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')}` : null,
      `Assinado em ${quando.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (horário de Brasília), no aparelho do escritório.`,
      `Registro: IP ${ctx.ip ?? 'não informado'}; usuário que conduziu a assinatura registrado na auditoria do SciAdv.`,
      'Assinatura eletrônica simples (Lei 14.063/2020, art. 4º, I).'].filter((x): x is string => !!x)) {
      pagina.drawText(t.replace(/[^\x20-\xff]/g, '?'), { x: 50, y, size: 9, font: fonte });
      y -= 14;
    }
    if (!pdf) pagina.drawText('O documento original não é PDF: o termo acima se refere ao arquivo identificado pelo hash.', { x: 50, y: y - 6, size: 8, font: fonte });
    const bytes = Buffer.from(await saida.save());
    const nomeNovo = `${doc.nome_arquivo.replace(/\.[^.]+$/, '')} (assinado na tela).pdf`.slice(0, 200);
    const chave = novaChaveArquivo(ctx.escritorioId, nomeNovo);
    gravarArquivo(chave, bytes);
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ id: string }>(
      `insert into app.documentos (processo_id, pessoa_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por, assinado_na_tela_de)
       values ($1, $2, 'documento_cliente', $3, $4, $5, 'application/pdf', $6, $7, app.usuario_atual(), $8) returning id`,
      [doc.processo_id, doc.pessoa_id, `Assinado na tela por ${nome}`.slice(0, 300), nomeNovo, chave, bytes.length, createHash('sha256').update(bytes).digest('hex'), id])).rows[0]);
  }
}
