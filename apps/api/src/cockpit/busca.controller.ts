import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';

export type TipoBuscaUnica = 'processo' | 'cliente' | 'pessoa' | 'prazo' | 'documento' | 'tarefa';

export interface ItemBuscaUnica {
  tipo: TipoBuscaUnica;
  id: string;
  titulo: string;
  detalhe: string;
  href: string;
}

/**
 * Busca única do escritório (backlog 449): processo, cliente, pessoa/contato, prazo, documento
 * (inclusive conteúdo indexado em tsvector) e tarefa em uma única consulta no servidor, respeitando
 * a RLS e o sigilo de cada usuário.
 */
@Controller('busca')
@UseGuards(ContextoGuard)
export class BuscaController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async buscar(@Contexto() ctx: ContextoRequisicao, @Query('q') qBruto?: string) {
    const q = (qBruto ?? '').trim().slice(0, 120);
    if (q.length < 2) return { itens: [] as ItemBuscaUnica[] };
    const digitos = q.replace(/\D/g, '');
    const like = `%${q}%`;

    return this.banco.comEscritorio(ctx, async (c) => {
      const processos = (await c.query<{
        id: string; numero_cnj: string; classe: string | null; tribunal: string | null; clientes: string | null;
      }>(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, t.sigla tribunal,
                (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente) clientes
           from app.processos pr
           left join ref.tribunais t on t.id = pr.tribunal_id
          where pr.excluido_em is null
            and (
              ($2 <> '' and pr.numero_cnj like '%' || $2 || '%')
              or app.sem_acento(lower(coalesce(pr.classe, '') || ' ' || coalesce(pr.assunto, '') || ' ' || coalesce(pr.orgao_julgador, ''))) like app.sem_acento(lower($1))
              or exists (select 1 from app.processo_partes pp where pp.processo_id = pr.id and app.sem_acento(lower(pp.nome)) like app.sem_acento(lower($1)))
            )
          order by pr.atualizado_em desc limit 6`,
        [like, digitos])).rows;

      const clientes = (await c.query<{ id: string; nome: string; cidade: string | null; uf: string | null; processos: number }>(
        `select pe.id, pe.nome, pe.cidade, pe.uf::text uf,
                (select count(distinct pp.processo_id)::int from app.processo_partes pp
                   join app.processos pr on pr.id = pp.processo_id and pr.excluido_em is null and pr.status <> 'arquivado'
                  where pp.pessoa_id = pe.id and pp.eh_cliente) processos
           from app.pessoas pe
          where pe.eh_cliente and pe.excluido_em is null
            and (
              app.sem_acento(lower(pe.nome || ' ' || coalesce(pe.email, '') || ' ' || coalesce(pe.cidade, ''))) like app.sem_acento(lower($1))
              or ($2 <> '' and coalesce(pe.documento, '') like '%' || $2 || '%')
            )
          order by pe.nome limit 5`,
        [like, digitos])).rows;

      const pessoas = (await c.query<{ id: string; nome: string; categoria: string | null; email: string | null; telefone: string | null }>(
        `select pe.id, pe.nome, pe.profissao categoria, pe.email, pe.telefone
           from app.pessoas pe
          where not pe.eh_cliente and pe.excluido_em is null
            and (
              app.sem_acento(lower(pe.nome || ' ' || coalesce(pe.email, '') || ' ' || coalesce(pe.profissao, ''))) like app.sem_acento(lower($1))
              or ($2 <> '' and coalesce(pe.documento, '') like '%' || $2 || '%')
            )
          order by pe.nome limit 5`,
        [like, digitos])).rows;

      const prazos = (await c.query<{
        id: string; processo_id: string; descricao: string; data_vencimento: string; status: string; numero_cnj: string;
      }>(
        `select pz.id, pz.processo_id, pz.descricao, pz.data_vencimento::text data_vencimento, pz.status::text status,
                app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.prazos pz
           join app.processos pr on pr.id = pz.processo_id and pr.excluido_em is null
          where app.sem_acento(lower(pz.descricao)) like app.sem_acento(lower($1))
             or ($2 <> '' and pr.numero_cnj like '%' || $2 || '%')
          order by (pz.status = 'aberto') desc, pz.data_vencimento asc limit 5`,
        [like, digitos])).rows;

      const documentos = (await c.query<{
        id: string; nome_arquivo: string; descricao: string | null; numero_cnj: string | null;
      }>(
        `select d.id, d.nome_arquivo, d.descricao, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.documentos d
           left join app.processos pr on pr.id = d.processo_id
          where d.excluido_em is null
            and (
              app.sem_acento(lower(d.nome_arquivo || ' ' || coalesce(d.descricao, ''))) like app.sem_acento(lower($1))
              or (d.busca is not null and d.busca @@ plainto_tsquery('portuguese', $2))
            )
          order by d.criado_em desc limit 5`,
        [like, q])).rows;

      const tarefas = (await c.query<{
        id: string; titulo: string; processo_id: string | null; responsavel: string | null; numero_cnj: string | null;
      }>(
        `select t.id, t.titulo, t.processo_id, u.nome responsavel, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.tarefas t
           left join app.usuarios u on u.id = t.responsavel_id
           left join app.processos pr on pr.id = t.processo_id
          where t.status <> 'cancelada'
            and app.sem_acento(lower(t.titulo || ' ' || coalesce(t.descricao, ''))) like app.sem_acento(lower($1))
          order by (t.status <> 'concluida') desc, t.criado_em desc limit 5`,
        [like])).rows;

      const itens: ItemBuscaUnica[] = [
        ...processos.map((p) => ({
          tipo: 'processo' as const,
          id: p.id,
          titulo: p.numero_cnj,
          detalhe: [p.clientes, p.classe, p.tribunal].filter(Boolean).join(' · '),
          href: `/processos/${p.id}`,
        })),
        ...clientes.map((cl) => ({
          tipo: 'cliente' as const,
          id: cl.id,
          titulo: cl.nome,
          detalhe: [cl.processos ? `${cl.processos} processo(s)` : null, cl.cidade ? `${cl.cidade}${cl.uf ? `/${cl.uf}` : ''}` : null].filter(Boolean).join(' · '),
          href: `/clientes/${cl.id}`,
        })),
        ...prazos.map((pz) => ({
          tipo: 'prazo' as const,
          id: pz.id,
          titulo: pz.descricao,
          detalhe: `${pz.data_vencimento.split('-').reverse().join('/')} · ${pz.numero_cnj}${pz.status !== 'aberto' ? ` · ${pz.status}` : ''}`,
          href: `/processos/${pz.processo_id}`,
        })),
        ...documentos.map((d) => ({
          tipo: 'documento' as const,
          id: d.id,
          titulo: d.nome_arquivo,
          detalhe: [d.descricao, d.numero_cnj].filter(Boolean).join(' · '),
          href: `/documento/${d.id}`,
        })),
        ...pessoas.map((pe) => ({
          tipo: 'pessoa' as const,
          id: pe.id,
          titulo: pe.nome,
          detalhe: [pe.categoria, pe.email, pe.telefone].filter(Boolean).join(' · '),
          href: '/contatos',
        })),
        ...tarefas.map((t) => ({
          tipo: 'tarefa' as const,
          id: t.id,
          titulo: t.titulo,
          detalhe: [t.responsavel, t.numero_cnj].filter(Boolean).join(' · '),
          href: t.processo_id ? `/processos/${t.processo_id}` : '/tarefas',
        })),
      ];

      return { itens };
    });
  }
}
