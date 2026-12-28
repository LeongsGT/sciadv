import { lookup } from 'node:dns/promises';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { decifrar } from '../cifra.js';
import { assinarWebhook, comFusoBrasilia, entregue, ipPrivado, proximaTentativa } from './integracoes3.js';

// Rotinas das integrações da terceira rodada (backlog 283 e 288): entrega dos webhooks com novas
// tentativas, evento de prazo vencendo e o rastreio dos Correios.

const modoTeste = () => process.env.SCIADV_INTEGRACOES_TESTE === 'sim';

/** O endereço do webhook precisa ser público (https), para não virar porta de entrada na rede do escritório. */
export { modoTeste };

export async function conferirUrlWebhook(url: string): Promise<void> {
  let u: URL;
  try { u = new URL(url); } catch { throw new BadRequestException('Endereço inválido.'); }
  if (modoTeste() && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return;
  if (u.protocol !== 'https:') throw new BadRequestException('Use um endereço https.');
  let ips: string[];
  try { ips = (await lookup(u.hostname, { all: true })).map((x) => x.address); } catch { throw new BadRequestException('O endereço não foi encontrado (DNS).'); }
  if (!ips.length || ips.some(ipPrivado)) throw new BadRequestException('O endereço aponta para a rede interna: não é permitido.');
}

/** Endereço da API dos Correios; nos testes, o servidor falso que a configuração indicar. */
const correiosUrl = (cfg: { url?: string }) => (modoTeste() && cfg.url) || process.env.SCIADV_CORREIOS_URL || 'https://api.correios.com.br';

@Injectable()
export class Integracoes3Service {
  private readonly log = new Logger('Integracoes');
  private tokensCorreios = new Map<string, { token: string; expira: number }>();
  constructor(private readonly banco: BancoService) {}

  /** Entrega as pendentes cujo horário chegou (até 50 por rodada). */
  async entregarWebhooks(): Promise<number> {
    const fila = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; webhook_id: string; evento: string; payload: object; tentativas: number; url: string; segredo_cifrado: string }>(
      `select e.id, e.escritorio_id, e.webhook_id, e.evento, e.payload, e.tentativas, w.url, w.segredo_cifrado
         from app.webhook_entregas e join app.webhooks w on w.id = e.webhook_id
        where e.situacao = 'pendente' and e.proxima_tentativa_em <= now() and w.ativo order by e.id limit 50`)).rows);
    let n = 0;
    for (const e of fila) {
      const corpo = JSON.stringify(e.payload);
      let status: number | null = null;
      let erro: string | null = null;
      try {
        await conferirUrlWebhook(e.url);
        const r = await fetch(e.url, {
          method: 'POST', body: corpo, redirect: 'manual', signal: AbortSignal.timeout(10_000),
          headers: { 'content-type': 'application/json', 'user-agent': 'SciAdv-Webhooks/1', 'x-sciadv-evento': e.evento,
            'x-sciadv-entrega': String(e.id), 'x-sciadv-assinatura': assinarWebhook(decifrar(e.segredo_cifrado, 'webhook'), corpo) },
        });
        status = r.status;
        if (!r.ok) erro = `Resposta ${r.status}`;
      } catch (x) {
        erro = (x as Error).message.slice(0, 300);
      }
      const tentativas = e.tentativas + 1;
      await this.banco.comoSistema(async (c) => {
        if (!erro) {
          await c.query(`update app.webhook_entregas set situacao = 'entregue', tentativas = $2, resposta_status = $3, erro = null, entregue_em = now() where id = $1`, [e.id, tentativas, status]);
          await c.query('update app.webhooks set falhas_seguidas = 0 where id = $1', [e.webhook_id]);
          n++;
          return;
        }
        const proxima = proximaTentativa(tentativas);
        await c.query(
          `update app.webhook_entregas set situacao = $2, tentativas = $3, resposta_status = $4, erro = $5, proxima_tentativa_em = coalesce($6, proxima_tentativa_em) where id = $1`,
          [e.id, proxima ? 'pendente' : 'falhou', tentativas, status, erro, proxima]);
        // Muitas falhas seguidas: desliga o webhook e avisa os sócios.
        const w = (await c.query<{ falhas_seguidas: number; nome: string }>('update app.webhooks set falhas_seguidas = falhas_seguidas + 1 where id = $1 returning falhas_seguidas, nome', [e.webhook_id])).rows[0]!;
        if (w.falhas_seguidas >= 20) {
          await c.query('update app.webhooks set ativo = false where id = $1', [e.webhook_id]);
          await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             select $1, u.id, 'alto', 'webhook', left('Webhook desligado: ' || $2, 200), 'Falhou 20 vezes seguidas. Confira o endereço e ligue de novo em Equipe › Integrações.', 'webhook_off:' || $3 || ':' || current_date
               from app.usuarios u where u.escritorio_id = $1 and u.ativo and u.papel = 'socio_admin' on conflict do nothing`, [e.escritorio_id, w.nome, e.webhook_id]);
        }
      });
    }
    return n;
  }

  /** Evento "prazo.vencendo": 3 dias antes, 1 dia antes e no dia (uma vez cada). */
  async emitirPrazosVencendo(): Promise<void> {
    await this.banco.comoSistema((c) => c.query(
      `select app.emitir_evento(pz.escritorio_id, 'prazo.vencendo', 'prazo:' || pz.id || ':' || (pz.data_vencimento - h.hoje),
              jsonb_build_object('prazo_id', pz.id, 'descricao', pz.descricao, 'vencimento', pz.data_vencimento, 'dias', pz.data_vencimento - h.hoje,
                                 'processo_id', pz.processo_id, 'numero', app.cnj_formatar(pr.numero_cnj), 'responsavel', u.nome))
         from app.prazos pz join app.processos pr on pr.id = pz.processo_id left join app.usuarios u on u.id = pz.responsavel_id
         join lateral (select (now() at time zone e.fuso_horario)::date hoje from app.escritorios e where e.id = pz.escritorio_id) h on true
        where pz.status = 'aberto' and pz.data_vencimento - h.hoje in (0, 1, 3)
          and exists (select 1 from app.webhooks w where w.escritorio_id = pz.escritorio_id and w.ativo and 'prazo.vencendo' = any (w.eventos))`));
  }

  // --- 288: Correios ------------------------------------------------------------------------------

  private async tokenCorreios(escritorioId: string, cfg: { usuario: string; codigo_cifrado: string; cartao: string; url?: string }): Promise<string> {
    const guardado = this.tokensCorreios.get(escritorioId);
    if (guardado && guardado.expira > Date.now() + 60_000) return guardado.token;
    const r = await fetch(`${correiosUrl(cfg)}/token/v1/autentica/cartaopostagem`, {
      method: 'POST', signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${cfg.usuario}:${decifrar(cfg.codigo_cifrado, 'correios')}`).toString('base64')}` },
      body: JSON.stringify({ numero: cfg.cartao }),
    });
    if (!r.ok) throw new Error(r.status === 401 ? 'Usuário ou código de acesso dos Correios recusado.' : `Correios responderam ${r.status} no acesso.`);
    const j = await r.json() as { token: string; expiraEm?: string };
    this.tokensCorreios.set(escritorioId, { token: j.token, expira: j.expiraEm ? Date.parse(j.expiraEm) : Date.now() + 3_600_000 });
    return j.token;
  }

  /** Atualiza um objeto (ou todos os ainda não entregues, a cada 6 horas) e avisa o responsável na entrega. */
  async rastrear(opcoes: { escritorioId?: string; objetoId?: string } = {}): Promise<number> {
    const objetos = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; codigo: string; descricao: string; processo_id: string; correios: { usuario: string; codigo_cifrado: string; cartao: string; url?: string } }>(
      `select o.id, o.escritorio_id, o.codigo, o.descricao, o.processo_id, e.correios
         from app.objetos_postais o join app.escritorios e on e.id = o.escritorio_id
        where e.correios is not null and o.entregue_em is null
          and ($1::uuid is null or o.id = $1) and ($2::uuid is null or o.escritorio_id = $2)
          and ($1::uuid is not null or o.consultado_em is null or o.consultado_em < now() - interval '6 hours')
        order by o.consultado_em nulls first limit 40`, [opcoes.objetoId ?? null, opcoes.escritorioId ?? null])).rows);
    let n = 0;
    for (const o of objetos) {
      try {
        const token = await this.tokenCorreios(o.escritorio_id, o.correios);
        const r = await fetch(`${correiosUrl(o.correios)}/srorastro/v1/objetos/${o.codigo}?resultado=T`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error(`Correios responderam ${r.status} no rastreio.`);
        const j = await r.json() as { objetos?: { mensagem?: string; eventos?: { descricao: string; dtHrCriado: string; unidade?: { endereco?: { cidade?: string; uf?: string } } }[] }[] };
        const obj = j.objetos?.[0];
        if (obj?.mensagem && !obj.eventos?.length) throw new Error(obj.mensagem);
        // Os Correios mandam o horário de Brasília sem fuso ("2026-11-15T10:30:00"); sem o -03:00, o
        // banco guardava como UTC e a entrega aparecia 3 horas adiantada.
        const eventos = (obj?.eventos ?? []).map((x) => ({ descricao: x.descricao, em: comFusoBrasilia(x.dtHrCriado), local: [x.unidade?.endereco?.cidade, x.unidade?.endereco?.uf].filter(Boolean).join('/') || null }));
        const ultimo = eventos[0];
        const foiEntregue = ultimo ? entregue(ultimo.descricao) : false;
        await this.banco.comoSistema(async (c) => {
          await c.query(
            `update app.objetos_postais set eventos = $2, situacao = $3, entregue_em = case when $4 then $5::timestamptz else null end, consultado_em = now(), erro = null where id = $1`,
            [o.id, JSON.stringify(eventos), ultimo?.descricao ?? null, foiEntregue, ultimo?.em ?? null]);
          if (foiEntregue) {
            await c.query(
              `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
               select $1, coalesce(pr.responsavel_id, (select u.id from app.usuarios u where u.escritorio_id = $1 and u.ativo and u.papel = 'socio_admin' order by u.criado_em limit 1)),
                      'medio', 'correios', left('Entregue: ' || $2, 200), $3, $4, 'correios:' || $5
                 from app.processos pr where pr.id = $4 on conflict do nothing`, [o.escritorio_id, o.descricao, `${o.codigo} entregue em ${ultimo!.em.slice(0, 10).split('-').reverse().join('/')}.`, o.processo_id, o.id]);
          }
        });
        n++;
      } catch (erro) {
        const msg = (erro as Error).message.slice(0, 300);
        this.log.warn(`Rastreio ${o.codigo}: ${msg}`);
        await this.banco.comoSistema((c) => c.query('update app.objetos_postais set consultado_em = now(), erro = $2 where id = $1', [o.id, msg]));
      }
    }
    return n;
  }
}
