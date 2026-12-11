import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, uuid } from '../validacao.js';

type Tipo = 'processo' | 'tarefa';
const tipoDe = (v: string): Tipo => {
  if (v !== 'processo' && v !== 'tarefa') throw new NotFoundException('Conversa não encontrada.');
  return v;
};
const coluna = (t: Tipo) => (t === 'processo' ? 'processo_id' : 'tarefa_id');

/**
 * Conversa interna da equipe (backlog 349) sobre o fio que já existia (app.comentarios, itens 35 e
 * 64): a lista das conversas em que a pessoa está, com o que ela ainda não leu, a resposta a uma
 * mensagem específica e o "lido" gravado ao abrir. O histórico continua no processo e na tarefa.
 * Respeita o sigilo: a RLS de comentários só mostra o que é de processo visível.
 */
@Controller('conversas')
@UseGuards(ContextoGuard)
export class ConversasController {
  constructor(private readonly banco: BancoService) {}

  /**
   * As conversas da pessoa: fios em que ela escreveu, foi citada, ou que são de processo ou tarefa
   * sob a responsabilidade dela. Não lido = mensagem de outra pessoa que ela ainda não abriu.
   */
  @Get()
  async lista(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `with meus as (
         select cm.* from app.comentarios cm
           left join app.processos p on p.id = cm.processo_id
           left join app.tarefas t on t.id = cm.tarefa_id
          where cm.autor_id = app.usuario_atual() or app.usuario_atual() = any(cm.mencoes)
             or p.responsavel_id = app.usuario_atual() or t.responsavel_id = app.usuario_atual() or t.revisor_id = app.usuario_atual()
       ), fios as (
         select distinct coalesce(processo_id, tarefa_id) id, case when processo_id is not null then 'processo' else 'tarefa' end tipo from meus
       )
       select f.tipo, f.id,
              coalesce(app.cnj_formatar(p.numero_cnj), t.titulo) titulo,
              case when f.tipo = 'tarefa' then app.cnj_formatar(tp.numero_cnj) end processo,
              ult.corpo ultima, ult.criado_em ultima_em, u.nome ultimo_autor,
              (select count(*)::int from app.comentarios x where coalesce(x.processo_id, x.tarefa_id) = f.id
                 and x.autor_id <> app.usuario_atual() and not (app.usuario_atual() = any(x.lido_por))) nao_lidas,
              (select count(*)::int from app.comentarios x where coalesce(x.processo_id, x.tarefa_id) = f.id
                 and app.usuario_atual() = any(x.mencoes) and not (app.usuario_atual() = any(x.lido_por))) mencoes_nao_lidas
         from fios f
         left join app.processos p on f.tipo = 'processo' and p.id = f.id
         left join app.tarefas t on f.tipo = 'tarefa' and t.id = f.id
         left join app.processos tp on tp.id = t.processo_id
         cross join lateral (select corpo, criado_em, autor_id from app.comentarios x where coalesce(x.processo_id, x.tarefa_id) = f.id
                              order by criado_em desc limit 1) ult
         join app.usuarios u on u.id = ult.autor_id
        where p.id is not null or t.id is not null
        order by (select count(*) from app.comentarios x where coalesce(x.processo_id, x.tarefa_id) = f.id
                    and x.autor_id <> app.usuario_atual() and not (app.usuario_atual() = any(x.lido_por))) > 0 desc,
                 ult.criado_em desc
        limit 100`)).rows);
  }

  /** Quantas mensagens a pessoa ainda não leu, para o menu. */
  @Get('resumo')
  async resumo(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ naoLidas: number }>(
      `select count(*)::int "naoLidas" from app.comentarios cm
         left join app.processos p on p.id = cm.processo_id
         left join app.tarefas t on t.id = cm.tarefa_id
        where cm.autor_id <> app.usuario_atual() and not (app.usuario_atual() = any(cm.lido_por))
          and (app.usuario_atual() = any(cm.mencoes) or p.responsavel_id = app.usuario_atual()
               or t.responsavel_id = app.usuario_atual() or t.revisor_id = app.usuario_atual()
               or exists (select 1 from app.comentarios eu where eu.autor_id = app.usuario_atual()
                            and coalesce(eu.processo_id, eu.tarefa_id) = coalesce(cm.processo_id, cm.tarefa_id)))`)).rows[0]!);
  }

  private async alvo(c: pg.PoolClient, tipo: Tipo, id: string) {
    const r = tipo === 'processo'
      ? (await c.query<{ titulo: string; processo_id: string | null; avisar: (string | null)[] }>(
        `select app.cnj_formatar(numero_cnj) titulo, id processo_id, array[responsavel_id] avisar from app.processos where id = $1`, [id])).rows[0]
      : (await c.query<{ titulo: string; processo_id: string | null; avisar: (string | null)[] }>(
        `select titulo, processo_id, array[responsavel_id, revisor_id] avisar from app.tarefas where id = $1`, [id])).rows[0];
    if (!r) throw new NotFoundException(tipo === 'processo' ? 'Processo não encontrado.' : 'Tarefa não encontrada.');
    return r;
  }

  /** O fio inteiro, com a mensagem a que cada uma responde; abrir marca tudo como lido. */
  @Get(':tipo/:id')
  async fio(@Contexto() ctx: ContextoRequisicao, @Param('tipo') t: string, @Param('id', ParseUUIDPipe) id: string) {
    const tipo = tipoDe(t);
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = await this.alvo(c, tipo, id);
      const mensagens = (await c.query(
        `select cm.id, cm.corpo, cm.criado_em, u.nome autor, cm.autor_id = app.usuario_atual() minha,
                cm.autor_id <> app.usuario_atual() and not (app.usuario_atual() = any(cm.lido_por)) nova,
                app.usuario_atual() = any(cm.mencoes) me_citou,
                cm.respondendo_a, ru.nome respondendo_a_autor, left(r.corpo, 140) respondendo_a_trecho,
                (select coalesce(array_agg(lu.nome order by lu.nome), '{}') from app.usuarios lu
                  where lu.id = any(cm.lido_por) and lu.id <> cm.autor_id) lida_por
           from app.comentarios cm join app.usuarios u on u.id = cm.autor_id
           left join app.comentarios r on r.id = cm.respondendo_a left join app.usuarios ru on ru.id = r.autor_id
          where cm.${coluna(tipo)} = $1 order by cm.criado_em`, [id])).rows;
      await c.query(
        `update app.comentarios set lido_por = array_append(lido_por, app.usuario_atual())
          where ${coluna(tipo)} = $1 and autor_id <> app.usuario_atual() and not (app.usuario_atual() = any(lido_por))`, [id]);
      return { tipo, id, titulo: a.titulo, processoId: a.processo_id, mensagens };
    });
  }

  /** Nova mensagem no fio, podendo responder a uma anterior; citados e o autor respondido recebem alerta. */
  @Post(':tipo/:id')
  async escrever(@Contexto() ctx: ContextoRequisicao, @Param('tipo') t: string, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const tipo = tipoDe(t);
    const corpo = texto(b.corpo, 'a mensagem', { max: 5000 })!;
    const respondendoA = uuid(b.respondendoA, 'a mensagem respondida', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = await this.alvo(c, tipo, id);
      let autorRespondido: string | null = null;
      if (respondendoA) {
        const r = (await c.query<{ autor_id: string }>(`select autor_id from app.comentarios where id = $1 and ${coluna(tipo)} = $2`, [respondendoA, id])).rows[0];
        if (!r) throw new BadRequestException('A mensagem respondida não é desta conversa.');
        autorRespondido = r.autor_id;
      }
      // Menção como no fio de sempre: "@Luísa" ou "@Luísa Martins".
      const pessoas = (await c.query<{ id: string; nome: string }>('select id, nome from app.usuarios where ativo')).rows;
      const minusc = corpo.toLowerCase();
      const mencoes = pessoas.filter((p) => minusc.includes(`@${p.nome.toLowerCase()}`) || minusc.includes(`@${p.nome.split(' ')[0]!.toLowerCase()}`)).map((p) => p.id);
      const novo = (await c.query<{ id: string }>(
        `insert into app.comentarios (${coluna(tipo)}, autor_id, corpo, mencoes, respondendo_a, lido_por)
         values ($1, app.usuario_atual(), $2, $3, $4, array[app.usuario_atual()]) returning id`, [id, corpo, mencoes, respondendoA])).rows[0]!.id;
      const eu = await quemSouEu(c);
      const destinos = new Set([...mencoes, autorRespondido, ...a.avisar].filter((x): x is string => !!x && x !== ctx.usuarioId));
      const onde = tipo === 'processo' ? `no processo ${a.titulo}` : `em "${a.titulo}"`;
      for (const d of destinos) {
        const citado = mencoes.includes(d);
        await alertar(c, {
          destinatarioId: d, nivel: citado ? 'alto' : 'informativo', tipo: citado ? 'mencao' : 'comentario',
          titulo: citado ? `${eu} citou você ${onde}` : d === autorRespondido ? `${eu} respondeu você ${onde}` : `Nova mensagem ${onde}`,
          corpo: corpo.length > 280 ? `${corpo.slice(0, 277)}…` : corpo,
          chave: `conversa:${novo}:${d}`, processoId: a.processo_id, ...(tipo === 'tarefa' ? { tarefaId: id } : {}),
        });
      }
      return { id: novo, mencoes: mencoes.length };
    });
  }
}
