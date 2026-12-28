import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { prazosDaPrisao } from '../areas/penal.js';
import { cifrar, decifrar } from '../cifra.js';
import { texto, uuid } from '../validacao.js';

// Plantão (backlog 149) e WhatsApp (148).
// Plantão: fora do expediente do escritório (antes do início, depois do fim, sábado e domingo), cada
// alerta crítico também vai para quem está de plantão naquela hora.
// WhatsApp: os alertas críticos (prazo fatal, escalonamento, plantão) vão também por WhatsApp, pela
// API oficial da Meta (WhatsApp Business Cloud), com um modelo de mensagem aprovado pelo escritório.

const WHATSAPP_URL = () => process.env.SCIADV_WHATSAPP_URL ?? 'https://graph.facebook.com/v21.0';

/** Número brasileiro para o WhatsApp: só dígitos, com 55 na frente. */
export function numeroWhatsapp(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = String(v).replace(/\D/g, '');
  const n = d.length === 10 || d.length === 11 ? `55${d}` : d;
  if (!/^55\d{10,11}$/.test(n)) throw new BadRequestException('WhatsApp inválido: informe DDD e número (ex.: (31) 99999-0000).');
  return n;
}

@Injectable()
export class PlantaoService {
  private readonly log = new Logger('Plantao');

  constructor(private readonly banco: BancoService) {}

  /** Copia para o plantonista os alertas críticos das últimas 2 horas criados fora do expediente. */
  async repassar(): Promise<number> {
    const r = await this.banco.comoSistema((c) => c.query(
      `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, prazo_id, chave_dedup, plantao_de)
       select a.escritorio_id, p.usuario_id, 'critico', a.tipo, 'Plantão: ' || a.titulo,
              'Para ' || d.nome || '. ' || a.corpo, a.processo_id, a.prazo_id, 'plantao:' || a.id, a.id
         from app.alertas a
         join app.escritorios e on e.id = a.escritorio_id
         join app.usuarios d on d.id = a.destinatario_id
         join app.plantoes p on p.escritorio_id = a.escritorio_id and now() >= p.inicio and now() < p.fim
         join app.usuarios pu on pu.id = p.usuario_id and pu.ativo
        where a.nivel = 'critico' and a.plantao_de is null and a.ciente_em is null
          and a.criado_em > now() - interval '2 hours' and p.usuario_id <> a.destinatario_id
          and (extract(isodow from a.criado_em at time zone e.fuso_horario) >= 6
               or (a.criado_em at time zone e.fuso_horario)::time < e.expediente_inicio
               or (a.criado_em at time zone e.fuso_horario)::time >= e.expediente_fim)
       on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`));
    if (r.rowCount) this.log.log(`${r.rowCount} alerta(s) repassado(s) ao plantão`);
    return r.rowCount ?? 0;
  }
}

@Injectable()
export class WhatsappService {
  private readonly log = new Logger('WhatsApp');

  constructor(private readonly banco: BancoService) {}

  /** Envia o modelo aprovado com dois campos: o título e o texto do alerta. */
  async enviar(cfg: { token: string; telefoneId: string; modelo: string; idioma: string }, para: string, titulo: string, corpo: string) {
    await this.enviarModelo(cfg, para, cfg.modelo, cfg.idioma, [titulo.slice(0, 200), corpo.replace(/\s+/g, ' ').slice(0, 900)]);
  }

  /**
   * Modelo aprovado com quantos campos ele tiver (backlog 303). Fora da janela de 24 horas desde a
   * última mensagem da pessoa, o WhatsApp só aceita este caminho.
   */
  async enviarModelo(cfg: { token: string; telefoneId: string }, para: string, nome: string, idioma: string, parametros: string[]): Promise<string | null> {
    const r = await fetch(`${WHATSAPP_URL()}/${cfg.telefoneId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: para, type: 'template',
        template: {
          name: nome, language: { code: idioma },
          ...(parametros.length ? { components: [{ type: 'body', parameters: parametros.map((text) => ({ type: 'text', text })) }] } : {}),
        },
      }),
      signal: AbortSignal.timeout(20_000),
    }).catch((e: Error) => { throw new Error(`Sem conexão com o WhatsApp: ${e.message}`); });
    const j = (await r.json().catch(() => null)) as { messages?: { id: string }[]; error?: { message?: string } } | null;
    if (!r.ok) throw new Error(`O WhatsApp recusou: ${j?.error?.message ?? `HTTP ${r.status}`}`);
    return j?.messages?.[0]?.id ?? null;
  }

  /** Rotina: alertas críticos das últimas 2 horas para quem tem WhatsApp cadastrado. */
  async enviarPendentes(): Promise<number> {
    const fila = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; titulo: string; corpo: string; whatsapp: string; token_cifrado: string; telefone_id: string; modelo: string; idioma: string }>(
      `select a.id, a.escritorio_id, a.titulo, a.corpo, u.whatsapp, w.token_cifrado, w.telefone_id, w.modelo, w.idioma
         from app.alertas a
         join app.usuarios u on u.id = a.destinatario_id and u.ativo and u.whatsapp is not null
         join app.config_whatsapp w on w.escritorio_id = a.escritorio_id and w.ativo
        where a.nivel = 'critico' and a.whatsapp_em is null and a.ciente_em is null and a.criado_em > now() - interval '2 hours'
        order by a.criado_em limit 30`)).rows);
    let n = 0;
    // Uma falha para só o escritório dela (token revogado, número recusado). Antes o break parava a
    // fila inteira, e o alerta que falhou ficava na frente por 2 horas, bloqueando todos os outros.
    const comFalha = new Set<string>();
    for (const a of fila) {
      if (comFalha.has(a.escritorio_id)) continue;
      try {
        await this.enviar({ token: decifrar(a.token_cifrado, 'whatsapp'), telefoneId: a.telefone_id, modelo: a.modelo, idioma: a.idioma }, a.whatsapp, a.titulo, a.corpo);
        n++;
      } catch (erro) {
        this.log.warn((erro as Error).message);
        comFalha.add(a.escritorio_id);
        continue;
      }
      await this.banco.comoSistema((c) => c.query('update app.alertas set whatsapp_em = now() where id = $1', [a.id]));
    }
    return n;
  }
}

/** Plantões, expediente, WhatsApp do escritório e o WhatsApp de cada pessoa. */
@Controller()
@UseGuards(ContextoGuard)
export class PlantaoController {
  constructor(private readonly banco: BancoService, private readonly whatsapp: WhatsappService) {}

  private async gestao(ctx: ContextoRequisicao) {
    await this.banco.comEscritorio(ctx, async (c) => exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p));
  }

  @Get('plantoes')
  async plantoes(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      expediente: (await c.query(`select to_char(expediente_inicio, 'HH24:MI') inicio, to_char(expediente_fim, 'HH24:MI') fim from app.escritorios where id = app.tenant_atual()`)).rows[0],
      plantoes: (await c.query(
        `select p.id, p.usuario_id, u.nome, p.inicio, p.fim, now() >= p.inicio and now() < p.fim agora
           from app.plantoes p join app.usuarios u on u.id = p.usuario_id
          where p.fim > now() - interval '7 days' order by p.inicio limit 100`)).rows,
      // Backlog 370: o que corre em horas e não espera o expediente — quem está de plantão precisa
      // ver a custódia de 24 horas no sábado, não na segunda.
      prisoes: (await c.query<{ id: string; nome: string; tipo: 'flagrante' | 'preventiva' | 'temporaria' | 'definitiva'; preso_em: string; custodia_em: string | null; prazo_ate: string | null; hediondo: boolean }>(
        `select r.id, r.nome, r.tipo, r.preso_em, r.custodia_em, to_char(r.prazo_ate, 'YYYY-MM-DD') prazo_ate,
                coalesce(x.hediondo, false) hediondo
           from app.prisoes r left join app.execucoes_penais x on x.processo_id = r.processo_id
          where r.relaxada_em is null order by r.preso_em desc limit 50`)).rows
        .map((r) => ({
          id: r.id, nome: r.nome, tipo: r.tipo,
          prazos: prazosDaPrisao({ tipo: r.tipo, presoEm: new Date(r.preso_em).toISOString(), custodiaEm: r.custodia_em, hediondo: r.hediondo, prazoAte: r.prazo_ate }, new Date()),
        }))
        .filter((r) => r.prazos.length),
    }));
  }

  @Post('plantoes')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.gestao(ctx);
    const usuario = uuid(b.usuarioId, 'quem fica de plantão')!;
    const inicio = typeof b.inicio === 'string' ? new Date(b.inicio) : null;
    const fim = typeof b.fim === 'string' ? new Date(b.fim) : null;
    if (!inicio || !fim || Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) throw new BadRequestException('Informe o início e o fim do plantão.');
    if (fim <= inicio) throw new BadRequestException('O fim do plantão precisa ser depois do início.');
    if (fim.getTime() - inicio.getTime() > 31 * 86_400_000) throw new BadRequestException('Plantão de no máximo 31 dias.');
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'insert into app.plantoes (usuario_id, inicio, fim) values ($1, $2, $3) returning id', [usuario, inicio, fim])).rows[0]);
  }

  @Delete('plantoes/:id')
  async remover(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.gestao(ctx);
    const r = await this.banco.comEscritorio(ctx, (c) => c.query('delete from app.plantoes where id = $1', [id]));
    if (!r.rowCount) throw new NotFoundException('Plantão não encontrado.');
    return { ok: true };
  }

  @Put('plantoes/expediente')
  async expediente(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.gestao(ctx);
    const hora = (v: unknown, nome: string) => {
      if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new BadRequestException(`Informe ${nome} (HH:MM).`);
      return v;
    };
    const inicio = hora(b.inicio, 'o início do expediente');
    const fim = hora(b.fim, 'o fim do expediente');
    if (fim <= inicio) throw new BadRequestException('O fim do expediente precisa ser depois do início.');
    await this.banco.comEscritorio(ctx, (c) => c.query('update app.escritorios set expediente_inicio = $1, expediente_fim = $2 where id = app.tenant_atual()', [inicio, fim]));
    return { inicio, fim };
  }

  // --- WhatsApp -----------------------------------------------------------------------------

  /** O próprio número (cada pessoa); o sócio também pode pôr o de alguém da equipe. */
  @Put('auth/whatsapp')
  async meuWhatsapp(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const n = numeroWhatsapp(b.whatsapp);
    await this.banco.comEscritorio(ctx, (c) => c.query('update app.usuarios set whatsapp = $1 where id = app.usuario_atual()', [n]));
    return { whatsapp: n };
  }

  @Get('whatsapp/config')
  async config(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx);
    return this.banco.comEscritorio(ctx, async (c) => ({
      config: (await c.query('select telefone_id, modelo, idioma, ativo from app.config_whatsapp')).rows[0] ?? null,
      comNumero: Number((await c.query<{ n: string }>('select count(*) n from app.usuarios where ativo and whatsapp is not null')).rows[0]!.n),
      meu: (await c.query<{ whatsapp: string | null }>('select whatsapp from app.usuarios where id = app.usuario_atual()')).rows[0]?.whatsapp ?? null,
    }));
  }

  @Put('whatsapp/config')
  async configurar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.gestao(ctx);
    const telefoneId = texto(b.telefoneId, 'o ID do número no WhatsApp Business', { max: 30 })!;
    if (!/^\d{5,30}$/.test(telefoneId)) throw new BadRequestException('O ID do número tem só dígitos (painel da Meta → WhatsApp → Configuração da API).');
    const modelo = texto(b.modelo, 'o nome do modelo de mensagem', { max: 100 })!;
    if (!/^[a-z0-9_]{1,100}$/.test(modelo)) throw new BadRequestException('Nome do modelo inválido (minúsculas, números e _).');
    const token = typeof b.token === 'string' && b.token.trim() ? b.token.trim() : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ token_cifrado: string }>('select token_cifrado from app.config_whatsapp')).rows[0];
      if (!token && !atual) throw new BadRequestException('Informe o token de acesso.');
      await c.query(
        `insert into app.config_whatsapp (token_cifrado, telefone_id, modelo, idioma, ativo) values ($1, $2, $3, $4, true)
         on conflict (escritorio_id) do update set token_cifrado = excluded.token_cifrado, telefone_id = excluded.telefone_id,
                modelo = excluded.modelo, idioma = excluded.idioma, ativo = true, atualizado_em = now()`,
        [token ? cifrar(token, 'whatsapp') : atual!.token_cifrado, telefoneId, modelo, texto(b.idioma, 'o idioma', { obrigatorio: false, max: 10 }) ?? 'pt_BR']);
      return { ok: true };
    });
  }

  @Delete('whatsapp/config')
  async desligar(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx);
    await this.banco.comEscritorio(ctx, (c) => c.query('delete from app.config_whatsapp'));
    return { ok: true };
  }

  /** Mensagem de teste para o próprio número. */
  @Post('whatsapp/testar')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx);
    const d = await this.banco.comEscritorio(ctx, async (c) => ({
      cfg: (await c.query<{ token_cifrado: string; telefone_id: string; modelo: string; idioma: string }>('select * from app.config_whatsapp')).rows[0],
      meu: (await c.query<{ whatsapp: string | null }>('select whatsapp from app.usuarios where id = app.usuario_atual()')).rows[0]?.whatsapp,
    }));
    if (!d.cfg) throw new BadRequestException('Configure o WhatsApp primeiro.');
    if (!d.meu) throw new BadRequestException('Cadastre o seu WhatsApp em Minha segurança para receber o teste.');
    try {
      await this.whatsapp.enviar({ token: decifrar(d.cfg.token_cifrado, 'whatsapp'), telefoneId: d.cfg.telefone_id, modelo: d.cfg.modelo, idioma: d.cfg.idioma },
        d.meu, 'Teste do SciAdv', 'Se você recebeu esta mensagem, os lembretes por WhatsApp estão funcionando.');
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    return { ok: true, para: d.meu };
  }
}
