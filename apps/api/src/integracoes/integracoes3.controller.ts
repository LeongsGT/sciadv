import { randomBytes } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar } from '../cifra.js';
import { RelacionamentoService } from '../clientes/relacionamento.service.js';
import { EmailService } from '../notificacoes/email.service.js';
import { texto } from '../validacao.js';
import { codigoObjetoValido, EVENTOS, enderecoDoProcesso, novoCodigoEmail } from './integracoes3.js';
import { conferirUrlWebhook, Integracoes3Service, modoTeste } from './integracoes3.service.js';

// Integrações, terceira rodada (backlog 281, 283, 286, 288 e 290).

async function papel(c: pg.PoolClient) {
  return (await c.query<{ p: string | null }>('select app.papel_atual()::text p')).rows[0]?.p ?? null;
}
async function exigirGestao(c: pg.PoolClient) {
  if (!['socio_admin', 'coordenador'].includes((await papel(c)) ?? '')) throw new ForbiddenException('Somente sócio ou coordenação.');
}

/** Cria um webhook (pela tela ou pela API pública) e devolve o segredo da assinatura, mostrado uma vez. */
export async function criarWebhook(c: pg.PoolClient, b: Record<string, unknown>, origem: 'tela' | 'api') {
  const nome = texto(b.nome ?? (origem === 'api' ? 'Zapier/Make' : undefined), 'o nome', { max: 80 })!;
  const url = texto(b.url, 'o endereço', { max: 500 })!;
  const eventos = (Array.isArray(b.eventos) ? b.eventos : typeof b.eventos === 'string' ? [b.eventos] : []).map(String).filter((e) => e in EVENTOS && e !== 'ping');
  if (!eventos.length) throw new BadRequestException(`Escolha os eventos: ${Object.keys(EVENTOS).filter((e) => e !== 'ping').join(', ')}.`);
  await conferirUrlWebhook(url);
  const segredo = `whsec_${randomBytes(24).toString('base64url')}`;
  const r = (await c.query<{ id: string }>('insert into app.webhooks (nome, url, eventos, segredo_cifrado, origem) values ($1, $2, $3, $4, $5) returning id',
    [nome, url, [...new Set(eventos)], cifrar(segredo, 'webhook'), origem])).rows[0]!;
  return { id: r.id, segredo, eventos };
}

@Controller()
@UseGuards(ContextoGuard)
export class Integracoes3Controller {
  constructor(private readonly banco: BancoService, private readonly servico: Integracoes3Service, private readonly email: EmailService, private readonly rel: RelacionamentoService) {}

  // --- 283 e 286: webhooks ----------------------------------------------------------------------

  @Get('integracoes/webhooks')
  async webhooks(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      return {
        eventos: EVENTOS,
        webhooks: (await c.query(
          `select w.id, w.nome, w.url, w.eventos, w.origem, w.ativo, w.falhas_seguidas, w.criado_em, u.nome criado_por,
                  (select count(*)::int from app.webhook_entregas e where e.webhook_id = w.id and e.situacao = 'entregue') entregues,
                  (select count(*)::int from app.webhook_entregas e where e.webhook_id = w.id and e.situacao = 'falhou') falhas
             from app.webhooks w join app.usuarios u on u.id = w.criado_por order by w.criado_em`)).rows,
      };
    });
  }

  @Post('integracoes/webhooks')
  async novoWebhook(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      return criarWebhook(c, b, 'tela');
    });
  }

  @Delete('integracoes/webhooks/:id')
  async apagarWebhook(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      if (!(await c.query('delete from app.webhooks where id = $1', [id])).rowCount) throw new NotFoundException('Webhook não encontrado.');
      return { id };
    });
  }

  @Post('integracoes/webhooks/:id/ativo')
  @HttpCode(200)
  async ativarWebhook(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const ativo = b.ativo === true || b.ativo === 'true' || b.ativo === 'on';
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      if (!(await c.query('update app.webhooks set ativo = $2, falhas_seguidas = 0 where id = $1', [id, ativo])).rowCount) throw new NotFoundException('Webhook não encontrado.');
      return { ativo };
    });
  }

  /** Manda um "ping" agora e diz como foi. */
  @Post('integracoes/webhooks/:id/testar')
  @HttpCode(200)
  async testarWebhook(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const chave = `ping:${Date.now()}`;
    await this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const w = (await c.query('select 1 from app.webhooks where id = $1 and ativo', [id])).rowCount;
      if (!w) throw new NotFoundException('Webhook não encontrado ou desligado.');
      await c.query(`insert into app.webhook_entregas (escritorio_id, webhook_id, evento, chave, payload) values (app.tenant_atual(), $1, 'ping', $2, $3)`,
        [id, chave, JSON.stringify({ evento: 'ping', id: chave, criado_em: new Date().toISOString(), dados: { mensagem: 'Teste do SciAdv' } })]);
    });
    await this.servico.entregarWebhooks();
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'select situacao, resposta_status, erro from app.webhook_entregas where webhook_id = $1 and chave = $2', [id, chave])).rows[0]);
  }

  @Get('integracoes/webhooks/:id/entregas')
  async entregas(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      return (await c.query(
        `select id, evento, situacao, tentativas, resposta_status, erro, criado_em, entregue_em, proxima_tentativa_em
           from app.webhook_entregas where webhook_id = $1 order by id desc limit 50`, [id])).rows;
    });
  }

  @Post('integracoes/entregas/:id/reenviar')
  @HttpCode(200)
  async reenviar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    if (!/^\d+$/.test(id)) throw new BadRequestException('Entrega inválida.');
    await this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      if (!(await c.query(`update app.webhook_entregas set situacao = 'pendente', tentativas = 0, proxima_tentativa_em = now() where id = $1`, [id])).rowCount) throw new NotFoundException('Entrega não encontrada.');
    });
    await this.servico.entregarWebhooks();
    return { ok: true };
  }

  // --- 281: endereço de e-mail do processo ------------------------------------------------------

  @Get('processos/:id/email')
  async emailDoProcesso(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const codigo = await this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ codigo_email: string | null }>('select codigo_email from app.processos where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      let codigo = p.codigo_email;
      for (let i = 0; !codigo && i < 5; i++) {
        const novo = novoCodigoEmail();
        const r = await c.query(`update app.processos set codigo_email = $2 where id = $1 and codigo_email is null
                                   and not exists (select 1 from app.processos x where x.escritorio_id = app.tenant_atual() and x.codigo_email = $2)`, [id, novo]);
        if (r.rowCount) codigo = novo;
      }
      return codigo!;
    });
    // A configuração da caixa é da gestão: quem vê o processo só precisa do endereço.
    const cx = await this.banco.comoSistema(async (c) => (await c.query<{ usuario: string; processos_por_email: boolean; ativo: boolean }>(
      'select usuario, processos_por_email, ativo from app.config_caixa_intimacoes where escritorio_id = $1', [ctx.escritorioId])).rows[0]);
    const endereco = cx?.ativo && cx.processos_por_email ? enderecoDoProcesso(cx.usuario, codigo) : null;
    return { codigo, endereco, assunto: `[P-${codigo.toUpperCase()}]` };
  }

  // --- 288: Correios ----------------------------------------------------------------------------

  @Get('integracoes/correios')
  async correios(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const r = (await c.query<{ c: { usuario: string; cartao: string } | null }>('select correios c from app.escritorios where id = app.tenant_atual()')).rows[0]?.c;
      return r ? { usuario: r.usuario, cartao: r.cartao, configurado: true } : { configurado: false };
    });
  }

  @Put('integracoes/correios')
  async configurarCorreios(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const usuario = texto(b.usuario, 'o usuário do Meu Correios', { max: 100 })!;
    const codigo = texto(b.codigoAcesso, 'o código de acesso à API', { max: 200 })!;
    const cartao = texto(b.cartao, 'o cartão de postagem', { max: 20 })!;
    if (!/^\d{8,12}$/.test(cartao.replace(/\D/g, ''))) throw new BadRequestException('Cartão de postagem: só números.');
    const url = modoTeste() ? texto(b.url, 'o endereço', { obrigatorio: false, max: 200 }) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await papel(c)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador.');
      await c.query('update app.escritorios set correios = $1 where id = app.tenant_atual()',
        [JSON.stringify({ usuario, codigo_cifrado: cifrar(codigo, 'correios'), cartao: cartao.replace(/\D/g, ''), ...(url ? { url } : {}) })]);
      return { configurado: true };
    });
  }

  @Get('processos/:id/objetos')
  async objetos(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select o.id, o.codigo, o.descricao, o.situacao, o.entregue_em, o.eventos, o.consultado_em, o.erro, o.criado_em, u.nome criado_por
         from app.objetos_postais o join app.usuarios u on u.id = o.criado_por where o.processo_id = $1 order by o.criado_em desc`, [id])).rows);
  }

  @Post('processos/:id/objetos')
  async novoObjeto(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const codigo = String(b.codigo ?? '').replace(/\s/g, '').toUpperCase();
    if (!codigoObjetoValido(codigo)) throw new BadRequestException('Código dos Correios inválido (ex.: AA123456785BR). Confira o número na etiqueta.');
    const descricao = texto(b.descricao, 'a descrição', { max: 200 })!;
    const r = await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      const o = (await c.query<{ id: string }>('insert into app.objetos_postais (processo_id, codigo, descricao) values ($1, $2, $3) returning id', [id, codigo, descricao])).rows[0]!;
      const configurado = !!(await c.query<{ c: unknown }>('select correios c from app.escritorios where id = app.tenant_atual()')).rows[0]?.c;
      return { id: o.id, configurado };
    });
    if (r.configurado) await this.servico.rastrear({ objetoId: r.id });
    return r;
  }

  @Post('objetos/:id/atualizar')
  @HttpCode(200)
  async atualizarObjeto(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.objetos_postais where id = $1', [id])).rowCount) throw new NotFoundException('Objeto não encontrado.');
    });
    await this.servico.rastrear({ objetoId: id });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query('select situacao, entregue_em, eventos, erro from app.objetos_postais where id = $1', [id])).rows[0]);
  }

  @Delete('objetos/:id')
  async apagarObjeto(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('delete from app.objetos_postais where id = $1', [id])).rowCount) throw new NotFoundException('Objeto não encontrado.');
      return { id };
    });
  }

  // --- 290: boletim -----------------------------------------------------------------------------

  @Put('clientes/:id/boletim')
  async consentimento(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const sim = b.consentido === true || b.consentido === 'true' || b.consentido === 'on';
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.pessoas set boletim_consentido_em = case when $2 then coalesce(boletim_consentido_em, now()) else boletim_consentido_em end,
                boletim_origem = case when $2 then coalesce(boletim_origem, 'escritorio') else boletim_origem end,
                boletim_saiu_em = case when $2 then null else coalesce(boletim_saiu_em, now()) end,
                boletim_token = coalesce(boletim_token, $3)
          where id = $1 returning boletim_consentido_em, boletim_saiu_em`, [id, sim, randomBytes(18).toString('hex')]);
      if (!r.rowCount) throw new NotFoundException('Cliente não encontrado.');
      return { consentido: sim };
    });
  }

  @Get('boletins')
  async boletins(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      return {
        inscritos: (await c.query<{ n: number }>(
          `select count(*)::int n from app.pessoas where boletim_consentido_em is not null and boletim_saiu_em is null and email is not null`)).rows[0]!.n,
        boletins: (await c.query(
          `select b.id, b.assunto, b.enviado_em, b.destinatarios, b.falhas, u.nome criado_por from app.boletins b join app.usuarios u on u.id = b.criado_por order by b.criado_em desc limit 30`)).rows,
      };
    });
  }

  /** Envia o boletim a quem consentiu, um por um, cada um com o próprio link para sair. */
  @Post('boletins')
  async enviarBoletim(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const assunto = texto(b.assunto, 'o assunto', { max: 150 })!;
    const corpo = texto(b.corpo, 'o texto', { max: 20000 })!;
    if (assunto.length < 3 || corpo.length < 10) throw new BadRequestException('Escreva o assunto e o texto do boletim.');
    const { id, pessoas, escritorio } = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      return {
        id: (await c.query<{ id: string }>('insert into app.boletins (assunto, corpo) values ($1, $2) returning id', [assunto, corpo])).rows[0]!.id,
        pessoas: (await c.query<{ nome: string; email: string; boletim_token: string }>(
          `select nome, email, boletim_token from app.pessoas where boletim_consentido_em is not null and boletim_saiu_em is null and email is not null and boletim_token is not null`)).rows,
        escritorio: (await c.query<{ nome: string }>('select nome from app.escritorios where id = app.tenant_atual()')).rows[0]!.nome,
      };
    });
    const base = await this.rel.enderecoPublico(ctx.escritorioId);
    let enviados = 0;
    let falhas = 0;
    for (const p of pessoas) {
      const sair = `${base}/boletim/sair/${p.boletim_token}`;
      const txt = `${corpo}\n\n—\n${escritorio}. Você recebe este boletim porque autorizou. Para não receber mais: ${sair}`;
      const html = `<div>${corpo.replace(/&/g, '&amp;').replace(/</g, '&lt;').split('\n\n').map((x) => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('')}`
        + `<p style="color:#6b6b66;font-size:12px">${escritorio}. Você recebe este boletim porque autorizou. <a href="${sair}">Não quero mais receber</a>.</p></div>`;
      try {
        await this.email.enviar(ctx.escritorioId, p.email, assunto, txt, html);
        enviados++;
      } catch {
        falhas++;
      }
    }
    await this.banco.comEscritorio(ctx, (c) => c.query('update app.boletins set enviado_em = now(), destinatarios = $2, falhas = $3 where id = $1', [id, enviados, falhas]));
    if (!enviados && falhas) throw new BadRequestException('Nenhum e-mail saiu: confira o e-mail do escritório em Configurações.');
    return { id, enviados, falhas };
  }
}
