import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { texto, umDe, uuid } from '../validacao.js';
import { documentoValido } from './clientes.controller.js';

const CATEGORIAS = ['parte_contraria', 'advogado_adverso', 'perito', 'testemunha', 'correspondente', 'outro'] as const;
const PAPEIS = ['advogado_adverso', 'perito', 'testemunha', 'correspondente', 'outro'] as const;
const digitos = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '');

function camposContato(b: Record<string, unknown>, criacao: boolean): [string, unknown][] {
  const c: [string, unknown][] = [];
  const tem = (k: string) => criacao || k in b;
  if (tem('nome')) c.push(['nome', texto(b.nome, 'o nome', { max: 200 })]);
  if (tem('documento')) {
    const doc = digitos(b.documento) || null;
    if (doc && !documentoValido(doc)) throw new BadRequestException('CPF ou CNPJ inválido: os dígitos verificadores não conferem.');
    c.push(['documento', doc]);
    c.push(['tipo', doc?.length === 14 ? 'juridica' : 'fisica']);
  }
  if (tem('categorias')) {
    const lista = (Array.isArray(b.categorias) ? b.categorias : typeof b.categorias === 'string' ? [b.categorias] : [])
      .filter((x): x is string => typeof x === 'string' && x !== '');
    for (const x of lista) umDe(x, 'a categoria', CATEGORIAS);
    if (criacao && !lista.length) throw new BadRequestException('Diga quem é o contato (parte contrária, perito...).');
    c.push(['categorias', [...new Set(lista)]]);
  }
  if (tem('oab')) {
    const oab = texto(b.oab, 'a OAB', { obrigatorio: false, max: 12 })?.toUpperCase().replace(/\s/g, '') ?? null;
    if (oab && !/^[0-9]{1,7}[A-Z]?\/[A-Z]{2}$/.test(oab)) throw new BadRequestException('OAB no formato 123456/MG.');
    c.push(['oab', oab]);
  }
  if (tem('email')) {
    const email = texto(b.email, 'o e-mail', { obrigatorio: false, max: 200 });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('E-mail inválido.');
    c.push(['email', email?.toLowerCase() ?? null]);
  }
  if (tem('telefone')) {
    const d = digitos(b.telefone);
    if (d && (d.length < 10 || d.length > 13)) throw new BadRequestException('O telefone precisa ter DDD e número.');
    c.push(['telefone', d || null]);
  }
  if (tem('observacoes')) c.push(['observacoes', texto(b.observacoes, 'as observações', { obrigatorio: false, max: 5000 })]);
  return c;
}

/**
 * Possíveis conflitos de interesses (backlog 30): mesma pessoa (CPF/CNPJ ou nome) como cliente do
 * escritório e como parte contrária em algum processo, inclusive encerrados. Processos sigilosos só
 * entram para quem tem acesso a eles (RLS).
 */
export async function conflitos(c: pg.PoolClient, nome: string | null, documento: string | null, ignorarProcesso?: string | null) {
  if (!nome && !documento) return { clientes: [], contrarias: [] };
  const clientes = (await c.query<{ id: string; nome: string; ativo: boolean }>(
    `select id, nome, ativo from app.pessoas
      where eh_cliente and ((app.nome_chave(nome) = app.nome_chave($1)) or ($2::text is not null and documento = $2))
      order by nome limit 10`, [nome, documento])).rows;
  const contrarias = (await c.query<{ processo_id: string; numero_cnj: string; nome: string; status: string }>(
    `select pr.id processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pp.nome, pr.status::text status
       from app.processo_partes pp join app.processos pr on pr.id = pp.processo_id
      where not pp.eh_cliente and pp.polo <> 'terceiro' and ($3::uuid is null or pr.id <> $3)
        and ((app.nome_chave(pp.nome) = app.nome_chave($1)) or ($2::text is not null and pp.documento = $2))
      order by pr.criado_em desc limit 10`, [nome, documento, ignorarProcesso ?? null])).rows;
  return { clientes, contrarias };
}

@Controller()
@UseGuards(ContextoGuard)
export class ContatosController {
  constructor(private readonly banco: BancoService) {}

  /** Contatos (quem não é cliente) com a quantidade de processos em que aparecem. */
  @Get('contatos')
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('busca') busca?: string, @Query('categoria') categoria?: string) {
    const termo = busca?.trim() || null;
    const cat = categoria && (CATEGORIAS as readonly string[]).includes(categoria) ? categoria : null;
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select pe.id, pe.nome, pe.documento, pe.categorias, pe.oab, pe.email, pe.telefone,
              ((select count(distinct pp.processo_id) from app.processo_partes pp where pp.pessoa_id = pe.id)
               + (select count(distinct pc.processo_id) from app.processo_contatos pc where pc.pessoa_id = pe.id))::int processos
         from app.pessoas pe
        where not pe.eh_cliente and pe.ativo and ($2::text is null or $2 = any(pe.categorias))
          and ($1::text is null or app.sem_acento(pe.nome) like '%' || app.sem_acento($1) || '%'
               or (regexp_replace($1, '\\D', '', 'g') <> '' and pe.documento like regexp_replace($1, '\\D', '', 'g') || '%')
               or upper(coalesce(pe.oab, '')) like upper($1) || '%')
        order by lower(pe.nome) limit 300`, [termo, cat])).rows);
  }

  @Post('contatos')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const campos = camposContato(b, true);
    return this.banco.comEscritorio(ctx, async (c) => {
      const cols = [...campos.map(([k]) => k), 'eh_cliente', 'criado_por'];
      try {
        const r = await c.query<{ id: string }>(
          `insert into app.pessoas (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
          [...campos.map(([, v]) => v), false, ctx.usuarioId]);
        return { id: r.rows[0]!.id };
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new BadRequestException('Já existe um cadastro com este CPF/CNPJ (cliente ou contato).');
        throw e;
      }
    });
  }

  @Get('contatos/:id')
  async ficha(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query(
        `select id, nome, documento, tipo, categorias, oab, email, telefone, observacoes, eh_cliente, criado_em from app.pessoas where id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Contato não encontrado.');
      const processos = (await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.status, x.papel,
                (select string_agg(coalesce(pe.nome, pp.nome), ', ') from app.processo_partes pp left join app.pessoas pe on pe.id = pp.pessoa_id
                  where pp.processo_id = pr.id and pp.eh_cliente) clientes
           from (select processo_id, case polo when 'ativo' then 'parte (autor)' when 'passivo' then 'parte (réu)' else 'terceiro' end papel
                   from app.processo_partes where pessoa_id = $1 and not eh_cliente
                 union all select processo_id, papel from app.processo_contatos where pessoa_id = $1) x
           join app.processos pr on pr.id = x.processo_id
          order by pr.status = 'arquivado', pr.criado_em desc`, [id])).rows;
      const conflito = await conflitos(c, p.nome, p.documento);
      return { ...p, processos, conflito: { ...conflito, clientes: conflito.clientes.filter((x) => x.id !== id) } };
    });
  }

  @Patch('contatos/:id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos = camposContato(b, false);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`update app.pessoas set ${campos.map(([k], i) => `${k} = $${i + 2}`).join(', ')} where id = $1 and not eh_cliente returning id`,
        [id, ...campos.map(([, v]) => v)]);
      if (!r.rows[0]) throw new NotFoundException('Contato não encontrado.');
      const nome = campos.find(([k]) => k === 'nome')?.[1];
      if (nome) await c.query('update app.processo_partes set nome = $2 where pessoa_id = $1', [id, nome]);
      return { id };
    });
  }

  /** Liga um contato ao processo (advogado adverso, perito, testemunha...); cria o contato se vier só o nome. */
  @Post('processos/:id/contatos')
  async ligar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) processoId: string, @Body() b: Record<string, unknown>) {
    const papel = umDe(b.papel, 'o papel', PAPEIS)!;
    const pessoaId = uuid(b.pessoaId, 'o contato', { obrigatorio: false });
    const observacao = texto(b.observacao, 'a observação', { obrigatorio: false, max: 300 });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [processoId])).rowCount) throw new NotFoundException('Processo não encontrado.');
      let id = pessoaId;
      if (id) {
        if (!(await c.query('select 1 from app.pessoas where id = $1', [id])).rowCount) throw new NotFoundException('Contato não encontrado.');
        await c.query(`update app.pessoas set categorias = array(select distinct unnest(categorias || array[$2])) where id = $1`, [id, papel]);
      } else {
        const campos = camposContato({ ...b, categorias: [papel] }, true);
        const cols = [...campos.map(([k]) => k), 'eh_cliente', 'criado_por'];
        id = (await c.query<{ id: string }>(
          `insert into app.pessoas (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
          [...campos.map(([, v]) => v), false, ctx.usuarioId])).rows[0]!.id;
      }
      await c.query(
        `insert into app.processo_contatos (processo_id, pessoa_id, papel, observacao) values ($1, $2, $3, $4)
         on conflict (processo_id, pessoa_id, papel) do update set observacao = excluded.observacao`, [processoId, id, papel, observacao]);
      return { id };
    });
  }

  @Delete('processos/:id/contatos/:pessoaId/:papel')
  async desligar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) processoId: string,
                 @Param('pessoaId', ParseUUIDPipe) pessoaId: string, @Param('papel') papel: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'excluir', 'Você não tem permissão para excluir.');
      await c.query('delete from app.processo_contatos where processo_id = $1 and pessoa_id = $2 and papel = $3', [processoId, pessoaId, papel]);
      return { id: pessoaId };
    });
  }

  /** Checagem avulsa de conflito (formulários de cliente e de parte). */
  @Get('conflitos')
  async checar(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const nome = q.nome?.trim() || null;
    const documento = digitos(q.documento) || null;
    return this.banco.comEscritorio(ctx, (c) => conflitos(c, nome, documento, uuid(q.processoId, 'o processo', { obrigatorio: false })));
  }
}
