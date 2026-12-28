import { acoesDaNotificacao } from '../celular/celular.js';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Logger, Post, UseGuards } from '@nestjs/common';
import webpush from 'web-push';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { cifrar, decifrar } from '../cifra.js';

// Notificações no celular (backlog 15): web push do navegador (Chrome/Android, Safari/iPhone com o app
// instalado na tela inicial). As chaves VAPID são geradas por esta instalação na primeira vez.
const ASSUNTO = 'mailto:suporte@sciadv.app';

type Chaves = { publica: string; privada: string };
type Inscricao = { endpoint: string; keys: { p256dh: string; auth: string } };

@Injectable()
export class PushService {
  private readonly log = new Logger('Celular');
  private chaves: Chaves | null = null;
  private enviando = false;

  constructor(private readonly banco: BancoService) {}

  async chavesVapid(): Promise<Chaves> {
    if (this.chaves) return this.chaves;
    const ler = () => this.banco.comoSistema(async (c) => (await c.query<{ vapid_publica: string; vapid_privada_cifrada: string }>(
      'select vapid_publica, vapid_privada_cifrada from app.config_push')).rows[0]);
    let r = await ler();
    if (!r) {
      const novas = webpush.generateVAPIDKeys();
      await this.banco.comoSistema((c) => c.query(
        'insert into app.config_push (vapid_publica, vapid_privada_cifrada) values ($1, $2) on conflict (id) do nothing',
        [novas.publicKey, cifrar(novas.privateKey, 'vapid')]));
      r = (await ler())!;
    }
    this.chaves = { publica: r.vapid_publica, privada: decifrar(r.vapid_privada_cifrada, 'vapid') };
    return this.chaves;
  }

  /** Envia para os aparelhos; inscrição que o serviço de push diz que acabou é apagada. */
  async enviar(inscricoes: { id: string; endpoint: string; p256dh: string; auth: string }[], msg: { titulo: string; corpo: string; url: string; tag?: string; alerta?: string; acoes?: { action: string; title: string }[] }) {
    const { publica, privada } = await this.chavesVapid();
    const mortas: string[] = [];
    const usadas: string[] = [];
    for (const s of inscricoes) {
      try {
        // A biblioteca cifra a mensagem e assina (VAPID); o envio é feito aqui, com fetch.
        const pedido = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), {
          vapidDetails: { subject: ASSUNTO, publicKey: publica, privateKey: privada }, TTL: 6 * 3600,
        });
        const r = await fetch(pedido.endpoint, {
          method: pedido.method, headers: pedido.headers as Record<string, string>, body: pedido.body ? new Uint8Array(pedido.body) : undefined, signal: AbortSignal.timeout(15_000),
        });
        if (r.status === 404 || r.status === 410) mortas.push(s.id);
        else if (r.ok) usadas.push(s.id);
        else this.log.warn(`Push não entregue (${r.status})`);
      } catch (erro) {
        this.log.warn(`Push não entregue (${(erro as Error).message})`);
      }
    }
    return { mortas, usadas };
  }

  /** Alertas críticos e altos ainda não avisados no celular de quem tem aparelho inscrito. */
  async enviarPendentes(): Promise<number> {
    if (this.enviando) return 0;
    this.enviando = true;
    try {
      const pendentes = await this.banco.comoSistema(async (c) => (await c.query<{
        id: string; titulo: string; corpo: string; processo_id: string | null; prazo_id: string | null; tarefa_id: string | null; nivel: string; inscricoes: { id: string; endpoint: string; p256dh: string; auth: string }[];
      }>(
        `select a.id, a.titulo, a.corpo, a.processo_id, a.prazo_id, a.tarefa_id, a.nivel::text nivel,
                json_agg(json_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)) inscricoes
           from app.alertas a join app.push_inscricoes s on s.usuario_id = a.destinatario_id
          where a.push_em is null and a.nivel in ('critico', 'alto') and a.criado_em > now() - interval '2 hours'
            -- 348: quem está no foco não é interrompido, menos pelo crítico (prazo de hoje, plantão).
            and (a.nivel = 'critico'
                 or not exists (select 1 from app.foco f where f.usuario_id = a.destinatario_id and f.ate > now()))
          group by a.id order by a.criado_em limit 50`)).rows);
      if (!pendentes.length) return 0;
      const mortas = new Set<string>();
      const usadas = new Set<string>();
      // Só dá o aviso por entregue quando algum aparelho recebeu (ou todos saíram de vez). Falha
      // passageira (serviço de push fora, rede) tenta de novo na próxima rodada, dentro das 2 horas.
      const resolvidos: string[] = [];
      for (const a of pendentes) {
        const r = await this.enviar(a.inscricoes, {
          titulo: a.titulo, corpo: a.corpo.slice(0, 240), url: a.processo_id ? `/processos/${a.processo_id}` : '/alertas', tag: a.id,
          // Botões da notificação (backlog 293): o service worker manda a ação com o id do aviso.
          alerta: a.id, acoes: acoesDaNotificacao(a),
        });
        r.mortas.forEach((x) => mortas.add(x));
        r.usadas.forEach((x) => usadas.add(x));
        if (r.usadas.length || a.inscricoes.every((i) => r.mortas.includes(i.id))) resolvidos.push(a.id);
      }
      await this.banco.comoSistema(async (c) => {
        if (resolvidos.length) await c.query('update app.alertas set push_em = now() where id = any($1::uuid[])', [resolvidos]);
        if (mortas.size) await c.query('delete from app.push_inscricoes where id = any($1::uuid[])', [[...mortas]]);
        if (usadas.size) await c.query('update app.push_inscricoes set usado_em = now() where id = any($1::uuid[])', [[...usadas]]);
      });
      return pendentes.length;
    } finally {
      this.enviando = false;
    }
  }
}

function inscricao(b: Record<string, unknown>): Inscricao {
  const s = (b.inscricao ?? b) as Partial<Inscricao>;
  const endpoint = typeof s.endpoint === 'string' ? s.endpoint : '';
  if (!/^https?:\/\/\S{10,1000}$/.test(endpoint)) throw new BadRequestException('Inscrição de notificação inválida.');
  const p256dh = s.keys?.p256dh;
  const auth = s.keys?.auth;
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || !/^[\w-]{60,120}$/.test(p256dh) || !/^[\w-]{16,40}$/.test(auth)) {
    throw new BadRequestException('Inscrição de notificação inválida.');
  }
  return { endpoint, keys: { p256dh, auth } };
}

@Controller('push')
@UseGuards(ContextoGuard)
export class PushController {
  constructor(private readonly banco: BancoService, private readonly push: PushService) {}

  @Get('chave')
  async chave() {
    return { chave: (await this.push.chavesVapid()).publica };
  }

  @Get('aparelhos')
  async aparelhos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'select id, aparelho, criado_em, usado_em from app.push_inscricoes where usuario_id = app.usuario_atual() order by criado_em')).rows);
  }

  /** Este aparelho passa a receber os alertas (o mesmo aparelho em outra conta sai da anterior). */
  @Post('inscrever')
  async inscrever(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const s = inscricao(b);
    const aparelho = typeof b.aparelho === 'string' ? b.aparelho.slice(0, 120) : null;
    await this.banco.comoSistema((c) => c.query('delete from app.push_inscricoes where endpoint = $1', [s.endpoint]));
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `insert into app.push_inscricoes (usuario_id, endpoint, p256dh, auth, aparelho) values (app.usuario_atual(), $1, $2, $3, $4) returning id`,
      [s.endpoint, s.keys.p256dh, s.keys.auth, aparelho])).rows[0]);
  }

  @Delete('inscrever')
  async desinscrever(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const endpoint = typeof b.endpoint === 'string' ? b.endpoint : '';
    const id = typeof b.id === 'string' ? b.id : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query('delete from app.push_inscricoes where endpoint = $1 or id::text = $2', [endpoint, id]);
      return { ok: true };
    });
  }

  @Post('testar')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao) {
    const inscricoes = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
      'select id, endpoint, p256dh, auth from app.push_inscricoes where usuario_id = app.usuario_atual()')).rows);
    if (!inscricoes.length) throw new BadRequestException('Nenhum aparelho com notificação ligada. Ligue no celular, em Configurações.');
    const r = await this.push.enviar(inscricoes, { titulo: 'SciAdv', corpo: 'Notificação de teste: está funcionando.', url: '/' });
    if (r.mortas.length) await this.banco.comoSistema((c) => c.query('delete from app.push_inscricoes where id = any($1::uuid[])', [r.mortas]));
    return { enviados: r.usadas.length, removidos: r.mortas.length };
  }
}
