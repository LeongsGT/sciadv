import { createReadStream, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { lerArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { ZipEmDisco } from '../exportacao/zip-em-disco.js';
import { data, texto } from '../validacao.js';

// Visões do processo (backlog 154, 156, 158, 159 e 160): linha do tempo, árvore de relacionados,
// evolução da provisão, julgados guardados e o pacote para o protocolo eletrônico.

const TIPOS_LINHA = ['andamento', 'intimacao', 'prazo', 'documento', 'atendimento', 'nota', 'evento'] as const;

import { dividirPdf, imagemParaPdf, PERFIS_PADRAO } from './protocolo.js';

export { dividirPdf, imagemParaPdf, PERFIS_PADRAO };

const nomeArquivo = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'documento';

@Controller('processos')
@UseGuards(ContextoGuard)
export class ProcessoVisoesController {
  constructor(private readonly banco: BancoService) {}

  /** Linha do tempo (backlog 158): andamentos, intimações, prazos, documentos, atendimentos, notas e eventos juntos. */
  @Get(':id/linha-do-tempo')
  async linhaDoTempo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query('tipos') tipos?: string) {
    const filtro = tipos ? tipos.split(',').filter((t): t is (typeof TIPOS_LINHA)[number] => (TIPOS_LINHA as readonly string[]).includes(t)) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      return (await c.query(
        `select * from (
           select a.data_hora quando, 'andamento' tipo, a.descricao titulo, a.complemento detalhe, null::uuid ref, a.eh_decisao destaque
             from app.andamentos a where a.processo_id = $1
           union all
           select (e->>'data_hora')::timestamptz, 'andamento', e->>'descricao', e->>'complemento', null, (e->>'eh_decisao')::boolean
             from app.andamentos_compactados ac cross join jsonb_array_elements(ac.dados) e where ac.processo_id = $1
           union all
           select i.data_disponibilizacao::timestamptz + interval '12 hours', 'intimacao', coalesce(i.tipo_comunicacao, 'Intimação'), left(i.teor, 300), i.id, false
             from app.intimacoes i where i.processo_id = $1
           union all
           select p.criado_em, 'prazo', 'Prazo aberto: ' || p.descricao, 'Vence em ' || to_char(p.data_vencimento, 'DD/MM/YYYY') || ' · ' || u.nome, p.id, false
             from app.prazos p join app.usuarios u on u.id = p.responsavel_id where p.processo_id = $1
           union all
           select p.baixado_em, 'prazo', 'Prazo cumprido: ' || p.descricao, p.justificativa_baixa, p.id, false
             from app.prazos p where p.processo_id = $1 and p.baixado_em is not null
           union all
           select d.criado_em, 'documento', d.nome_arquivo, d.descricao, d.id, false
             from app.documentos d where d.processo_id = $1 and d.excluido_em is null
           union all
           select a.data_hora, 'atendimento', 'Atendimento (' || a.canal || ')', a.resumo, a.id, false
             from app.atendimentos a where a.processo_id = $1
           union all
           select cm.criado_em, 'nota', 'Nota de ' || u.nome, cm.corpo, cm.id, false
             from app.comentarios cm join app.usuarios u on u.id = cm.autor_id where cm.processo_id = $1
           union all
           select ev.inicio, 'evento', ev.titulo, ev.tipo::text, ev.id, false
             from app.eventos ev where ev.processo_id = $1 and ev.cancelado_em is null
         ) t where $2::text[] is null or t.tipo = any($2) order by quando desc limit 500`, [id, filtro])).rows;
    });
  }

  /**
   * Árvore de relacionados (backlog 159): sobe até o principal e desce pelos recursos, incidentes e
   * cumprimentos, com o próximo prazo de cada um.
   */
  @Get(':id/arvore')
  async arvore(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      return (await c.query(
        `with recursive acima as (
           select $1::uuid id, 0 n
           union select r.processo_id, acima.n + 1 from app.processo_relacoes r join acima on r.relacionado_id = acima.id where acima.n < 10
         ), raiz as (select id from acima order by n desc limit 1),
         arvore as (
           select (select id from raiz) id, null::uuid pai, null::text tipo, 0 nivel, array[(select id from raiz)] caminho
           union all
           select r.relacionado_id, r.processo_id, r.tipo::text, a.nivel + 1, a.caminho || r.relacionado_id
             from app.processo_relacoes r join arvore a on r.processo_id = a.id
            where a.nivel < 6 and not r.relacionado_id = any(a.caminho)
         )
         select a.id, a.pai, a.tipo, a.nivel, a.id = $1 atual, app.cnj_formatar(p.numero_cnj) numero_cnj, p.classe, p.status, p.orgao_julgador,
                (select count(*)::int from app.prazos z where z.processo_id = p.id and z.status = 'aberto') prazos_abertos,
                (select json_build_object('descricao', z.descricao, 'vencimento', z.data_vencimento) from app.prazos z
                  where z.processo_id = p.id and z.status = 'aberto' order by z.data_vencimento limit 1) proximo_prazo
           from arvore a join app.processos p on p.id = a.id
          order by a.caminho`, [id])).rows;
    });
  }

  /** Evolução da provisão e da chance de êxito (backlog 154). */
  @Get(':id/provisoes')
  async provisoes(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select pv.registrado_em, pv.risco, pv.valor, pv.chance_exito, u.nome registrado_por
         from app.processo_provisoes pv left join app.usuarios u on u.id = pv.registrado_por
        where pv.processo_id = $1 order by pv.registrado_em desc limit 100`, [id])).rows);
  }

  // --- Jurisprudência (backlog 156) -----------------------------------------------------------

  /** Julgados guardados e os atalhos de pesquisa nas bases públicas, com os termos do processo. */
  @Get(':id/jurisprudencia')
  async jurisprudencia(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query('termos') termos?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ classe: string | null; assunto: string | null }>('select classe, assunto from app.processos where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      const t = (termos?.trim() || [p.assunto, p.classe].filter(Boolean).join(' ')).slice(0, 200);
      const q = encodeURIComponent(t);
      return {
        termos: t,
        pesquisar: t ? [
          { base: 'STJ', url: `https://scon.stj.jus.br/SCON/pesquisar.jsp?livre=${q}&b=ACOR` },
          { base: 'STF', url: `https://jurisprudencia.stf.jus.br/pages/search?base=acordaos&queryString=${q}` },
          { base: 'TST', url: `https://jurisprudencia.tst.jus.br/?q=${q}` },
        ] : [],
        julgados: (await c.query(
          `select j.id, j.tribunal, j.numero, j.julgado_em, j.ementa, j.link, j.observacao, j.criado_em, u.nome criado_por
             from app.processo_jurisprudencia j join app.usuarios u on u.id = j.criado_por where j.processo_id = $1 order by j.criado_em desc`, [id])).rows,
      };
    });
  }

  @Post(':id/jurisprudencia')
  async guardarJulgado(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const link = texto(b.link, 'o link', { obrigatorio: false, max: 1000 });
    if (link && !/^https?:\/\//.test(link)) throw new BadRequestException('O link precisa começar com http:// ou https://.');
    const ementa = texto(b.ementa, 'a ementa', { max: 20000 })!;
    if (ementa.length < 10) throw new BadRequestException('Cole a ementa (pelo menos 10 caracteres).');
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      return (await c.query(
        `insert into app.processo_jurisprudencia (processo_id, tribunal, numero, julgado_em, ementa, link, observacao)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [id, texto(b.tribunal, 'o tribunal', { max: 40 }), texto(b.numero, 'o número do julgado', { obrigatorio: false, max: 120 }),
          data(b.julgadoEm, 'a data do julgamento', { obrigatorio: false }), ementa, link, texto(b.observacao, 'a observação', { obrigatorio: false, max: 2000 })])).rows[0];
    });
  }

  @Delete(':id/jurisprudencia/:julgado')
  async apagarJulgado(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Param('julgado', ParseUUIDPipe) julgado: string) {
    const r = await this.banco.comEscritorio(ctx, (c) => c.query('delete from app.processo_jurisprudencia where id = $1 and processo_id = $2', [julgado, id]));
    if (!r.rowCount) throw new NotFoundException('Julgado não encontrado.');
    return { ok: true };
  }

  // --- Protocolo eletrônico assistido (backlog 160) --------------------------------------------

  private async perfis(c: Parameters<Parameters<BancoService['comEscritorio']>[1]>[0]) {
    const proprios = (await c.query<{ p: Record<string, { limiteMb: number }> | null }>('select perfis_protocolo p from app.escritorios where id = app.tenant_atual()')).rows[0]?.p ?? {};
    return Object.fromEntries(Object.entries(PERFIS_PADRAO).map(([k, v]) => [k, { ...v, limiteMb: proprios[k]?.limiteMb ?? v.limiteMb }]));
  }

  @Get('protocolo/perfis')
  async verPerfis(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, (c) => this.perfis(c));
  }

  @Put('protocolo/perfis')
  async definirPerfis(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const novos: Record<string, { limiteMb: number }> = {};
    for (const k of Object.keys(PERFIS_PADRAO)) {
      const v = Number((b as Record<string, unknown>)[k]);
      if (!Number.isFinite(v) || v < 1 || v > 200) throw new BadRequestException(`Limite de ${PERFIS_PADRAO[k]!.nome} de 1 a 200 MB.`);
      novos[k] = { limiteMb: v };
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador muda os limites.');
      await c.query('update app.escritorios set perfis_protocolo = $1 where id = app.tenant_atual()', [JSON.stringify(novos)]);
      return this.perfis(c);
    });
  }

  /**
   * Monta o pacote para o protocolo: os documentos escolhidos, na ordem, em PDF (imagens viram PDF),
   * divididos em partes que cabem no limite do sistema, numerados, com um roteiro do que foi feito.
   */
  @Post(':id/protocolo')
  async protocolo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>, @Res() res: Response) {
    const ids = (Array.isArray(b.documentos) ? b.documentos : []).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x));
    if (!ids.length || ids.length > 100) throw new BadRequestException('Escolha de 1 a 100 documentos, na ordem do protocolo.');
    const { docs, perfil, numero } = await this.banco.comEscritorio(ctx, async (c) => {
      const perfis = await this.perfis(c);
      const sistema = typeof b.sistema === 'string' && perfis[b.sistema] ? b.sistema : 'pje';
      const p = (await c.query<{ numero: string }>('select app.cnj_formatar(numero_cnj) numero from app.processos where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      const lista = (await c.query<{ id: string; nome_arquivo: string; mime_type: string; storage_key: string }>(
        'select id, nome_arquivo, mime_type, storage_key from app.documentos where id = any($1::uuid[]) and processo_id = $2 and excluido_em is null', [ids, id])).rows;
      return { docs: ids.map((x) => lista.find((d) => d.id === x)).filter((d): d is NonNullable<typeof d> => Boolean(d)), perfil: perfis[sistema]!, numero: p.numero };
    });
    if (!docs.length) throw new BadRequestException('Nenhum dos documentos é deste processo.');
    const limite = perfil.limiteMb * 1024 * 1024;
    const pasta = mkdtempSync(join(tmpdir(), 'sciadv-protocolo-'));
    const caminho = join(pasta, 'protocolo.zip');
    const zip = new ZipEmDisco(caminho);
    const roteiro: string[] = [`Pacote para protocolo no ${perfil.nome} (limite de ${perfil.limiteMb} MB por arquivo) · processo ${numero}`, ''];
    try {
      let n = 0;
      for (const d of docs) {
        const base = nomeArquivo(d.nome_arquivo.replace(/\.[a-z0-9]{2,5}$/i, ''));
        let pdf: Buffer;
        const dados = await lerArquivo(d.storage_key);
        if (d.mime_type === 'application/pdf') pdf = dados;
        else if (/^image\/(png|jpe?g)$/i.test(d.mime_type)) {
          pdf = await imagemParaPdf(dados, d.mime_type);
          roteiro.push(`• ${d.nome_arquivo}: imagem convertida em PDF.`);
        } else {
          roteiro.push(`• ${d.nome_arquivo}: NÃO incluído (${d.mime_type}). Salve em PDF e anexe de novo.`);
          continue;
        }
        let partes: Buffer[];
        try {
          partes = await dividirPdf(pdf, limite);
        } catch (erro) {
          roteiro.push(`• ${d.nome_arquivo}: NÃO incluído: ${(erro as Error).message}`);
          continue;
        }
        if (partes.length > 1) roteiro.push(`• ${d.nome_arquivo}: dividido em ${partes.length} partes para caber no limite.`);
        for (const [i, parte] of partes.entries()) {
          n++;
          const nome = `${String(n).padStart(2, '0')}-${base}${partes.length > 1 ? `-parte${i + 1}` : ''}.pdf`;
          zip.adicionar(nome, parte, new Date());
          roteiro.push(`  ${nome} · ${(parte.length / 1024 / 1024).toFixed(2).replace('.', ',')} MB`);
        }
      }
      roteiro.push('', 'Confira a ordem e o tipo de cada documento no sistema do tribunal antes de protocolar.');
      zip.adicionar('LEIA-ME.txt', Buffer.from(roteiro.join('\r\n'), 'utf8'), new Date());
      zip.fechar();
    } catch (erro) {
      rmSync(pasta, { recursive: true, force: true });
      throw erro;
    }
    res.setHeader('content-type', 'application/zip');
    res.setHeader('content-length', String(statSync(caminho).size));
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`protocolo-${numero}.zip`)}`);
    const s = createReadStream(caminho);
    s.on('close', () => rmSync(pasta, { recursive: true, force: true }));
    s.pipe(res);
  }
}
