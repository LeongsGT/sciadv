import { BadRequestException, Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { BancoService } from './banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from './auth/contexto.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Modo offline do app de desktop (backlog 13). Com o servidor no ar, o app guarda (cifrado, no
 * computador) um pacote com o essencial da pessoa; sem servidor, mostra esse pacote e anota tarefas
 * novas, que chegam aqui quando o servidor volta, uma vez só (id gerado no computador).
 */
@Controller('offline')
@UseGuards(ContextoGuard)
export class OfflineController {
  constructor(private readonly banco: BancoService) {}

  @Get('pacote')
  async pacote(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const base = (await c.query<{ nome: string; escritorio: string; hoje: string }>(
        `select u.nome, e.nome escritorio, (now() at time zone e.fuso_horario)::date::text hoje
           from app.usuarios u join app.escritorios e on e.id = u.escritorio_id where u.id = app.usuario_atual()`)).rows[0];
      const prazos = (await c.query(
        `select p.id, p.descricao, p.data_vencimento::text data_vencimento, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                (select string_agg(pe.nome, ', ') from app.processo_partes pp join app.pessoas pe on pe.id = pp.pessoa_id
                  where pp.processo_id = pr.id and pe.eh_cliente) clientes
           from app.prazos p join app.processos pr on pr.id = p.processo_id
          where p.status = 'aberto' and p.responsavel_id = app.usuario_atual() and p.data_vencimento <= $1::date + 45
          order by p.data_vencimento limit 300`, [base!.hoje])).rows;
      const eventos = (await c.query(
        `select ev.id, ev.tipo, ev.titulo, (ev.inicio at time zone e.fuso_horario)::date::text data,
                to_char(ev.inicio at time zone e.fuso_horario, 'HH24:MI') hora_inicio, to_char(ev.fim at time zone e.fuso_horario, 'HH24:MI') hora_fim,
                ev.endereco, ev.link_sala, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.eventos ev join app.escritorios e on e.id = ev.escritorio_id left join app.processos pr on pr.id = ev.processo_id
          where ev.cancelado_em is null and (ev.inicio at time zone e.fuso_horario)::date between $1::date - 1 and $1::date + 30
            and (ev.criado_por = app.usuario_atual() or exists (select 1 from app.evento_participantes ep where ep.evento_id = ev.id and ep.usuario_id = app.usuario_atual()))
          order by ev.inicio limit 300`, [base!.hoje])).rows;
      const tarefas = (await c.query(
        `select t.id, t.titulo, t.status, (t.data_interna at time zone e.fuso_horario)::date::text data, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.tarefas t join app.escritorios e on e.id = t.escritorio_id left join app.processos pr on pr.id = t.processo_id
          where t.responsavel_id = app.usuario_atual() and t.status not in ('concluida', 'cancelada')
          order by t.data_interna nulls last limit 300`)).rows;
      const clientes = (await c.query(
        `select id, nome, telefone, whatsapp, email from app.pessoas where eh_cliente and ativo order by lower(nome) limit 2000`)).rows;
      return { geradoEm: new Date().toISOString(), hoje: base!.hoje, usuario: base!.nome, escritorio: base!.escritorio, prazos, eventos, tarefas, clientes };
    });
  }

  /** Tarefas anotadas sem servidor. Repetir o envio não duplica. */
  @Post('sincronizar')
  @HttpCode(200)
  async sincronizar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const itens = Array.isArray(b.itens) ? (b.itens as Record<string, unknown>[]) : null;
    if (!itens) throw new BadRequestException('Nada para sincronizar.');
    if (itens.length > 500) throw new BadRequestException('No máximo 500 itens por vez.');
    const validos = itens.map((i) => {
      const titulo = typeof i.titulo === 'string' ? i.titulo.trim().slice(0, 300) : '';
      if (!UUID.test(String(i.id)) || i.tipo !== 'tarefa' || !titulo) throw new BadRequestException('Item offline inválido.');
      const criado = new Date(String(i.criadoEm));
      return {
        id: String(i.id), titulo, criadoEm: Number.isNaN(criado.getTime()) ? new Date() : criado,
        descricao: typeof i.descricao === 'string' ? i.descricao.trim().slice(0, 5000) || null : null,
        data: typeof i.data === 'string' && DATA.test(i.data) ? i.data : null,
      };
    });
    return this.banco.comEscritorio(ctx, async (c) => {
      let novos = 0;
      for (const i of validos) {
        const r = await c.query(
          `insert into app.offline_sincronizados (id, usuario_id, tipo, criado_offline) values ($1, app.usuario_atual(), 'tarefa', $2)
           on conflict (id) do nothing returning id`, [i.id, i.criadoEm]);
        if (!r.rowCount) continue;
        const t = await c.query<{ id: string }>(
          `insert into app.tarefas (titulo, descricao, responsavel_id, data_interna, criado_por)
           select $1, $2, app.usuario_atual(), case when $3::date is null then null else ($3::date + time '18:00') at time zone e.fuso_horario end, app.usuario_atual()
             from app.escritorios e where e.id = app.tenant_atual() returning id`,
          [i.titulo, [i.descricao, `Anotada sem conexão com o servidor em ${i.criadoEm.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`].filter(Boolean).join('\n\n'), i.data]);
        await c.query('update app.offline_sincronizados set resultado_id = $2 where id = $1', [i.id, t.rows[0]!.id]);
        novos++;
      }
      if (novos) await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)', ['offline_sincronizado', { tarefas: novos }]);
      return { recebidos: validos.length, novos };
    });
  }
}
