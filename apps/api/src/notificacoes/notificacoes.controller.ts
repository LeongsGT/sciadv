import { BadRequestException, Body, Controller, Get, HttpCode, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { texto, umDe } from '../validacao.js';
import { cifrar, EmailService } from './email.service.js';

const NIVEIS = ['critico', 'alto', 'medio', 'informativo'] as const;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const hora = (v: unknown, campo: string) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !HORA.test(v)) throw new BadRequestException(`${campo} inválida (use HH:MM).`);
  return v;
};

/** Para onde o aviso leva ao ser clicado. */
const LINK = `case when a.prazo_id is not null or a.processo_id is not null then '/processos/' || a.processo_id
                  when a.tarefa_id is not null then '/tarefas'
                  when a.intimacao_id is not null then '/intimacoes/' || a.intimacao_id
                  when a.tipo like 'lembrete_%' then '/agenda'
                  else '/alertas' end`;

@Controller('notificacoes')
@UseGuards(ContextoGuard)
export class NotificacoesController {
  constructor(private readonly banco: BancoService, private readonly email: EmailService) {}

  private async preferencias(c: pg.PoolClient) {
    return (await c.query(
      `select coalesce(p.notificar_windows, true) notificar_windows, coalesce(p.som, true) som, coalesce(p.nivel_minimo, 'alto') nivel_minimo,
              to_char(p.silencio_inicio, 'HH24:MI') silencio_inicio, to_char(p.silencio_fim, 'HH24:MI') silencio_fim,
              coalesce(p.email_diario, false) email_diario, to_char(coalesce(p.email_hora, '07:00'), 'HH24:MI') email_hora,
              p.email_enviado_em::text email_enviado_em, coalesce(p.email_semanal, true) email_semanal, u.email
         from app.usuarios u left join app.preferencias_usuario p on p.usuario_id = u.id
        where u.id = app.usuario_atual()`)).rows[0];
  }

  @Get('preferencias')
  async ler(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      ...(await this.preferencias(c)),
      emailConfigurado: (await c.query<{ ok: boolean }>('select app.email_configurado() ok')).rows[0]?.ok ?? false,
    }));
  }

  @Put('preferencias')
  async salvar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const sim = (v: unknown) => v === true || v === 'true' || v === 'on';
    const dados = [
      sim(b.notificarWindows), sim(b.som), umDe(b.nivelMinimo, 'o nível mínimo', NIVEIS, { obrigatorio: false }) ?? 'alto',
      hora(b.silencioInicio, 'A hora de início do silêncio'), hora(b.silencioFim, 'A hora de fim do silêncio'),
      sim(b.emailDiario), hora(b.emailHora, 'A hora do e-mail') ?? '07:00',
      // Resumo semanal (backlog 267): ligado por padrão; quem não manda o campo não muda nada.
      'emailSemanal' in b ? sim(b.emailSemanal) : true,
    ];
    if ((dados[3] === null) !== (dados[4] === null)) throw new BadRequestException('Informe o início e o fim do horário de silêncio (ou nenhum dos dois).');
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.preferencias_usuario (usuario_id, notificar_windows, som, nivel_minimo, silencio_inicio, silencio_fim, email_diario, email_hora, email_semanal)
         values (app.usuario_atual(), $1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (usuario_id) do update set notificar_windows = $1, som = $2, nivel_minimo = $3, silencio_inicio = $4,
           silencio_fim = $5, email_diario = $6, email_hora = $7, email_semanal = $8, atualizado_em = now()`, dados);
      return this.preferencias(c);
    });
  }

  /**
   * Alertas que chegaram depois de `desde` e devem virar aviso do sistema (backlog 90): respeita o
   * nível mínimo e o horário de silêncio de cada pessoa; crítico avisa sempre. O app chama a cada minuto.
   */
  @Get('novas')
  async novas(@Contexto() ctx: ContextoRequisicao, @Query('desde') desde?: string) {
    const inicio = desde && !Number.isNaN(Date.parse(desde)) ? new Date(desde) : new Date(Date.now() - 2 * 60_000);
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = await this.preferencias(c);
      const agora = (await c.query<{ agora: string }>('select now() agora')).rows[0]!.agora;
      if (!p.notificar_windows) return { agora, som: false, alertas: [] };
      const rows = (await c.query(
        `select a.id, a.nivel, a.titulo, a.corpo, ${LINK} link
           from app.alertas a
           join app.escritorios e on e.id = a.escritorio_id
          where a.destinatario_id = app.usuario_atual() and a.criado_em > $1 and a.lido_em is null
            and (a.nivel = 'critico' or array_position(array['critico','alto','medio','informativo']::app.nivel_alerta[], a.nivel)
                                         <= array_position(array['critico','alto','medio','informativo']::app.nivel_alerta[], $2::app.nivel_alerta))
            and (a.nivel = 'critico' or $3::time is null or not (
                  case when $3::time <= $4::time then (now() at time zone e.fuso_horario)::time between $3::time and $4::time
                       else (now() at time zone e.fuso_horario)::time >= $3::time or (now() at time zone e.fuso_horario)::time < $4::time end))
          order by a.criado_em limit 10`,
        [inicio.toISOString(), p.nivel_minimo, p.silencio_inicio, p.silencio_fim])).rows;
      return { agora, som: p.som, alertas: rows };
    });
  }

  /** Tour de primeiro uso (backlog 100): concluído ou pulado; refazer apaga a marca. */
  @Post('tour')
  @HttpCode(200)
  async tour(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const refazer = b.refazer === true;
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.preferencias_usuario (usuario_id, tour_concluido_em) values (app.usuario_atual(), $1)
         on conflict (usuario_id) do update set tour_concluido_em = $1`, [refazer ? null : new Date()]);
      return { ok: true };
    });
  }

  // --- E-mail do escritório ----------------------------------------------------------

  @Get('email')
  async lerEmail(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      return (await c.query(
        `select host, porta, seguro, usuario, (senha_cifrada is not null) tem_senha, remetente, ativo, ultimo_teste_em, ultimo_teste_resultado
           from app.config_email`)).rows[0] ?? null;
    });
  }

  @Put('email')
  async salvarEmail(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const host = texto(b.host, 'o servidor SMTP', { max: 200 })!;
    const porta = Number(b.porta);
    if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new BadRequestException('Porta inválida.');
    const remetente = texto(b.remetente, 'o remetente', { max: 200 })!;
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(remetente) && !/<[^\s@]+@[^\s@]+\.[^\s@]+>$/.test(remetente)) {
      throw new BadRequestException('Remetente inválido: use um e-mail (ou "Nome <email@dominio>").');
    }
    const usuario = texto(b.usuario, 'o usuário', { obrigatorio: false, max: 200 });
    const senha = typeof b.senha === 'string' && b.senha ? b.senha : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      await c.query(
        `insert into app.config_email (host, porta, seguro, usuario, senha_cifrada, remetente, ativo)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (escritorio_id) do update set host = $1, porta = $2, seguro = $3, usuario = $4,
           senha_cifrada = coalesce($5, case when $4 is null then null else app.config_email.senha_cifrada end),
           remetente = $6, ativo = $7, atualizado_em = now()`,
        [host, porta, b.seguro === true || b.seguro === 'true' || b.seguro === 'on', usuario, senha ? cifrar(senha) : null, remetente,
          b.ativo !== false && b.ativo !== 'false']);
      return { ok: true };
    });
  }

  /** Envia um e-mail de teste (ou a prévia do seu resumo do dia) para conferir a configuração. */
  @Post('email/teste')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const resumo = b.resumo === true || b.resumo === 'true';
    // Monta tudo numa transação e envia depois dela: o banco embutido atende uma conexão por vez,
    // e o envio abre a sua para ler a configuração.
    const m = await this.banco.comEscritorio(ctx, async (c) => {
      const eu = (await c.query<{ email: string; papel: string }>('select email, papel from app.usuarios where id = app.usuario_atual()')).rows[0]!;
      if (!resumo) exigirGestor(eu.papel);
      if (resumo) {
        const r = await this.email.montarResumo(c, ctx.usuarioId);
        return { para: eu.email, assunto: `[Prévia] ${r.assunto}`, texto: r.texto, html: r.html };
      }
      const t = 'Se você recebeu esta mensagem, o e-mail do escritório está configurado.';
      return { para: eu.email, assunto: 'SciAdv: teste de e-mail', texto: t, html: `<p>${t}</p>` };
    });
    let resultado: string;
    try {
      await this.email.enviar(ctx.escritorioId, m.para, m.assunto, m.texto, m.html);
      resultado = `Enviado para ${m.para}.`;
    } catch (erro) {
      resultado = `Falhou: ${(erro as Error).message}`;
    }
    if (!resumo) {
      await this.banco.comEscritorio(ctx, (c) =>
        c.query('update app.config_email set ultimo_teste_em = now(), ultimo_teste_resultado = $1', [resultado]));
    }
    if (resultado.startsWith('Falhou')) throw new BadRequestException(resultado);
    return { mensagem: resultado };
  }
}
