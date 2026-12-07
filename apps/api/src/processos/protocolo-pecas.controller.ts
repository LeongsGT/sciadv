import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { gravarArquivo, lerArquivo, novaChaveArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { TIPOS_PECA } from '../documentos/pecas.controller.js';
import { wordParaPdf } from '../documentos/word-pdf.js';
import type { PadraoCarimbo } from './carimbo.js';
import { texto, umDe, uuid } from '../validacao.js';
import { dividirPdf, imagemParaPdf, juntarPdfs, PERFIS_PADRAO } from './protocolo.js';

// Protocolo, terceira rodada: juntar os documentos num PDF só com índice e páginas numeradas (242),
// dividido sozinho pelo limite do sistema (246), Word em PDF/A quando há LibreOffice (243), e a
// lista de conferência por tipo de peça (248).

/** Lista padrão de conferência; o escritório troca a de cada tipo. */
export const CHECKLIST_PADRAO: Record<string, string[]> = {
  peticao_inicial: ['Procuração assinada', 'Documentos pessoais do cliente (RG e CPF, ou contrato social)', 'Comprovante de endereço',
    'Documentos que provam os fatos', 'Custas pagas com o comprovante, ou pedido de justiça gratuita', 'Valor da causa conferido',
    'Pedidos conferidos', 'Competência e endereçamento conferidos'],
  contestacao: ['Procuração (e substabelecimento, se houver)', 'Documentos do cliente', 'Prazo conferido', 'Preliminares conferidas',
    'Impugnação específica dos fatos (CPC, art. 341)', 'Provas requeridas'],
  replica: ['Prazo conferido', 'Resposta às preliminares e aos documentos novos', 'Provas requeridas'],
  recurso: ['Prazo conferido', 'Preparo: custas e porte de remessa pagos, com os comprovantes (ou justiça gratuita)', 'Cópia da decisão recorrida',
    'Procuração e substabelecimentos no processo', 'Fundamentos e pedido de reforma conferidos'],
  contrarrazoes: ['Prazo conferido', 'Resposta a cada fundamento do recurso', 'Pedido de não conhecimento ou de desprovimento'],
  manifestacao: ['Prazo conferido', 'Documentos citados anexados'],
  outra: ['Documentos anexados conferidos', 'Prazo conferido'],
};

@Controller()
@UseGuards(ContextoGuard)
export class ProtocoloPecasController {
  constructor(private readonly banco: BancoService) {}

  /**
   * Junta os documentos escolhidos (PDF, imagem ou Word), na ordem, num PDF com índice e páginas
   * numeradas e guarda no processo. Passou do limite do sistema escolhido: guarda em partes.
   */
  @Post('processos/:id/protocolo/juntar')
  async juntar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const ids = (Array.isArray(b.documentos) ? b.documentos : []).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x));
    if (!ids.length || ids.length > 100) throw new BadRequestException('Escolha de 1 a 100 documentos, na ordem do protocolo.');
    const titulo = texto(b.titulo, 'o título', { max: 150, obrigatorio: false }) ?? 'Documentos para protocolo';
    const pdfa = b.pdfa === true || b.pdfa === 'true' || b.pdfa === 'on';
    const { docs, numero, limiteMb, sistema } = await this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ numero: string | null; perfis: Record<string, { limiteMb: number }> | null }>(
        `select app.cnj_formatar(pr.numero_cnj) numero, e.perfis_protocolo perfis from app.processos pr join app.escritorios e on e.id = pr.escritorio_id where pr.id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      const s = typeof b.sistema === 'string' && PERFIS_PADRAO[b.sistema] ? b.sistema : 'pje';
      const lista = (await c.query<{ id: string; nome_arquivo: string; mime_type: string; storage_key: string }>(
        'select id, nome_arquivo, mime_type, storage_key from app.documentos where id = any($1::uuid[]) and processo_id = $2 and excluido_em is null', [ids, id])).rows;
      return {
        docs: ids.map((x) => lista.find((d) => d.id === x)).filter((d): d is NonNullable<typeof d> => Boolean(d)),
        numero: p.numero, limiteMb: p.perfis?.[s]?.limiteMb ?? PERFIS_PADRAO[s]!.limiteMb, sistema: PERFIS_PADRAO[s]!.nome,
      };
    });
    if (!docs.length) throw new BadRequestException('Nenhum dos documentos é deste processo.');
    const avisos: string[] = [];
    const itens: { nome: string; pdf: Buffer }[] = [];
    for (const d of docs) {
      const dados = await lerArquivo(d.storage_key);
      if (d.mime_type === 'application/pdf') itens.push({ nome: d.nome_arquivo, pdf: dados });
      else if (/^image\/(png|jpe?g)$/i.test(d.mime_type)) itens.push({ nome: d.nome_arquivo, pdf: await imagemParaPdf(dados, d.mime_type) });
      else if (/wordprocessingml/.test(d.mime_type)) {
        const r = await wordParaPdf(dados, d.nome_arquivo, { pdfa });
        if (!r.fiel) avisos.push(`${d.nome_arquivo}: convertido sem o LibreOffice (só texto e formatação básica).`);
        if (pdfa && !r.pdfa) avisos.push(`${d.nome_arquivo}: sem PDF/A, porque o LibreOffice não está instalado no servidor.`);
        itens.push({ nome: d.nome_arquivo, pdf: r.pdf });
      } else avisos.push(`${d.nome_arquivo}: não incluído (${d.mime_type}).`);
    }
    if (pdfa) avisos.push('O índice e a numeração são acrescentados depois da conversão: confira no validador do tribunal se ele exige PDF/A no arquivo final.');
    // O carimbo cadastrado (431) precisa chegar até aqui: por `carimbo` no corpo, ou o preferido do
    // escritório. Sem isto a tabela, a tela e o "preferido" não teriam efeito nenhum no PDF.
    const padrao = await this.banco.comEscritorio(ctx, async (c) => {
      const escolhido = uuid(b.carimbo, 'o padrão de carimbo', { obrigatorio: false });
      const r = await c.query<{
        formato: string; canto: string; margem: string; tamanho_fonte: string;
        primeiro_numero: number; pular_paginas: number[]; prefixo: string | null;
      }>(
        `select formato, canto, margem, tamanho_fonte, primeiro_numero, pular_paginas, prefixo
           from app.padroes_carimbo
          where ${escolhido ? 'id = $1' : 'padrao'} limit 1`, escolhido ? [escolhido] : []);
      const l = r.rows[0];
      if (!l) {
        if (escolhido) throw new NotFoundException('Padrão de carimbo não encontrado.');
        return undefined;
      }
      return {
        formato: l.formato, canto: l.canto as PadraoCarimbo['canto'],
        margem: Number(l.margem), tamanhoFonte: Number(l.tamanho_fonte),
        primeiroNumero: l.primeiro_numero, pularPaginas: l.pular_paginas, prefixo: l.prefixo,
      } satisfies PadraoCarimbo;
    });
    if (padrao) avisos.push(`Numeração pelo padrão de carimbo do escritório: "${padrao.formato}".`);
    const { pdf, indice } = await juntarPdfs(itens, `${titulo}${numero ? ` · processo ${numero}` : ''}`, padrao);
    const partes = await dividirPdf(pdf, limiteMb * 1024 * 1024);
    if (partes.length > 1) avisos.push(`Passou de ${limiteMb} MB (limite do ${sistema}): guardado em ${partes.length} partes.`);
    const base = titulo.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    const criados = await this.banco.comEscritorio(ctx, async (c) => {
      const ids2: { id: string; nome: string; tamanho: number }[] = [];
      for (const [i, parte] of partes.entries()) {
        const nome = `${base}${partes.length > 1 ? ` - parte ${i + 1} de ${partes.length}` : ''}.pdf`;
        const chave = novaChaveArquivo(ctx.escritorioId, nome);
        gravarArquivo(chave, parte);
        const r = (await c.query<{ id: string }>(
          `insert into app.documentos (processo_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
           values ($1, 'outro', $2, $3, $4, 'application/pdf', $5, $6, app.usuario_atual()) returning id`,
          [id, `Juntado para protocolo: ${indice.map((x) => x.nome).join(', ').slice(0, 400)}`, nome, chave, parte.length, createHash('sha256').update(parte).digest('hex')])).rows[0]!;
        ids2.push({ id: r.id, nome, tamanho: parte.length });
      }
      return ids2;
    });
    return { documentos: criados, indice, paginas: indice.at(-1)?.ate ?? 0, avisos };
  }

  // --- 248: lista de conferência de protocolo ---------------------------------------------------

  @Get('protocolo/checklists')
  async checklists(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const proprios = new Map((await c.query<{ tipo_peca: string; itens: string[] }>('select tipo_peca, itens from app.checklists_protocolo')).rows.map((r) => [r.tipo_peca, r.itens]));
      return Object.fromEntries(TIPOS_PECA.map((t) => [t, { itens: proprios.get(t) ?? CHECKLIST_PADRAO[t]!, proprio: proprios.has(t) }]));
    });
  }

  @Put('protocolo/checklists/:tipo')
  async definirChecklist(@Contexto() ctx: ContextoRequisicao, @Param('tipo') tipo: string, @Body() b: Record<string, unknown>) {
    const t = umDe(tipo, 'o tipo de peça', TIPOS_PECA)!;
    const itens = (Array.isArray(b.itens) ? b.itens : typeof b.itens === 'string' ? b.itens.split('\n') : [])
      .map((x) => String(x).trim()).filter(Boolean).map((x) => x.slice(0, 200));
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p;
      if (!['socio_admin', 'coordenador'].includes(p)) throw new ForbiddenException('Somente sócio ou coordenação.');
      if (!itens.length) {
        await c.query('delete from app.checklists_protocolo where tipo_peca = $1', [t]);
        return { tipo: t, itens: CHECKLIST_PADRAO[t], proprio: false };
      }
      if (itens.length > 40) throw new BadRequestException('Até 40 itens.');
      await c.query(
        `insert into app.checklists_protocolo (tipo_peca, itens) values ($1, $2)
         on conflict (escritorio_id, tipo_peca) do update set itens = excluded.itens, atualizado_em = now()`, [t, itens]);
      return { tipo: t, itens, proprio: true };
    });
  }

  /** Registra a conferência antes de protocolar: quem conferiu, o quê, e se ficou faltando algo. */
  @Post('processos/:id/protocolo/conferencia')
  async conferir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const t = umDe(b.tipoPeca, 'o tipo de peça', TIPOS_PECA)!;
    const marcados = new Set((Array.isArray(b.marcados) ? b.marcados : typeof b.marcados === 'string' ? [b.marcados] : []).map(String));
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      const lista = (await c.query<{ itens: string[] }>('select itens from app.checklists_protocolo where tipo_peca = $1', [t])).rows[0]?.itens ?? CHECKLIST_PADRAO[t]!;
      const itens = lista.map((item) => ({ item, ok: marcados.has(item) }));
      const faltando = itens.filter((x) => !x.ok).map((x) => x.item);
      await c.query('insert into app.protocolo_conferencias (processo_id, tipo_peca, itens, completa) values ($1, $2, $3, $4)',
        [id, t, JSON.stringify(itens), faltando.length === 0]);
      return { completa: faltando.length === 0, faltando };
    });
  }

  @Get('processos/:id/protocolo/conferencias')
  async conferencias(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select pc.tipo_peca, pc.itens, pc.completa, pc.conferido_em, u.nome conferido_por
         from app.protocolo_conferencias pc join app.usuarios u on u.id = pc.conferido_por where pc.processo_id = $1 order by pc.conferido_em desc limit 10`, [id])).rows);
  }
}
