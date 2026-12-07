import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { data, texto, umDe, uuid } from '../validacao.js';
import { documentoValido } from './clientes.controller.js';

const ETAPAS = ['lead', 'proposta', 'fechado', 'perdido'] as const;
const ORIGENS = ['indicacao', 'site', 'redes_sociais', 'cliente_antigo', 'parceiro', 'evento', 'outro'] as const;
const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'] as const;

function valor(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/[R$\s.]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new BadRequestException('Valor estimado inválido.');
  return Math.round(n * 100) / 100;
}

/**
 * Funil de captação (backlog 31): lead → proposta → fechado (a pessoa vira cliente) ou perdido.
 * O contato do lead é uma pessoa; um cliente antigo também pode ter oportunidades novas.
 */
@Controller('funil')
@UseGuards(ContextoGuard)
export class FunilController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = Math.min(730, Math.max(7, Number(dias) || 90));
    return this.banco.comEscritorio(ctx, async (c) => {
      const itens = (await c.query(
        `select o.id, o.titulo, o.area, o.origem, o.etapa, o.valor_estimado::text valor_estimado, o.proximo_contato::text proximo_contato,
                o.observacoes, o.motivo_perda, o.criado_em, o.atualizado_em, o.fechado_em, o.pessoa_id, pe.nome pessoa, pe.telefone, pe.whatsapp,
                o.score::text score, o.score_detalhe, o.origem_detalhe, o.retomadas, o.proxima_retomada::text proxima_retomada,
                (select cv.id from app.conversas cv where cv.oportunidade_id = o.id order by cv.criado_em desc limit 1) conversa_id,
                pe.email, pe.eh_cliente, o.responsavel_id, u.nome responsavel
           from app.oportunidades o
           join app.pessoas pe on pe.id = o.pessoa_id
           left join app.usuarios u on u.id = o.responsavel_id
          where o.etapa in ('lead', 'proposta') or o.atualizado_em > now() - make_interval(days => $1)
          order by o.proximo_contato nulls last, o.atualizado_em desc`, [janela])).rows;
      const taxa = (await c.query<{ fechados: number; perdidos: number; valor_fechado: string }>(
        `select count(*) filter (where etapa = 'fechado')::int fechados, count(*) filter (where etapa = 'perdido')::int perdidos,
                coalesce(sum(valor_estimado) filter (where etapa = 'fechado'), 0)::text valor_fechado
           from app.oportunidades where atualizado_em > now() - make_interval(days => $1)`, [janela])).rows[0]!;
      const porOrigem = (await c.query(
        `select coalesce(origem, 'nao_informada') origem, count(*)::int total, count(*) filter (where etapa = 'fechado')::int fechados
           from app.oportunidades where criado_em > now() - make_interval(days => $1) group by 1 order by 2 desc`, [janela])).rows;
      return { janela, itens, ...taxa, porOrigem };
    });
  }

  /** Novo lead: contato existente (pessoaId) ou novo (nome, telefone, e-mail). */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o assunto', { max: 200 })!;
    const pessoaId = uuid(b.pessoaId, 'a pessoa', { obrigatorio: false });
    const area = umDe(b.area, 'a área', AREAS, { obrigatorio: false });
    const origem = umDe(b.origem, 'a origem', ORIGENS, { obrigatorio: false });
    const estimado = valor(b.valorEstimado);
    const proximo = data(b.proximoContato, 'o próximo contato', { obrigatorio: false });
    const responsavel = uuid(b.responsavelId, 'o responsável', { obrigatorio: false }) ?? ctx.usuarioId;
    const observacoes = texto(b.observacoes, 'as observações', { obrigatorio: false, max: 5000 });
    return this.banco.comEscritorio(ctx, async (c) => {
      let id = pessoaId;
      if (!id) {
        const nome = texto(b.nome, 'o nome do contato', { max: 200 })!;
        const doc = typeof b.documento === 'string' ? b.documento.replace(/\D/g, '') || null : null;
        if (doc && !documentoValido(doc)) throw new BadRequestException('CPF ou CNPJ inválido.');
        const tel = typeof b.telefone === 'string' ? b.telefone.replace(/\D/g, '') || null : null;
        if (tel && (tel.length < 10 || tel.length > 13)) throw new BadRequestException('O telefone precisa ter DDD e número.');
        const email = texto(b.email, 'o e-mail', { obrigatorio: false, max: 200 })?.toLowerCase() ?? null;
        if (doc) id = (await c.query<{ id: string }>('select id from app.pessoas where documento = $1', [doc])).rows[0]?.id ?? null;
        if (!id) {
          id = (await c.query<{ id: string }>(
            `insert into app.pessoas (tipo, nome, documento, telefone, whatsapp, email, eh_cliente, criado_por)
             values ($1, $2, $3, $4, $4, $5, false, app.usuario_atual()) returning id`,
            [doc?.length === 14 ? 'juridica' : 'fisica', nome, doc, tel, email])).rows[0]!.id;
        }
      } else if (!(await c.query('select 1 from app.pessoas where id = $1', [id])).rowCount) {
        throw new NotFoundException('Pessoa não encontrada.');
      }
      const r = await c.query<{ id: string }>(
        `insert into app.oportunidades (pessoa_id, titulo, area, origem, valor_estimado, proximo_contato, responsavel_id, observacoes)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`, [id, titulo, area, origem, estimado, proximo, responsavel, observacoes]);
      return { id: r.rows[0]!.id, pessoaId: id };
    });
  }

  /** Move de etapa ou altera dados. Fechar torna a pessoa cliente; perder pede o motivo. */
  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    const etapa = 'etapa' in b ? umDe(b.etapa, 'a etapa', ETAPAS)! : null;
    if (etapa) campos.push(['etapa', etapa]);
    if ('titulo' in b) campos.push(['titulo', texto(b.titulo, 'o assunto', { max: 200 })]);
    if ('valorEstimado' in b) campos.push(['valor_estimado', valor(b.valorEstimado)]);
    if ('proximoContato' in b) campos.push(['proximo_contato', data(b.proximoContato, 'o próximo contato', { obrigatorio: false })]);
    if ('observacoes' in b) campos.push(['observacoes', texto(b.observacoes, 'as observações', { obrigatorio: false, max: 5000 })]);
    if ('responsavelId' in b) campos.push(['responsavel_id', uuid(b.responsavelId, 'o responsável', { obrigatorio: false })]);
    if (etapa === 'perdido') {
      const motivo = texto(b.motivoPerda, 'o motivo da perda', { max: 500 })!;
      campos.push(['motivo_perda', motivo]);
    }
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const sets = campos.map(([k], i) => `${k} = $${i + 2}`);
      if (etapa) sets.push(`fechado_em = ${etapa === 'fechado' ? 'coalesce(fechado_em, now())' : 'null'}`);
      const r = await c.query<{ pessoa_id: string }>(`update app.oportunidades set ${sets.join(', ')} where id = $1 returning pessoa_id`,
        [id, ...campos.map(([, v]) => v)]);
      if (!r.rows[0]) throw new NotFoundException('Oportunidade não encontrada.');
      if (etapa === 'fechado') await c.query('update app.pessoas set eh_cliente = true, ativo = true where id = $1', [r.rows[0].pessoa_id]);
      return { id, pessoaId: r.rows[0].pessoa_id };
    });
  }
}
