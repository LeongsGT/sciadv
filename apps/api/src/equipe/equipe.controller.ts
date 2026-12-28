import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { gerarHashSenha } from '../auth/token.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar, decifrar } from '../cifra.js';
import { data, texto, umDe, uuid } from '../validacao.js';
import { hashChave } from './api-publica.controller.js';
import { RotinasService } from '../infra/rotinas.service.js';
import { ChatService } from './chat.service.js';
import { mensagemChat, trilhaDe, webhookValido } from './equipe.js';

const MOTIVOS = ['ferias', 'licenca', 'saude', 'curso', 'outro'] as const;
const NIVEIS = ['critico', 'alto', 'medio', 'informativo'];

/** Equipe e gestão (backlog 191, 192, 195 a 199). */
@Controller()
@UseGuards(ContextoGuard, RecursoGuard)
export class EquipeController {
  constructor(private readonly banco: BancoService, private readonly chat: ChatService, private readonly rotinas: RotinasService) {}

  private async papel(c: pg.PoolClient) {
    return (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p;
  }

  private async exigirGestao(c: pg.PoolClient) {
    if (!['socio_admin', 'coordenador'].includes(await this.papel(c))) throw new ForbiddenException('Somente sócio ou coordenação pode fazer isso.');
  }

  private async exigirSocio(c: pg.PoolClient) {
    if ((await this.papel(c)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador pode fazer isso.');
  }

  // --- 191: ausências ------------------------------------------------------------------------------

  @Get('ausencias')
  async ausencias(@Contexto() ctx: ContextoRequisicao, @Query('passadas') passadas?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const itens = (await c.query(
        `select a.id, a.usuario_id, u.nome, a.inicio::text inicio, a.fim::text fim, a.motivo, a.substituto_id, s.nome substituto, a.observacao,
                $1::date between a.inicio and a.fim fora_hoje,
                (select count(*)::int from app.prazos pz where pz.responsavel_id = a.usuario_id and pz.status = 'aberto' and pz.data_vencimento between a.inicio and a.fim + 2) prazos_no_periodo,
                (select count(*)::int from app.tarefas t where t.responsavel_id = a.usuario_id and t.status not in ('concluida', 'cancelada')
                    and (t.data_interna is null or t.data_interna::date between a.inicio and a.fim + 2)) tarefas_abertas
           from app.ausencias a join app.usuarios u on u.id = a.usuario_id left join app.usuarios s on s.id = a.substituto_id
          where a.cancelada_em is null and ($2 or a.fim >= $1::date) order by a.inicio`, [hoje, passadas === 'sim'])).rows;
      return { hoje, itens };
    });
  }

  @Post('ausencias')
  async novaAusencia(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const usuarioId = uuid(b.usuarioId, 'a pessoa', { obrigatorio: false }) ?? ctx.usuarioId;
    const inicio = data(b.inicio, 'o início')!;
    const fim = data(b.fim, 'o fim')!;
    if (fim < inicio) throw new BadRequestException('O fim precisa ser depois do início.');
    const substituto = uuid(b.substitutoId, 'o substituto', { obrigatorio: false });
    if (substituto === usuarioId) throw new BadRequestException('O substituto precisa ser outra pessoa.');
    const motivo = umDe(b.motivo ?? 'ferias', 'o motivo', MOTIVOS)!;
    const observacao = texto(b.observacao, 'a observação', { obrigatorio: false, max: 500 });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (usuarioId !== ctx.usuarioId) await this.exigirGestao(c);
      if (substituto && (await c.query(
        `select 1 from app.ausencias where usuario_id = $1 and cancelada_em is null and inicio <= $3 and fim >= $2`, [substituto, inicio, fim])).rowCount) {
        throw new BadRequestException('O substituto também estará ausente nesse período.');
      }
      if ((await c.query(`select 1 from app.ausencias where usuario_id = $1 and cancelada_em is null and inicio <= $3 and fim >= $2`, [usuarioId, inicio, fim])).rowCount) {
        throw new BadRequestException('Já há uma ausência dessa pessoa nesse período.');
      }
      // Cobertura obrigatória (353): com prazo aberto vencendo durante a ausência (ou até 2 dias
      // depois, a mesma janela das pendências), a ausência só entra com quem cobre. Sem prazo, o
      // substituto segue opcional e a gestão é avisada do que for atribuído a quem está fora.
      if (!substituto) {
        const n = (await c.query<{ n: number }>(
          `select count(*)::int n from app.prazos where responsavel_id = $1 and status = 'aberto' and data_vencimento between $2::date and $3::date + 2`,
          [usuarioId, inicio, fim])).rows[0]!.n;
        if (n > 0) {
          throw new BadRequestException(`Há ${n} prazo${n > 1 ? 's' : ''} aberto${n > 1 ? 's' : ''} vencendo nesse período. Escolha quem cobre a ausência; depois dá para redistribuir cada prazo para outra pessoa.`);
        }
      }
      return (await c.query<{ id: string }>(
        'insert into app.ausencias (usuario_id, inicio, fim, motivo, substituto_id, observacao) values ($1, $2, $3, $4, $5, $6) returning id',
        [usuarioId, inicio, fim, motivo, substituto, observacao])).rows[0]!;
    });
  }

  @Post('ausencias/:id/cancelar')
  @HttpCode(200)
  async cancelarAusencia(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ usuario_id: string }>('select usuario_id from app.ausencias where id = $1 and cancelada_em is null', [id])).rows[0];
      if (!a) throw new NotFoundException('Ausência não encontrada.');
      if (a.usuario_id !== ctx.usuarioId) await this.exigirGestao(c);
      await c.query('update app.ausencias set cancelada_em = now() where id = $1', [id]);
      return { id };
    });
  }

  /** O que está com a pessoa e vence durante a ausência (ou logo depois): para redistribuir. */
  @Get('ausencias/:id/pendencias')
  async pendencias(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ usuario_id: string; inicio: string; fim: string; substituto_id: string | null }>(
        'select usuario_id, inicio::text inicio, fim::text fim, substituto_id from app.ausencias where id = $1 and cancelada_em is null', [id])).rows[0];
      if (!a) throw new NotFoundException('Ausência não encontrada.');
      const prazos = (await c.query(
        `select pz.id, pz.descricao, pz.data_vencimento::text vencimento, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.prazos pz join app.processos pr on pr.id = pz.processo_id
          where pz.responsavel_id = $1 and pz.status = 'aberto' and pz.data_vencimento between $2::date and $3::date + 2 order by pz.data_vencimento`,
        [a.usuario_id, a.inicio, a.fim])).rows;
      const tarefas = (await c.query(
        `select t.id, t.titulo, t.data_interna::date::text data, t.status::text status, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.tarefas t left join app.processos pr on pr.id = t.processo_id
          where t.responsavel_id = $1 and t.status not in ('concluida', 'cancelada')
            and (t.data_interna is null or t.data_interna::date between $2::date and $3::date + 2) order by t.data_interna nulls last`,
        [a.usuario_id, a.inicio, a.fim])).rows;
      return { ...a, prazos, tarefas };
    });
  }

  @Post('ausencias/:id/redistribuir')
  @HttpCode(200)
  async redistribuir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const lista = (v: unknown) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((x) => uuid(x, 'o item')!);
    const prazos = lista(b.prazos);
    const tarefas = lista(b.tarefas);
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirGestao(c);
      const a = (await c.query<{ usuario_id: string; substituto_id: string | null }>('select usuario_id, substituto_id from app.ausencias where id = $1 and cancelada_em is null', [id])).rows[0];
      if (!a) throw new NotFoundException('Ausência não encontrada.');
      const para = uuid(b.paraId, 'quem assume', { obrigatorio: false }) ?? a.substituto_id;
      if (!para) throw new BadRequestException('Escolha quem assume.');
      if (para === a.usuario_id) throw new BadRequestException('Escolha outra pessoa.');
      const p = await c.query(`update app.prazos set responsavel_id = $1 where id = any($2) and responsavel_id = $3 and status = 'aberto'`, [para, prazos, a.usuario_id]);
      const t = await c.query(`update app.tarefas set responsavel_id = $1 where id = any($2) and responsavel_id = $3`, [para, tarefas, a.usuario_id]);
      return { prazos: p.rowCount, tarefas: t.rowCount };
    });
  }

  // --- 192: produtividade ------------------------------------------------------------------------------

  /**
   * Números por pessoa para planejar a carga, não para vigiar: só a gestão vê os de todos; cada um
   * vê os próprios. Sem ranking, sem tempo de tela: prazos, tarefas, horas lançadas e carga atual.
   */
  @Get('equipe/produtividade')
  async produtividade(@Contexto() ctx: ContextoRequisicao, @Query('de') de?: string, @Query('ate') ate?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const inicio = data(de, 'a data inicial', { obrigatorio: false }) ?? `${hoje.slice(0, 7)}-01`;
      const fim = data(ate, 'a data final', { obrigatorio: false }) ?? hoje;
      const gestao = ['socio_admin', 'coordenador'].includes(await this.papel(c));
      const pessoas = (await c.query(
        `select u.id, u.nome, u.papel::text papel,
                (select count(*)::int from app.prazos pz where pz.responsavel_id = u.id and app.dia_local(pz.baixado_em) between $1 and $2) prazos_cumpridos,
                (select count(*)::int from app.prazos pz where pz.responsavel_id = u.id and app.dia_local(pz.baixado_em) between $1 and $2 and app.dia_local(pz.baixado_em) <= pz.data_vencimento) prazos_no_prazo,
                (select count(*)::int from app.prazos pz where pz.responsavel_id = u.id and pz.status = 'perdido' and pz.data_vencimento between $1 and $2) prazos_perdidos,
                (select count(*)::int from app.prazos pz where pz.responsavel_id = u.id and pz.status = 'aberto' and pz.data_vencimento < $3) prazos_atrasados,
                (select count(*)::int from app.tarefas t where t.responsavel_id = u.id and app.dia_local(t.concluida_em) between $1 and $2) tarefas_concluidas,
                (select coalesce(sum(t.devolucoes), 0)::int from app.tarefas t where t.responsavel_id = u.id and app.dia_local(t.concluida_em) between $1 and $2) devolucoes,
                (select coalesce(sum(a.minutos), 0)::int from app.apontamentos a where a.usuario_id = u.id and a.data between $1 and $2 and a.minutos is not null) minutos,
                (select count(*)::int from app.prazos pz where pz.responsavel_id = u.id and pz.status = 'aberto' and pz.data_vencimento between $3 and $3::date + 7) carga_prazos_semana,
                (select count(*)::int from app.tarefas t where t.responsavel_id = u.id and t.status not in ('concluida', 'cancelada')) carga_tarefas,
                exists (select 1 from app.ausencias au where au.usuario_id = u.id and au.cancelada_em is null and $3::date between au.inicio and au.fim) ausente
           from app.usuarios u where u.ativo and ($4 or u.id = app.usuario_atual()) order by u.nome`, [inicio, fim, hoje, gestao])).rows;
      return { de: inicio, ate: fim, todos: gestao, pessoas };
    });
  }

  // --- 196: treinamento ---------------------------------------------------------------------------------

  @Get('treinamento')
  async treinamento(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const trilha = trilhaDe(await this.papel(c));
      const feitos = new Set((await c.query<{ passo: string }>('select passo from app.treinamento_progresso where usuario_id = app.usuario_atual()')).rows.map((r) => r.passo));
      return { ...trilha, passos: trilha.passos.map((p) => ({ ...p, concluido: feitos.has(p.id) })), concluidos: trilha.passos.filter((p) => feitos.has(p.id)).length };
    });
  }

  @Post('treinamento/:passo')
  @HttpCode(200)
  async concluirPasso(@Contexto() ctx: ContextoRequisicao, @Param('passo') passo: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!trilhaDe(await this.papel(c)).passos.some((p) => p.id === passo)) throw new NotFoundException('Passo não encontrado.');
      if (b.desfazer === true) await c.query('delete from app.treinamento_progresso where usuario_id = app.usuario_atual() and passo = $1', [passo]);
      else await c.query('insert into app.treinamento_progresso (passo) values ($1) on conflict do nothing', [passo]);
      return { passo };
    });
  }

  @Get('treinamento/equipe')
  async treinamentoEquipe(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirGestao(c);
      const pessoas = (await c.query<{ id: string; nome: string; papel: string; feitos: string[] }>(
        `select u.id, u.nome, u.papel::text papel, coalesce((select array_agg(passo) from app.treinamento_progresso t where t.usuario_id = u.id), '{}') feitos
           from app.usuarios u where u.ativo order by u.nome`)).rows;
      return pessoas.map((p) => {
        const passos = trilhaDe(p.papel).passos;
        return { id: p.id, nome: p.nome, papel: p.papel, total: passos.length, concluidos: passos.filter((x) => p.feitos.includes(x.id)).length };
      });
    });
  }

  // --- 198: Teams e Slack -------------------------------------------------------------------------------

  @Get('integracoes/chat')
  async chats(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      return (await c.query<{ id: string; tipo: string; nome: string; url_cifrada: string; niveis: string[]; ativo: boolean; ultimo_envio: string | null; ultimo_erro: string | null }>(
        'select id, tipo, nome, url_cifrada, niveis, ativo, ultimo_envio, ultimo_erro from app.webhooks_chat order by criado_em')).rows
        .map(({ url_cifrada, ...w }) => {
          let final = '';
          try { final = decifrar(url_cifrada, 'webhook-chat').slice(-6); } catch { final = '?'; }
          return { ...w, urlFinal: final };
        });
    });
  }

  @Post('integracoes/chat')
  async novoChat(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o serviço', ['slack', 'teams'] as const)!;
    const nome = texto(b.nome, 'o nome do canal', { max: 80 })!;
    const url = texto(b.url, 'o endereço do webhook', { max: 1000 })!;
    if (!webhookValido(tipo, url)) throw new BadRequestException(tipo === 'slack' ? 'Use o endereço do Incoming Webhook (https://hooks.slack.com/...).' : 'Use o endereço do fluxo do Teams (Workflows: "quando um pedido de webhook é recebido").');
    const niveis = (Array.isArray(b.niveis) ? b.niveis : String(b.niveis ?? 'critico,alto').split(',')).map((x) => String(x).trim()).filter((x) => NIVEIS.includes(x));
    if (!niveis.length) throw new BadRequestException('Escolha ao menos um nível de alerta.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      return (await c.query<{ id: string }>('insert into app.webhooks_chat (tipo, nome, url_cifrada, niveis) values ($1, $2, $3, $4) returning id',
        [tipo, nome, cifrar(url, 'webhook-chat'), niveis])).rows[0]!;
    });
  }

  @Delete('integracoes/chat/:id')
  async apagarChat(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      await c.query('delete from app.webhooks_chat where id = $1', [id]);
      return { id };
    });
  }

  @Post('integracoes/chat/:id/testar')
  @HttpCode(200)
  async testarChat(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const w = await this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      const r = (await c.query<{ tipo: 'slack' | 'teams'; url_cifrada: string; nome: string }>('select tipo, url_cifrada, nome from app.webhooks_chat where id = $1', [id])).rows[0];
      if (!r) throw new NotFoundException('Canal não encontrado.');
      return r;
    });
    try {
      await this.chat.postar(decifrar(w.url_cifrada, 'webhook-chat'), mensagemChat(w.tipo, { nivel: 'informativo', titulo: 'Teste do SciAdv', corpo: `Os alertas do escritório vão chegar em "${w.nome}".`, destinatario: 'equipe', link: null }));
    } catch (e) {
      throw new BadRequestException(`Não foi: ${(e as Error).message}`);
    }
    return { ok: true };
  }

  /** "Enviar agora": manda aos canais os alertas pendentes (o vigia faz isso a cada 5 minutos). */
  @Post('integracoes/chat/enviar')
  @HttpCode(200)
  async enviarChat(@Contexto() ctx: ContextoRequisicao) {
    await this.banco.comEscritorio(ctx, (c) => this.exigirSocio(c));
    // Pela fila das rotinas: espera a rodada do vigia em curso, para não mandar o mesmo alerta duas vezes.
    return { enviados: (await this.rotinas.executarAgora('chat', () => this.chat.enviarPendentes())) ?? 0 };
  }

  // --- 199: chaves da API --------------------------------------------------------------------------------

  @Get('integracoes/chaves')
  async chaves(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      return (await c.query(
        `select k.id, k.nome, k.prefixo, k.escrita, k.criado_em, u.nome criado_por, k.ultimo_uso, k.usos, k.revogada_em
           from app.chaves_api k join app.usuarios u on u.id = k.criado_por order by k.revogada_em nulls first, k.criado_em desc`)).rows;
    });
  }

  @Post('integracoes/chaves')
  async novaChave(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome da chave', { max: 80 })!;
    const escrita = b.escrita === true || b.escrita === 'on';
    const prefixo = randomBytes(6).toString('hex').slice(0, 8);
    const segredo = randomBytes(30).toString('base64url');
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      const r = (await c.query<{ id: string }>('insert into app.chaves_api (nome, prefixo, hash, escrita) values ($1, $2, $3, $4) returning id',
        [nome, prefixo, hashChave(segredo), escrita])).rows[0]!;
      return { id: r.id, chave: `sciadv_${prefixo}_${segredo}` };
    });
  }

  @Post('integracoes/chaves/:id/revogar')
  @HttpCode(200)
  async revogarChave(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      const r = await c.query('update app.chaves_api set revogada_em = now() where id = $1 and revogada_em is null', [id]);
      if (!r.rowCount) throw new NotFoundException('Chave não encontrada ou já revogada.');
      return { id };
    });
  }

  // --- 195: filiais ---------------------------------------------------------------------------------------

  /** Cria outro escritório (filial) nesta instalação, no mesmo grupo, com um sócio administrador próprio. */
  @Post('filiais')
  @ExigirRecurso('filiais')
  async novaFilial(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome da filial', { max: 200 })!;
    const cnpj = typeof b.cnpj === 'string' && b.cnpj.replace(/\D/g, '') ? b.cnpj.replace(/\D/g, '') : null;
    if (cnpj && cnpj.length !== 14) throw new BadRequestException('O CNPJ precisa ter 14 dígitos.');
    const admin = texto(b.administrador, 'o nome de quem administra a filial', { max: 200 })!;
    const email = texto(b.email, 'o e-mail de quem administra a filial', { max: 200 })!.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('E-mail inválido.');
    if (typeof b.senha !== 'string' || b.senha.length < 10) throw new BadRequestException('A senha inicial precisa ter ao menos 10 caracteres.');
    const hash = await gerarHashSenha(b.senha);
    const grupo = await this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      const atual = (await c.query<{ g: string | null }>('select grupo_id g from app.escritorios where id = app.tenant_atual()')).rows[0]!.g;
      const g = atual ?? randomUUID();
      if (!atual) await c.query('update app.escritorios set grupo_id = $1 where id = app.tenant_atual()', [g]);
      return g;
    });
    const escritorioId = randomUUID();
    const usuarioId = randomUUID();
    try {
      await this.banco.comEscritorio({ escritorioId, usuarioId }, async (c) => {
        await c.query('insert into app.escritorios (id, nome, cnpj, grupo_id) values ($1, $2, $3, $4)', [escritorioId, nome, cnpj, grupo]);
        await c.query(`insert into app.usuarios (id, nome, email, papel) values ($1, $2, $3, 'socio_admin')`, [usuarioId, admin, email]);
        await c.query('select app.semear_escritorio()');
        await c.query('select auth.definir_senha($1, $2)', [usuarioId, hash]);
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new BadRequestException('Esse e-mail já é usado por alguém nesta instalação. Use outro para a filial.');
      throw e;
    }
    return { id: escritorioId, grupo };
  }

  /**
   * Números consolidados do grupo (matriz e filiais): só para o sócio administrador de um escritório
   * do grupo. Lidos pelo papel do sistema, sem dados de clientes, só totais.
   */
  @Get('grupo/consolidado')
  // Sem o recurso de filiais nao existe grupo para consolidar.
  @ExigirRecurso('filiais')
  async consolidado(@Contexto() ctx: ContextoRequisicao) {
    const grupo = await this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirSocio(c);
      return (await c.query<{ g: string | null }>('select grupo_id g from app.escritorios where id = app.tenant_atual()')).rows[0]!.g;
    });
    if (!grupo) return { grupo: null, escritorios: [] };
    const escritorios = await this.banco.comoSistema(async (c) => (await c.query<Record<string, string | number | boolean>>(
      `select e.id, e.nome, e.id = $2 atual,
              (select count(*)::int from app.processos p where p.escritorio_id = e.id and p.status = 'ativo' and p.vinculo = 'carteira') processos_ativos,
              (select count(*)::int from app.processos p where p.escritorio_id = e.id and p.criado_em >= date_trunc('month', now())) processos_novos_mes,
              (select count(*)::int from app.prazos pz where pz.escritorio_id = e.id and pz.status = 'aberto') prazos_abertos,
              (select count(*)::int from app.prazos pz where pz.escritorio_id = e.id and pz.status = 'aberto' and pz.data_vencimento < (now() at time zone e.fuso_horario)::date) prazos_vencidos,
              (select coalesce(sum(l.valor_pago), 0) from app.lancamentos l where l.escritorio_id = e.id and l.natureza = 'receita' and l.cancelado_em is null
                  and l.pago_em >= date_trunc('month', now())::date and l.categoria not in ('reembolso', 'repasse')) recebido_mes,
              (select coalesce(sum(l.valor), 0) from app.lancamentos l where l.escritorio_id = e.id and l.natureza = 'receita' and l.cancelado_em is null
                  and l.pago_em is null) a_receber,
              (select count(*)::int from app.usuarios u where u.escritorio_id = e.id and u.ativo) pessoas
         from app.escritorios e where e.grupo_id = $1 order by e.id = $2 desc, e.nome`, [grupo, ctx.escritorioId])).rows);
    const soma = (k: string) => escritorios.reduce((s, e) => s + Number(e[k] ?? 0), 0);
    return {
      grupo, escritorios,
      total: Object.fromEntries(['processos_ativos', 'processos_novos_mes', 'prazos_abertos', 'prazos_vencidos', 'recebido_mes', 'a_receber', 'pessoas']
        .map((k) => [k, Math.round(soma(k) * 100) / 100])),
    };
  }

  // --- 197: modo apresentação -----------------------------------------------------------------------------

  @Get('apresentacao')
  async apresentacao(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.exigirGestao(c);
      const hoje = (await c.query<{ d: string; nome: string }>('select (now() at time zone fuso_horario)::date::text d, nome from app.escritorios where id = app.tenant_atual()')).rows[0]!;
      const um = async <T>(sql: string, p: unknown[] = []) => (await c.query<T & pg.QueryResultRow>(sql, p)).rows[0]!;
      const processos = await um<{ ativos: number; novos: number; encerrados: number }>(
        `select count(*) filter (where status = 'ativo')::int ativos, count(*) filter (where criado_em >= date_trunc('month', $1::date))::int novos,
                count(*) filter (where status = 'arquivado' and atualizado_em >= date_trunc('month', $1::date))::int encerrados
           from app.processos where vinculo = 'carteira'`, [hoje.d]);
      const porArea = (await c.query(`select coalesce(area::text, 'sem_area') area, count(*)::int n from app.processos where status = 'ativo' and vinculo = 'carteira' group by 1 order by 2 desc`)).rows;
      const prazos = await um<{ semana: number; vencidos: number; cumpridos_mes: number; no_prazo_mes: number }>(
        `select count(*) filter (where status = 'aberto' and data_vencimento between $1::date and $1::date + 7)::int semana,
                count(*) filter (where status = 'aberto' and data_vencimento < $1::date)::int vencidos,
                count(*) filter (where baixado_em >= date_trunc('month', $1::date))::int cumpridos_mes,
                count(*) filter (where baixado_em >= date_trunc('month', $1::date) and app.dia_local(baixado_em) <= data_vencimento)::int no_prazo_mes
           from app.prazos`, [hoje.d]);
      const pode = (await c.query<{ ok: boolean }>(`select app.pode('financeiro') ok`)).rows[0]!.ok;
      const financeiro = pode ? await um<{ recebido_mes: string; a_receber: string; vencido: string; despesas_mes: string }>(
        `select coalesce(sum(valor_pago) filter (where natureza = 'receita' and pago_em >= date_trunc('month', $1::date) and categoria not in ('reembolso', 'repasse')), 0) recebido_mes,
                coalesce(sum(valor) filter (where natureza = 'receita' and pago_em is null), 0) a_receber,
                coalesce(sum(valor) filter (where natureza = 'receita' and pago_em is null and vencimento < $1::date), 0) vencido,
                coalesce(sum(valor_pago) filter (where natureza = 'despesa' and pago_em >= date_trunc('month', $1::date)), 0) despesas_mes
           from app.lancamentos where cancelado_em is null`, [hoje.d]) : null;
      const meta = pode ? (await c.query<{ valor: string; realizado: string }>(
        `select m.valor, (select coalesce(sum(valor_pago), 0) from app.lancamentos l where l.natureza = 'receita' and l.cancelado_em is null and l.pago_em is not null
                 and extract(year from l.pago_em) = m.ano and l.categoria not in ('reembolso', 'repasse')) realizado
           from app.metas_financeiras m where m.ano = extract(year from $1::date) and m.alvo = 'escritorio'`, [hoje.d])).rows[0] ?? null : null;
      const nps = await um<{ total: number; promotores: number; detratores: number }>(
        `select count(*)::int total, count(*) filter (where nota >= 9)::int promotores, count(*) filter (where nota <= 6)::int detratores
           from app.pesquisas_nps where respondida_em > now() - interval '180 days'`);
      const leads = await um<{ abertos: number; fechados_mes: number }>(
        `select count(*) filter (where etapa in ('lead', 'proposta'))::int abertos, count(*) filter (where etapa = 'fechado' and fechado_em >= date_trunc('month', $1::date))::int fechados_mes
           from app.oportunidades`, [hoje.d]);
      const horas = await um<{ minutos: number }>(`select coalesce(sum(minutos), 0)::int minutos from app.apontamentos where data >= date_trunc('month', $1::date) and minutos is not null`, [hoje.d]);
      return {
        escritorio: hoje.nome, hoje: hoje.d, processos, porArea, prazos, financeiro, meta, horas: Math.round(horas.minutos / 60),
        nps: { ...nps, nps: nps.total ? Math.round(((nps.promotores - nps.detratores) / nps.total) * 100) : null }, leads,
      };
    });
  }
}
