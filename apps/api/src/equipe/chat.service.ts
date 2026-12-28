import { Injectable, Logger } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { decifrar } from '../cifra.js';
import { config } from '../config.js';
import { mensagemChat } from './equipe.js';

/**
 * Alertas no Teams e no Slack (backlog 198): os alertas novos dos níveis escolhidos vão para os
 * canais configurados pelo sócio (Incoming Webhook do Slack ou fluxo de webhook do Teams). Só
 * alertas das últimas 2 horas, para um canal recém-ligado não receber o histórico todo.
 */
@Injectable()
export class ChatService {
  private readonly log = new Logger('Chat');

  constructor(private readonly banco: BancoService) {}

  async postar(url: string, corpo: unknown) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(15_000) })
      .catch((e: Error) => { throw new Error(`Sem conexão: ${e.message}`); });
    if (!r.ok) throw new Error(`O serviço respondeu HTTP ${r.status}`);
  }

  private link(a: { processo_id: string | null; prazo_id: string | null; intimacao_id: string | null; tarefa_id: string | null }, base: string) {
    if (a.intimacao_id) return `${base}/intimacoes/${a.intimacao_id}`;
    if (a.processo_id) return `${base}/processos/${a.processo_id}`;
    if (a.tarefa_id) return `${base}/tarefas`;
    if (a.prazo_id) return `${base}/prazos`;
    return `${base}/`;
  }

  async enviarPendentes(): Promise<number> {
    const fila = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; chave_dedup: string | null; nivel: string; titulo: string; corpo: string; destinatario: string; base: string | null;
      processo_id: string | null; prazo_id: string | null; intimacao_id: string | null; tarefa_id: string | null;
      webhooks: { id: string; tipo: 'slack' | 'teams'; url: string; niveis: string[] }[];
    }>(
      `select a.id, a.escritorio_id, a.chave_dedup, a.nivel::text nivel, a.titulo, a.corpo, u.nome destinatario, e.pagina_publica->>'endereco' base,
              a.processo_id, a.prazo_id, a.intimacao_id, a.tarefa_id,
              (select json_agg(json_build_object('id', w.id, 'tipo', w.tipo, 'url', w.url_cifrada, 'niveis', w.niveis))
                 from app.webhooks_chat w where w.escritorio_id = a.escritorio_id and w.ativo) webhooks
         from app.alertas a join app.usuarios u on u.id = a.destinatario_id join app.escritorios e on e.id = a.escritorio_id
        where a.chat_em is null and a.criado_em > now() - interval '2 hours'
          and exists (select 1 from app.webhooks_chat w where w.escritorio_id = a.escritorio_id and w.ativo and a.nivel::text = any(w.niveis))
          -- O mesmo aviso é gravado uma vez para cada sócio ou coordenador; o canal recebe uma vez só.
          and not exists (select 1 from app.alertas o where o.escritorio_id = a.escritorio_id and o.chave_dedup = a.chave_dedup
                                                       and o.id <> a.id and o.chat_em is not null)
        order by a.criado_em limit 50`)).rows);
    let n = 0;
    const jaPostados = new Set<string>();
    for (const a of fila) {
      if (a.chave_dedup) {
        const k = `${a.escritorio_id}:${a.chave_dedup}`;
        if (jaPostados.has(k)) {
          await this.banco.comoSistema((c) => c.query('update app.alertas set chat_em = now() where id = $1', [a.id]));
          continue;
        }
        jaPostados.add(k);
      }
      const base = (a.base || config.origemWeb).replace(/\/$/, '');
      for (const w of a.webhooks.filter((x) => x.niveis.includes(a.nivel))) {
        let erro: string | null = null;
        try {
          await this.postar(decifrar(w.url, 'webhook-chat'), mensagemChat(w.tipo, { nivel: a.nivel, titulo: a.titulo, corpo: a.corpo, destinatario: a.destinatario, link: this.link(a, base) }));
          n++;
        } catch (e) {
          erro = (e as Error).message.slice(0, 300);
          this.log.warn(`Webhook ${w.id}: ${erro}`);
        }
        await this.banco.comoSistema((c) => c.query('update app.webhooks_chat set ultimo_envio = now(), ultimo_erro = $2 where id = $1', [w.id, erro]));
      }
      await this.banco.comoSistema((c) => c.query('update app.alertas set chat_em = now() where id = $1', [a.id]));
    }
    return n;
  }
}
