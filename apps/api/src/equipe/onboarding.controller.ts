import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, uuid } from '../validacao.js';
import { trilhaDe } from './equipe.js';

/**
 * Acessos que a pessoa nova precisa ter. Os dois primeiros o SciAdv confere sozinho; os outros
 * acontecem fora dele e a gestão marca quando liberar.
 */
export const ACESSOS: { item: string; titulo: string; automatico: boolean }[] = [
  { item: 'conta', titulo: 'Conta no SciAdv ativa', automatico: true },
  { item: '2fa', titulo: 'Verificação em duas etapas (código do celular) ligada', automatico: true },
  { item: 'email', titulo: 'E-mail do escritório criado', automatico: false },
  { item: 'certificado', titulo: 'Certificado digital (A1 ou token) em mãos', automatico: false },
  { item: 'tribunais', titulo: 'Cadastro nos sistemas dos tribunais (PJe, e-SAJ, eproc)', automatico: false },
  { item: 'pasta_rede', titulo: 'Pasta de rede e impressora', automatico: false },
  { item: 'whatsapp', titulo: 'Acesso ao WhatsApp do escritório', automatico: false },
];
const MANUAIS = ACESSOS.filter((a) => !a.automatico).map((a) => a.item);

/**
 * Onboarding do novo colaborador (backlog 356): trilha (196), acessos a liberar e o primeiro caso
 * acompanhado, com o progresso de todos visível à coordenação. Cada um vê o próprio.
 */
@Controller('equipe/onboarding')
@UseGuards(ContextoGuard)
export class OnboardingColaboradorController {
  constructor(private readonly banco: BancoService) {}

  private async gestao(c: pg.PoolClient) {
    return (await c.query<{ ok: boolean }>(`select app.papel_atual() in ('socio_admin', 'coordenador') ok`)).rows[0]!.ok;
  }

  private async exigirGestao(c: pg.PoolClient) {
    if (!(await this.gestao(c))) throw new ForbiddenException('Somente sócio ou coordenação pode fazer isso.');
  }

  private async ficha(c: pg.PoolClient, usuarioId: string) {
    const u = (await c.query<{ id: string; nome: string; papel: string; ativo: boolean; dois_fatores: boolean; criado_em: string; feitos: string[] }>(
      `select u.id, u.nome, u.papel::text papel, u.ativo, coalesce((select s.totp_ativo from auth.seguranca_da_equipe() s where s.usuario_id = u.id), false) dois_fatores, u.criado_em,
              coalesce((select array_agg(passo) from app.treinamento_progresso t where t.usuario_id = u.id), '{}') feitos
         from app.usuarios u where u.id = $1`, [usuarioId])).rows[0];
    if (!u) throw new NotFoundException('Pessoa não encontrada.');
    const liberados = new Map((await c.query<{ item: string; liberado_em: string; por: string }>(
      `select a.item, a.liberado_em, l.nome por from app.onboarding_acessos a left join app.usuarios l on l.id = a.liberado_por where a.usuario_id = $1`,
      [usuarioId])).rows.map((r) => [r.item, r]));
    const acessos = ACESSOS.map((a) => {
      if (a.item === 'conta') return { ...a, liberado: u.ativo, em: null, por: null };
      if (a.item === '2fa') return { ...a, liberado: u.dois_fatores, em: null, por: null };
      const l = liberados.get(a.item);
      return { ...a, liberado: !!l, em: l?.liberado_em ?? null, por: l?.por ?? null };
    });
    const passos = trilhaDe(u.papel).passos;
    const caso = (await c.query(
      `select oc.processo_id, app.cnj_formatar(p.numero_cnj) numero_cnj, oc.mentor_id, m.nome mentor, oc.definido_em, oc.concluido_em, cp.nome concluido_por, oc.nota
         from app.onboarding_caso oc left join app.processos p on p.id = oc.processo_id
         join app.usuarios m on m.id = oc.mentor_id left join app.usuarios cp on cp.id = oc.concluido_por
        where oc.usuario_id = $1`, [usuarioId])).rows[0] ?? null;
    return {
      id: u.id, nome: u.nome, papel: u.papel, desde: u.criado_em,
      trilha: { concluidos: passos.filter((p) => u.feitos.includes(p.id)).length, total: passos.length },
      acessos, acessosLiberados: acessos.filter((a) => a.liberado).length,
      caso,
    };
  }

  /** O andamento de toda a equipe, para a coordenação acompanhar quem está chegando. */
  @Get()
  async equipe(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirGestao(c);
      const ids = (await c.query<{ id: string }>('select id from app.usuarios where ativo order by criado_em desc')).rows;
      const fichas = [];
      for (const { id } of ids) fichas.push(await this.ficha(c, id));
      return fichas.map((f) => ({ ...f, completo: f.trilha.concluidos === f.trilha.total && f.acessosLiberados === ACESSOS.length && !!f.caso?.concluido_em }));
    });
  }

  /** Quem eu acompanho no primeiro caso: quem acompanha confirma, mesmo sem ser da gestão. */
  @Get('acompanho')
  async acompanho(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const ids = (await c.query<{ usuario_id: string }>(
        'select usuario_id from app.onboarding_caso where mentor_id = app.usuario_atual() order by definido_em desc')).rows;
      const fichas = [];
      for (const { usuario_id } of ids) fichas.push(await this.ficha(c, usuario_id));
      return fichas;
    });
  }

  @Get(':usuarioId')
  async uma(@Contexto() ctx: ContextoRequisicao, @Param('usuarioId', ParseUUIDPipe) usuarioId: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (usuarioId !== ctx.usuarioId) await this.exigirGestao(c);
      return this.ficha(c, usuarioId);
    });
  }

  @Put(':usuarioId/acessos/:item')
  @HttpCode(200)
  async acesso(@Contexto() ctx: ContextoRequisicao, @Param('usuarioId', ParseUUIDPipe) usuarioId: string, @Param('item') item: string, @Body() b: Record<string, unknown>) {
    if (!ACESSOS.some((a) => a.item === item)) throw new NotFoundException('Acesso não encontrado.');
    if (!MANUAIS.includes(item)) throw new BadRequestException('Este item o SciAdv confere sozinho: não precisa marcar.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirGestao(c);
      await this.ficha(c, usuarioId);
      if (b.liberado === false) await c.query('delete from app.onboarding_acessos where usuario_id = $1 and item = $2', [usuarioId, item]);
      else await c.query('insert into app.onboarding_acessos (usuario_id, item) values ($1, $2) on conflict do nothing', [usuarioId, item]);
      return this.ficha(c, usuarioId);
    });
  }

  /** O primeiro caso: um processo de verdade, acompanhado por um colega que confirma quando terminar. */
  @Put(':usuarioId/caso')
  @HttpCode(200)
  async definirCaso(@Contexto() ctx: ContextoRequisicao, @Param('usuarioId', ParseUUIDPipe) usuarioId: string, @Body() b: Record<string, unknown>) {
    const processoId = uuid(b.processoId, 'o processo')!;
    const mentorId = uuid(b.mentorId, 'quem acompanha')!;
    if (mentorId === usuarioId) throw new BadRequestException('Quem acompanha precisa ser outra pessoa.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirGestao(c);
      const novo = await this.ficha(c, usuarioId);
      const p = (await c.query<{ numero: string }>('select app.cnj_formatar(numero_cnj) numero from app.processos where id = $1', [processoId])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      if (!(await c.query('select 1 from app.usuarios where id = $1 and ativo', [mentorId])).rowCount) throw new NotFoundException('Quem acompanha não está na equipe.');
      await c.query(
        `insert into app.onboarding_caso (usuario_id, processo_id, mentor_id) values ($1, $2, $3)
         on conflict (usuario_id) do update set processo_id = excluded.processo_id, mentor_id = excluded.mentor_id,
           definido_por = app.usuario_atual(), definido_em = now(), concluido_em = null, concluido_por = null, nota = null`,
        [usuarioId, processoId, mentorId]);
      const eu = await quemSouEu(c);
      await alertar(c, {
        destinatarioId: mentorId, nivel: 'medio', tipo: 'onboarding_caso', titulo: `Você acompanha o primeiro caso de ${novo.nome}`,
        corpo: `${eu} pediu que você acompanhe ${novo.nome} no processo ${p.numero}.`, chave: `onboarding_caso:${usuarioId}:${processoId}:${mentorId}`, processoId,
      });
      return this.ficha(c, usuarioId);
    });
  }

  /** Quem acompanhou (ou a gestão) confirma que o primeiro caso foi feito, com uma nota. */
  @Post(':usuarioId/caso/concluir')
  @HttpCode(200)
  async concluirCaso(@Contexto() ctx: ContextoRequisicao, @Param('usuarioId', ParseUUIDPipe) usuarioId: string, @Body() b: Record<string, unknown>) {
    const nota = texto(b.nota, 'a nota', { obrigatorio: false, max: 1000 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const caso = (await c.query<{ mentor_id: string; concluido_em: string | null }>(
        'select mentor_id, concluido_em from app.onboarding_caso where usuario_id = $1', [usuarioId])).rows[0];
      if (!caso) throw new NotFoundException('O primeiro caso ainda não foi escolhido.');
      if (caso.mentor_id !== ctx.usuarioId && !(await this.gestao(c))) throw new ForbiddenException('Quem confirma é quem acompanhou, ou a gestão.');
      if (caso.concluido_em) throw new BadRequestException('O primeiro caso já foi confirmado.');
      await c.query('update app.onboarding_caso set concluido_em = now(), concluido_por = app.usuario_atual(), nota = $2 where usuario_id = $1', [usuarioId, nota]);
      return this.ficha(c, usuarioId);
    });
  }
}
