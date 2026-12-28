import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { cifrar, decifrar } from '../cifra.js';
import { texto, umDe } from '../validacao.js';
import { buscarPublico, ErroEnderecoInterno } from '../rede-publica.js';
import { lerIcs, type Ocorrencia } from './ics.js';

// Agenda do Google ou do Outlook dentro do SciAdv (backlog 71), pelo endereço secreto iCal que
// cada pessoa copia da própria agenda. Lida a cada 30 minutos (SCIADV_AGENDAS_INTERVALO_MS).
const INTERVALO_MS = Number(process.env.SCIADV_AGENDAS_INTERVALO_MS) || 30 * 60 * 1000;
const LIMITE_BYTES = 15 * 1024 * 1024;
const MAX_EVENTOS = 3000;
const JANELA_ANTES = 14 * 86_400_000;
const JANELA_DEPOIS = 365 * 86_400_000;

export class ErroAgenda extends Error {}

const endereco = (url: string) => url.replace(/^webcals?:\/\//i, 'https://');

/** Baixa e lê a agenda: eventos de 14 dias atrás até um ano à frente. */
export async function baixarAgenda(url: string, fuso: string): Promise<Ocorrencia[]> {
  let r: Response;
  try {
    // Na versão hospedada, a agenda colada não pode apontar para a rede do provedor. No servidor do
    // escritório, uma agenda da própria rede (Nextcloud, por exemplo) continua valendo.
    r = await buscarPublico(endereco(url), { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'SciAdv', accept: 'text/calendar' } },
      { permitirInterno: process.env.SCIADV_HOSPEDADO !== 'sim' });
  } catch (erro) {
    if (erro instanceof ErroEnderecoInterno) throw new ErroAgenda('Este endereço de agenda não é permitido. Use o endereço secreto (iCal) do Google ou do Outlook.');
    throw new ErroAgenda('Não foi possível acessar o endereço da agenda. Confira a internet e o endereço.');
  }
  if (r.status === 401 || r.status === 403 || r.status === 404) {
    throw new ErroAgenda('A agenda não foi encontrada ou o endereço deixou de valer. Copie de novo o endereço secreto (iCal) da agenda.');
  }
  if (!r.ok) throw new ErroAgenda(`O servidor da agenda respondeu com erro ${r.status}.`);
  const dados = Buffer.from(await r.arrayBuffer());
  if (dados.length > LIMITE_BYTES) throw new ErroAgenda('A agenda é grande demais (mais de 15 MB).');
  const agora = Date.now();
  try {
    return lerIcs(dados.toString('utf8'), new Date(agora - JANELA_ANTES), new Date(agora + JANELA_DEPOIS), fuso).slice(0, MAX_EVENTOS);
  } catch (erro) {
    throw new ErroAgenda(`${(erro as Error).message} Use o endereço "secreto no formato iCal" (Google) ou "ICS" (Outlook).`);
  }
}

@Injectable()
export class AgendasExternasService {
  private readonly log = new Logger('Agendas externas');
  private rodando = false;

  constructor(private readonly banco: BancoService) {}

  /** Troca os horários guardados da agenda pelos lidos agora. */
  async gravar(agendaId: string, ocorrencias: Ocorrencia[] | null, erro: string | null) {
    await this.banco.comoSistema(async (c) => {
      const a = (await c.query<{ escritorio_id: string; usuario_id: string }>(
        'select escritorio_id, usuario_id from app.agendas_externas where id = $1', [agendaId])).rows[0];
      if (!a) return;
      if (!ocorrencias) {
        await c.query(
          `update app.agendas_externas set erro = $2, falhas_seguidas = falhas_seguidas + 1, ultima_sync_em = now() where id = $1`, [agendaId, erro]);
        return;
      }
      await c.query('delete from app.bloqueios_externos where agenda_id = $1', [agendaId]);
      for (const o of ocorrencias) {
        await c.query(
          `insert into app.bloqueios_externos (escritorio_id, usuario_id, agenda_id, id_externo, inicio, fim, titulo, local, dia_inteiro)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (usuario_id, id_externo) do nothing`,
          [a.escritorio_id, a.usuario_id, agendaId, `${agendaId}|${o.uid}`.slice(0, 500), o.inicio, o.fim, o.titulo, o.local, o.diaInteiro]);
      }
      await c.query(
        `update app.agendas_externas set erro = null, falhas_seguidas = 0, ultima_sync_em = now(), eventos = $2 where id = $1`,
        [agendaId, ocorrencias.length]);
    });
  }

  /** Lê as agendas vencidas (ou as escolhidas, na hora). Uma conexão por vez: lê, fecha, baixa, grava. */
  async sincronizar(opcoes: { agendaId?: string; forcar?: boolean } = {}) {
    if (this.rodando && !opcoes.agendaId) return { lidas: 0 };
    if (!opcoes.agendaId) this.rodando = true;
    try {
      const agendas = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; url_cifrada: string; fuso: string }>(
        `select a.id, a.url_cifrada, e.fuso_horario fuso from app.agendas_externas a join app.escritorios e on e.id = a.escritorio_id
          where a.ativo and ($1::uuid is null or a.id = $1)
            and ($2 or a.ultima_sync_em is null or a.ultima_sync_em < now() - $3 * interval '1 millisecond')
            -- Depois de 20 falhas seguidas, tenta de 6 em 6 horas em vez de desistir para sempre; e o
            -- botão Sincronizar (agenda escolhida) tenta sempre.
            and ($1::uuid is not null or a.falhas_seguidas < 20 or a.ultima_sync_em < now() - interval '6 hours')
          order by a.ultima_sync_em nulls first limit 50`, [opcoes.agendaId ?? null, !!opcoes.forcar, INTERVALO_MS])).rows);
      let lidas = 0;
      let ultimoErro: string | null = null;
      for (const a of agendas) {
        try {
          await this.gravar(a.id, await baixarAgenda(decifrar(a.url_cifrada, 'agenda-externa'), a.fuso), null);
          lidas++;
        } catch (erro) {
          ultimoErro = erro instanceof ErroAgenda ? erro.message : 'Falha ao ler a agenda.';
          if (!(erro instanceof ErroAgenda)) this.log.warn(`Agenda ${a.id}: ${(erro as Error).message}`);
          await this.gravar(a.id, null, ultimoErro);
        }
      }
      return { lidas, erro: ultimoErro };
    } finally {
      if (!opcoes.agendaId) this.rodando = false;
    }
  }
}

/** Cada pessoa liga a própria agenda do Google ou do Outlook (só ela vê o cadastro e os títulos). */
@Controller('agendas-externas')
@UseGuards(ContextoGuard)
export class AgendasExternasController {
  constructor(private readonly banco: BancoService, private readonly servico: AgendasExternasService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select id, provedor, nome, ativo, ultima_sync_em, eventos, erro, criado_em from app.agendas_externas
        where usuario_id = app.usuario_atual() order by criado_em`)).rows);
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const provedor = umDe(b.provedor, 'a agenda', ['google', 'outlook', 'outro'] as const)!;
    const nome = texto(b.nome, 'o nome', { obrigatorio: false, max: 80 }) ?? (provedor === 'google' ? 'Google Agenda' : provedor === 'outlook' ? 'Outlook' : 'Agenda externa');
    const url = texto(b.url, 'o endereço da agenda', { max: 2000 })!;
    if (!/^(https?|webcals?):\/\/[^\s]+$/i.test(url)) throw new BadRequestException('Cole o endereço completo da agenda (começa com https:// ou webcal://).');
    const hash = createHash('sha256').update(endereco(url)).digest('hex');
    const fuso = await this.banco.comEscritorio(ctx, async (c) => {
      if ((await c.query('select 1 from app.agendas_externas where usuario_id = app.usuario_atual() and url_hash = $1', [hash])).rowCount) {
        throw new BadRequestException('Esta agenda já está ligada.');
      }
      return (await c.query<{ f: string }>('select fuso_horario f from app.escritorios where id = app.tenant_atual()')).rows[0]!.f;
    });
    // Confere o endereço antes de guardar: se não for uma agenda, a pessoa sabe na hora.
    let ocorrencias: Ocorrencia[];
    try {
      ocorrencias = await baixarAgenda(url, fuso);
    } catch (erro) {
      if (erro instanceof ErroAgenda) throw new BadRequestException(erro.message);
      throw erro;
    }
    const id = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ id: string }>(
      `insert into app.agendas_externas (usuario_id, provedor, nome, url_cifrada, url_hash) values (app.usuario_atual(), $1, $2, $3, $4) returning id`,
      [provedor, nome, cifrar(endereco(url), 'agenda-externa'), hash])).rows[0]!.id);
    await this.servico.gravar(id, ocorrencias, null);
    return { id, eventos: ocorrencias.length };
  }

  private async minha(ctx: ContextoRequisicao, id: string) {
    await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.agendas_externas where id = $1 and usuario_id = app.usuario_atual()', [id])).rowCount) {
        throw new NotFoundException('Agenda não encontrada.');
      }
    });
  }

  @Post(':id/sincronizar')
  @HttpCode(200)
  async sincronizar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.minha(ctx, id);
    const r = await this.servico.sincronizar({ agendaId: id, forcar: true });
    if (r.erro) throw new BadRequestException(r.erro);
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'select id, eventos, ultima_sync_em from app.agendas_externas where id = $1', [id])).rows[0]);
  }

  @Delete(':id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.minha(ctx, id);
    await this.banco.comEscritorio(ctx, (c) => c.query('delete from app.agendas_externas where id = $1', [id]));
    return { id };
  }
}
