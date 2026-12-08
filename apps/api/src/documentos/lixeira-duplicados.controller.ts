import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { eliminarArquivoLocal } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { inteiro, umDe, uuid } from '../validacao.js';
import { acharDuplicadosPessoas, acharDuplicadosProcessos } from './duplicados.js';

const TIPOS_LIXEIRA = ['documento', 'processo', 'pessoa', 'lancamento'] as const;
type TipoLixeira = (typeof TIPOS_LIXEIRA)[number];

const TABELA_TIPO: Record<TipoLixeira, string> = {
  documento: 'documentos',
  processo: 'processos',
  pessoa: 'pessoas',
  lancamento: 'lancamentos',
};

interface FkRef { tabela: string; coluna: string; tem_id: boolean }
interface MovidoGrupo { tabela: string; coluna: string; ids: string[] }

/**
 * Lixeira com restauração e prazo de guarda (backlog 428) e detecção/mesclagem reversível de
 * cadastros duplicados de clientes e processos (backlog 429).
 */
@Controller()
@UseGuards(ContextoGuard)
export class LixeiraDuplicadosController {
  constructor(private readonly banco: BancoService) {}

  // --- 428: Lixeira por coluna (documentos, processos, pessoas e lançamentos) -------------------

  @Get('lixeira')
  async listarLixeira(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const prazoDias = (await c.query<{ lixeira_dias: number }>(
        'select lixeira_dias from app.escritorios where id = app.tenant_atual()')).rows[0]?.lixeira_dias ?? 30;
      const podeFin = (await c.query<{ ok: boolean }>(`select app.pode('financeiro') ok`)).rows[0]?.ok ?? false;

      const [docs, procs, pessoas, lancs] = await Promise.all([
        c.query<{ id: string; titulo: string; detalhe: string | null; excluido_em: string; excluido_por: string | null }>(
          `select d.id, d.nome_arquivo titulo, d.descricao detalhe, d.excluido_em, u.nome excluido_por
             from app.documentos d left join app.usuarios u on u.id = d.excluido_por
            where d.excluido_em is not null order by d.excluido_em desc limit 200`),
        c.query<{ id: string; titulo: string; detalhe: string | null; excluido_em: string; excluido_por: string | null }>(
          `select pr.id, app.cnj_formatar(pr.numero_cnj) titulo, concat_ws(' · ', pr.classe, pr.orgao_julgador) detalhe, pr.excluido_em, u.nome excluido_por
             from app.processos pr left join app.usuarios u on u.id = pr.excluido_por
            where pr.excluido_em is not null order by pr.excluido_em desc limit 200`),
        c.query<{ id: string; titulo: string; detalhe: string | null; excluido_em: string; excluido_por: string | null }>(
          `select pe.id, pe.nome titulo, pe.documento detalhe, pe.excluido_em, u.nome excluido_por
             from app.pessoas pe left join app.usuarios u on u.id = pe.excluido_por
            where pe.excluido_em is not null order by pe.excluido_em desc limit 200`),
        podeFin
          ? c.query<{ id: string; titulo: string; detalhe: string | null; excluido_em: string; excluido_por: string | null }>(
            `select l.id, l.descricao titulo, concat_ws(' · ', l.natureza, l.valor::text) detalhe, l.excluido_em, u.nome excluido_por
               from app.lancamentos l left join app.usuarios u on u.id = l.excluido_por
              where l.excluido_em is not null order by l.excluido_em desc limit 200`)
          : Promise.resolve({ rows: [] }),
      ]);

      // O driver devolve timestamptz como Date, e não como texto: o tipo declarado nas consultas diz
      // `string`, mas em tempo de execução chega um objeto. Normalizar aqui é o que evita o
      // `.localeCompare` de um Date logo abaixo — que estourava e virava "erro inesperado".
      const iso = (v: string | Date) => (v instanceof Date ? v.toISOString() : String(v));
      const somarDias = (v: string | Date) => new Date(new Date(iso(v)).getTime() + prazoDias * 86_400_000).toISOString();
      const itens = [
        ...docs.rows.map((r) => ({ ...r, excluido_em: iso(r.excluido_em), tipo: 'documento' as const, expira_em: somarDias(r.excluido_em) })),
        ...procs.rows.map((r) => ({ ...r, excluido_em: iso(r.excluido_em), tipo: 'processo' as const, expira_em: somarDias(r.excluido_em) })),
        ...pessoas.rows.map((r) => ({ ...r, excluido_em: iso(r.excluido_em), tipo: 'pessoa' as const, expira_em: somarDias(r.excluido_em) })),
        ...lancs.rows.map((r) => ({ ...r, excluido_em: iso(r.excluido_em), tipo: 'lancamento' as const, expira_em: somarDias(r.excluido_em) })),
      ].sort((a, b) => b.excluido_em.localeCompare(a.excluido_em));

      return { prazoDias, itens };
    });
  }

  @Patch('lixeira/prazo')
  async definirPrazo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dias = inteiro(b.dias, 'O prazo de guarda da lixeira (dias)', { min: 7, max: 365 });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      await c.query('update app.escritorios set lixeira_dias = $1 where id = app.tenant_atual()', [dias]);
      return { prazoDias: dias };
    });
  }

  @Post('lixeira/:tipo/:id/mover')
  @HttpCode(200)
  async moverParaLixeira(@Contexto() ctx: ContextoRequisicao, @Param('tipo') tipoBruto: string, @Param('id', ParseUUIDPipe) id: string) {
    const tipo = umDe(tipoBruto, 'o tipo do item', TIPOS_LIXEIRA)!;
    const tabela = TABELA_TIPO[tipo];
    return this.banco.comEscritorio(ctx, async (c) => {
      if (tipo !== 'documento') {
        exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      }
      if (tipo === 'lancamento') {
        await exigirPermissao(c, 'financeiro', 'Você não tem permissão para excluir lançamentos financeiros.');
      }
      const r = await c.query(
        `update app.${tabela} set excluido_em = now(), excluido_por = app.usuario_atual()
          where id = $1 and excluido_em is null returning id`,
        [id]);
      if (!r.rows[0]) throw new NotFoundException('Item não encontrado ou já está na lixeira.');
      return { id, tipo, naLixeira: true };
    });
  }

  @Post('lixeira/:tipo/:id/restaurar')
  @HttpCode(200)
  async restaurar(@Contexto() ctx: ContextoRequisicao, @Param('tipo') tipoBruto: string, @Param('id', ParseUUIDPipe) id: string) {
    const tipo = umDe(tipoBruto, 'o tipo do item', TIPOS_LIXEIRA)!;
    const tabela = TABELA_TIPO[tipo];
    return this.banco.comEscritorio(ctx, async (c) => {
      if (tipo === 'lancamento') {
        await exigirPermissao(c, 'financeiro', 'Você não tem permissão para restaurar lançamentos financeiros.');
      }
      const r = await c.query(
        `update app.${tabela} set excluido_em = null, excluido_por = null
          where id = $1 and excluido_em is not null returning id`,
        [id]);
      if (!r.rows[0]) throw new NotFoundException('Item não encontrado na lixeira.');
      await c.query(`select audit.evento(app.tenant_atual(), app.usuario_atual(), 'item_restaurado', $1::jsonb)`, [
        JSON.stringify({ tipo, id }),
      ]);
      return { id, tipo, restaurado: true };
    });
  }

  /** Elimina definitivamente da lixeira os documentos cujo prazo de guarda já venceu. */
  @Post('lixeira/esvaziar')
  @HttpCode(200)
  async esvaziarVencidos(@Contexto() ctx: ContextoRequisicao) {
    const removidos = await this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const dias = (await c.query<{ lixeira_dias: number }>(
        'select lixeira_dias from app.escritorios where id = app.tenant_atual()')).rows[0]?.lixeira_dias ?? 30;
      const docs = (await c.query<{ id: string; storage_key: string }>(
        `select id, storage_key from app.documentos
          where excluido_em is not null and excluido_em < now() - make_interval(days => $1)`, [dias])).rows;
      for (const d of docs) {
        await c.query('delete from app.documentos where id = $1', [d.id]);
      }
      return docs;
    });
    for (const d of removidos) eliminarArquivoLocal(d.storage_key);
    return { documentosEliminados: removidos.length };
  }

  // --- 429: Duplicados achados e juntados (reversível) ------------------------------------------

  @Get('duplicados')
  async listarDuplicados(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const [pessoas, processos, mesclagens] = await Promise.all([
        c.query<{ id: string; nome: string; documento: string | null; email: string | null; telefone: string | null }>(
          'select id, nome, documento, email, telefone from app.pessoas where excluido_em is null order by criado_em limit 1000'),
        c.query<{ id: string; numero_cnj: string; classe: string | null; orgao_julgador: string | null; cliente: string | null }>(
          `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.orgao_julgador,
                  (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente) cliente
             from app.processos pr where pr.excluido_em is null order by pr.criado_em limit 1000`),
        c.query(
          `select m.id, m.tipo, m.principal_id, m.secundario_id, m.movidos, m.criado_em, m.revertida_em,
                  u.nome criado_por, ur.nome revertida_por
             from app.mesclagens m
             left join app.usuarios u on u.id = m.criado_por
             left join app.usuarios ur on ur.id = m.revertida_por
            order by m.criado_em desc limit 50`),
      ]);
      return {
        pessoas: acharDuplicadosPessoas(pessoas.rows),
        processos: acharDuplicadosProcessos(processos.rows),
        mesclagens: mesclagens.rows,
      };
    });
  }

  /** Descobre dinamicamente no catálogo do Postgres todas as FKs em app.* que apontam para pessoas ou processos. */
  private async referenciasPara(c: pg.PoolClient, alvoTabela: 'pessoas' | 'processos'): Promise<FkRef[]> {
    const r = await c.query<FkRef>(
      `select cls.relname tabela, att.attname coluna,
              exists (select 1 from pg_attribute a2 where a2.attrelid = cls.oid and a2.attname = 'id' and not a2.attisdropped) tem_id
         from pg_constraint con
         join pg_class cls on cls.oid = con.conrelid
         join pg_namespace nsp on nsp.oid = cls.relnamespace
         join pg_class ref_cls on ref_cls.oid = con.confrelid
         join pg_namespace ref_nsp on ref_nsp.oid = ref_cls.relnamespace
         join unnest(con.conkey) with ordinality as ck(attnum, ord) on true
         join pg_attribute att on att.attrelid = cls.oid and att.attnum = ck.attnum
        where con.contype = 'f'
          and nsp.nspname = 'app'
          and ref_nsp.nspname = 'app'
          and ref_cls.relname = $1
          and att.attname <> 'escritorio_id'
        order by cls.relname, att.attname`,
      [alvoTabela]);
    return r.rows;
  }

  @Post('duplicados/mesclar')
  @HttpCode(200)
  async mesclar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo de cadastro', ['pessoa', 'processo'] as const)!;
    const principalId = uuid(b.principalId, 'o cadastro principal')!;
    const secundarioId = uuid(b.secundarioId, 'o cadastro duplicado')!;
    if (principalId === secundarioId) throw new BadRequestException('Escolha dois cadastros diferentes para juntar.');

    const tabelaAlvo = tipo === 'pessoa' ? 'pessoas' : 'processos';

    // Descobre as FKs e faz a movimentação numa transação com SAVEPOINT por linha para nunca perder
    // dado nem abortar quando uma tabela de ligação já tem o principal vinculado (23505).
    const refs = await this.banco.comoSistema((c) => this.referenciasPara(c, tabelaAlvo));

    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const ambos = (await c.query<{ id: string }>(
        `select id from app.${tabelaAlvo} where id in ($1, $2) and excluido_em is null`, [principalId, secundarioId])).rows;
      if (ambos.length < 2) throw new NotFoundException('Um dos cadastros não foi encontrado ou já está na lixeira.');

      const movidos: MovidoGrupo[] = [];
      const vistoRef = new Set<string>();
      for (const ref of refs) {
        const chave = `${ref.tabela}.${ref.coluna}`;
        if (vistoRef.has(chave)) continue;
        vistoRef.add(chave);
        if (!/^[a-z0-9_]+$/.test(ref.tabela) || !/^[a-z0-9_]+$/.test(ref.coluna)) continue;

        if (ref.tem_id) {
          const linhas = (await c.query<{ id: string }>(
            `select id from app.${ref.tabela} where ${ref.coluna} = $1`, [secundarioId])).rows;
          const idsMovidos: string[] = [];
          for (const l of linhas) {
            await c.query('savepoint sp_mescla');
            try {
              await c.query(`update app.${ref.tabela} set ${ref.coluna} = $1 where id = $2`, [principalId, l.id]);
              await c.query('release savepoint sp_mescla');
              idsMovidos.push(l.id);
            } catch (erro) {
              await c.query('rollback to savepoint sp_mescla');
              await c.query('release savepoint sp_mescla');
              if ((erro as { code?: string }).code !== '23505' && (erro as { code?: string }).code !== '23514') throw erro;
            }
          }
          if (idsMovidos.length) movidos.push({ tabela: ref.tabela, coluna: ref.coluna, ids: idsMovidos });
        } else {
          await c.query('savepoint sp_mescla_tab');
          try {
            await c.query(`update app.${ref.tabela} set ${ref.coluna} = $1 where ${ref.coluna} = $2`, [principalId, secundarioId]);
            await c.query('release savepoint sp_mescla_tab');
          } catch (erro) {
            await c.query('rollback to savepoint sp_mescla_tab');
            await c.query('release savepoint sp_mescla_tab');
            if ((erro as { code?: string }).code !== '23505' && (erro as { code?: string }).code !== '23514') throw erro;
          }
        }
      }

      await c.query(
        `update app.${tabelaAlvo} set excluido_em = now(), excluido_por = app.usuario_atual() where id = $1`,
        [secundarioId]);
      const reg = (await c.query<{ id: string }>(
        `insert into app.mesclagens (tipo, principal_id, secundario_id, movidos) values ($1, $2, $3, $4) returning id`,
        [tipo, principalId, secundarioId, JSON.stringify(movidos)])).rows[0]!;
      await c.query(`select audit.evento(app.tenant_atual(), app.usuario_atual(), 'duplicado_mesclado', $1::jsonb)`, [
        JSON.stringify({ mesclagem_id: reg.id, tipo, principal_id: principalId, secundario_id: secundarioId, grupos_movidos: movidos.length }),
      ]);
      return { id: reg.id, movidos };
    });
  }

  @Post('duplicados/mesclagens/:id/reverter')
  @HttpCode(200)
  async reverter(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const m = (await c.query<{ id: string; tipo: 'pessoa' | 'processo'; principal_id: string; secundario_id: string; movidos: MovidoGrupo[]; revertida_em: string | null }>(
        'select id, tipo, principal_id, secundario_id, movidos, revertida_em from app.mesclagens where id = $1', [id])).rows[0];
      if (!m) throw new NotFoundException('Mesclagem não encontrada.');
      if (m.revertida_em) throw new BadRequestException('Esta mesclagem já foi revertida.');

      const tabelaAlvo = m.tipo === 'pessoa' ? 'pessoas' : 'processos';
      await c.query(`update app.${tabelaAlvo} set excluido_em = null, excluido_por = null where id = $1`, [m.secundario_id]);

      let revertidos = 0;
      for (const g of m.movidos) {
        if (!/^[a-z0-9_]+$/.test(g.tabela) || !/^[a-z0-9_]+$/.test(g.coluna) || !g.ids.length) continue;
        const r = await c.query(
          `update app.${g.tabela} set ${g.coluna} = $1 where ${g.coluna} = $2 and id = any($3::uuid[])`,
          [m.secundario_id, m.principal_id, g.ids]);
        revertidos += r.rowCount ?? 0;
      }

      await c.query('update app.mesclagens set revertida_em = now(), revertida_por = app.usuario_atual() where id = $1', [id]);
      await c.query(`select audit.evento(app.tenant_atual(), app.usuario_atual(), 'mesclagem_revertida', $1::jsonb)`, [
        JSON.stringify({ mesclagem_id: id, tipo: m.tipo, revertidos }),
      ]);
      return { ok: true, revertidos };
    });
  }
}
