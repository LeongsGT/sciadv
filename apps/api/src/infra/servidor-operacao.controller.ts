// Infraestrutura, TI e operação corporativa (backlog 477 a 488):
// - 480: segunda cópia externa em outro provedor com rodízio
// - 481: troca de servidor guiada (6 passos + conferência)
// - 482: suporte remoto autorizado pelo sócio por tempo limitado
// - 483: contingência / alta disponibilidade em modo leitura primeiro
// - 484: janela de atualização escolhida pelo escritório
// - 485: guia de antivírus, firewall, terminal remoto e Mac/Linux
// - 487: página de situação interna das últimas 24h (funcionando, lento, falhou)
// - 488: diagnóstico em um clique sem dados pessoais

import { freemem, hostname, platform, release, totalmem, uptime } from 'node:os';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar } from '../cifra.js';
import { inteiro, texto, umDe } from '../validacao.js';
import { disco, hospedado } from './infra.service.js';
import { ROTINAS } from './rotinas.service.js';
import {
  classificarSituacao24h, dentroDaJanelaAtualizacao, gerarCodigoSuporte, GUIA_TI, JANELA_PADRAO,
  type JanelaAtualizacao, PASSOS_TROCA_SERVIDOR,
} from './servidor-operacao.js';

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

@Controller('servidor')
@UseGuards(ContextoGuard)
export class ServidorOperacaoController {
  constructor(private readonly banco: BancoService) {}

  private async papel(ctx: ContextoRequisicao) {
    if (hospedado()) throw new ForbiddenException('Na versão hospedada, o servidor é cuidado pelo provedor.');
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
  }

  private async exigirSocio(ctx: ContextoRequisicao) {
    if ((await this.papel(ctx)) !== 'socio_admin') {
      throw new ForbiddenException('Somente o sócio administrador altera esta configuração do servidor.');
    }
  }

  private async lerConfigInstalacao<T>(chave: string, padrao: T): Promise<T> {
    const r = await this.banco.comoSistema(async (c) =>
      (await c.query<{ valor: T }>('select valor from app.config_instalacao where chave = $1', [chave])).rows[0]);
    return r ? r.valor : padrao;
  }

  private async salvarConfigInstalacao(chave: string, valor: unknown) {
    await this.banco.comoSistema((c) => c.query(
      `insert into app.config_instalacao (chave, valor, atualizado_em) values ($1, $2::jsonb, now())
       on conflict (chave) do update set valor = $2::jsonb, atualizado_em = now()`,
      [chave, JSON.stringify(valor)],
    ));
  }

  // --- 480: Segunda cópia externa em outro provedor com rodízio --------------------------------

  @Get('copia-secundaria')
  async lerCopiaSecundaria(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const cfg = await this.lerConfigInstalacao<{
      ativa: boolean;
      provedor: string;
      destino: string;
      retencaoDias: number;
      rodizioComPrimaria: boolean;
      temCredencial?: boolean;
      ultimaExecucaoEm?: string | null;
      ultimoOk?: boolean | null;
      ultimoErro?: string | null;
    }>('copia_externa_secundaria', {
      ativa: false,
      provedor: 's3',
      destino: '',
      retencaoDias: 30,
      rodizioComPrimaria: true,
      temCredencial: false,
      ultimaExecucaoEm: null,
      ultimoOk: null,
      ultimoErro: null,
    });
    return { ...cfg, credencialCifrada: undefined };
  }

  @Put('copia-secundaria')
  async salvarCopiaSecundaria(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const ativa = b.ativa === true || b.ativa === 'true' || b.ativa === 'sim';
    const provedor = umDe(b.provedor ?? 's3', 'o provedor', ['s3', 'backblaze', 'cloudflare_r2', 'pasta_rede'] as const)!;
    const destino = texto(b.destino, 'o destino da segunda cópia', { max: 300, obrigatorio: ativa }) ?? '';
    const retencaoDias = b.retencaoDias ? inteiro(b.retencaoDias, 'a retenção (dias)', { min: 7, max: 365 }) : 30;
    const rodizioComPrimaria = b.rodizioComPrimaria !== false && b.rodizioComPrimaria !== 'false';
    const credencialNova = texto(b.credencial, 'a credencial', { max: 500, obrigatorio: false });

    const anterior = await this.lerConfigInstalacao<Record<string, unknown>>('copia_externa_secundaria', {});
    const credencialCifrada = credencialNova ? cifrar(credencialNova) : (anterior.credencialCifrada as string | undefined);

    const novo = {
      ativa,
      provedor,
      destino,
      retencaoDias,
      rodizioComPrimaria,
      temCredencial: Boolean(credencialCifrada),
      credencialCifrada,
      ultimaExecucaoEm: (anterior.ultimaExecucaoEm as string | null) ?? null,
      ultimoOk: (anterior.ultimoOk as boolean | null) ?? null,
      ultimoErro: (anterior.ultimoErro as string | null) ?? null,
    };
    await this.salvarConfigInstalacao('copia_externa_secundaria', novo);
    return { ...novo, credencialCifrada: undefined };
  }

  // --- 481: Troca de servidor guiada -----------------------------------------------------------

  @Get('troca')
  async listarTroca(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.banco.comEscritorio(ctx, async (c) => {
      const marcas = (await c.query<{ passo: number; concluido: boolean; observacao: string | null; atualizado_em: string; atualizado_por: string }>(
        `select t.passo, t.concluido, t.observacao, t.atualizado_em, u.nome atualizado_por
           from app.troca_servidor_passos t
           join app.usuarios u on u.id = t.atualizado_por
          order by t.passo`,
      )).rows;
      const mapa = new Map(marcas.map((m) => [m.passo, m]));
      const contagens = (await c.query<{ processos: number; documentos: number; clientes: number }>(
        `select (select count(*)::int from app.processos where excluido_em is null) processos,
                (select count(*)::int from app.documentos where excluido_em is null) documentos,
                (select count(*)::int from app.pessoas where eh_cliente and excluido_em is null) clientes`,
      )).rows[0]!;
      const passos = PASSOS_TROCA_SERVIDOR.map((p) => ({
        ...p,
        concluido: mapa.get(p.passo)?.concluido ?? false,
        observacao: mapa.get(p.passo)?.observacao ?? null,
        atualizado_por: mapa.get(p.passo)?.atualizado_por ?? null,
        atualizado_em: mapa.get(p.passo)?.atualizado_em ?? null,
      }));
      return {
        concluidos: passos.filter((p) => p.concluido).length,
        total: passos.length,
        contagens,
        passos,
      };
    });
  }

  @Post('troca/:passo')
  @HttpCode(200)
  async marcarPassoTroca(
    @Contexto() ctx: ContextoRequisicao,
    @Param('passo') passoBruto: string,
    @Body() b: Record<string, unknown>,
  ) {
    exigirGestor(await this.papel(ctx));
    const passo = Number(passoBruto);
    if (!Number.isInteger(passo) || passo < 1 || passo > 6) {
      throw new BadRequestException('Informe um passo entre 1 e 6.');
    }
    const concluido = b.concluido !== false && b.concluido !== 'false';
    const observacao = texto(b.observacao, 'a observação', { max: 500, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.troca_servidor_passos (passo, concluido, observacao, atualizado_por, atualizado_em)
         values ($1, $2, $3, app.usuario_atual(), now())
         on conflict (escritorio_id, passo) do update
           set concluido = excluded.concluido, observacao = excluded.observacao,
               atualizado_por = app.usuario_atual(), atualizado_em = now()`,
        [passo, concluido, observacao],
      );
      return { passo, concluido };
    });
  }

  // --- 482: Suporte remoto autorizado pelo sócio por tempo limitado ----------------------------

  @Get('suporte')
  async listarAutorizacoesSuporte(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select s.id, s.motivo, s.duracao_min, s.expira_em, s.revogado_em, s.criado_em,
                u.nome autorizado_por, ur.nome revogado_por,
                s.revogado_em is null and s.expira_em > now() ativa
           from app.suporte_autorizacoes s
           join app.usuarios u on u.id = s.autorizado_por
           left join app.usuarios ur on ur.id = s.revogado_por
          order by s.criado_em desc
          limit 30`,
      )).rows);
  }

  @Post('suporte/autorizar')
  async autorizarSuporte(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const motivo = texto(b.motivo, 'o motivo do suporte remoto', { max: 500 })!;
    if (motivo.length < 5) throw new BadRequestException('Explique o motivo do suporte remoto (mínimo 5 caracteres).');
    const duracaoMin = b.duracaoMin ? inteiro(b.duracaoMin, 'a duração (minutos)', { min: 15, max: 240 }) : 60;
    const { codigo, hash } = gerarCodigoSuporte();

    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ id: string; expira_em: string }>(
        `insert into app.suporte_autorizacoes (codigo_hash, motivo, duracao_min, expira_em)
         values ($1, $2, $3::smallint, now() + make_interval(mins => $3::int))
         returning id, expira_em`,
        [hash, motivo, duracaoMin],
      )).rows[0]!;
      await c.query('select audit.evento($1, $2, $3, $4::jsonb)', [
        ctx.escritorioId, ctx.usuarioId, 'suporte_autorizado',
        JSON.stringify({ autorizacaoId: r.id, duracaoMin, motivo }),
      ]);
      // Código exibido uma única vez; no banco fica apenas o SHA-256.
      return { id: r.id, codigo, expiraEm: r.expira_em, duracaoMin };
    });
  }

  @Post('suporte/:id/revogar')
  @HttpCode(200)
  async revogarSuporte(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.exigirSocio(ctx);
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.suporte_autorizacoes
            set revogado_em = coalesce(revogado_em, now()), revogado_por = app.usuario_atual()
          where id = $1
          returning id`,
        [id],
      );
      if (!r.rows[0]) throw new NotFoundException('Autorização de suporte não encontrada.');
      await c.query('select audit.evento($1, $2, $3, $4::jsonb)', [
        ctx.escritorioId, ctx.usuarioId, 'suporte_revogado', JSON.stringify({ autorizacaoId: id }),
      ]);
      return { id, revogada: true };
    });
  }

  // --- 483: Contingência / alta disponibilidade (modo leitura primeiro) ------------------------
  //
  // ATENÇÃO: isto só guarda a configuração. Nada no SciAdv consulta o servidor secundário, verifica
  // se ele está de pé ou passa o atendimento para ele — não existe troca automática. A troca de
  // servidor que funciona hoje é a guiada, em /servidor/troca, feita por uma pessoa.
  //
  // Por isso a leitura devolve `emVigor: false` junto com a configuração: quem for montar a tela
  // precisa dizer isso ao escritório, e não desenhar um "contingência ativa" que não existe. Um
  // escritório que acredita ter troca automática e não tem descobre no pior momento possível.

  /** Quanto falta para a contingência valer de verdade; a tela deve mostrar isso ao sócio. */
  private static readonly CONTINGENCIA_PENDENTE =
    'A configuração fica guardada, mas ainda não entra em vigor: o SciAdv não verifica o servidor '
    + 'secundário nem passa o atendimento para ele sozinho. Em caso de problema no servidor '
    + 'principal, use a troca de servidor guiada.';

  @Get('contingencia')
  async lerContingencia(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const cfg = await this.lerConfigInstalacao('alta_disponibilidade', {
      ativa: false,
      enderecoSecundario: '',
      modoLeituraPrimeiro: true,
      intervaloVerificacaoSeg: 60,
    });
    return { ...cfg, emVigor: false, pendencia: ServidorOperacaoController.CONTINGENCIA_PENDENTE };
  }

  @Put('contingencia')
  async salvarContingencia(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const ativa = b.ativa === true || b.ativa === 'true' || b.ativa === 'sim';
    const enderecoSecundario = texto(b.enderecoSecundario, 'o endereço do servidor secundário', { max: 200, obrigatorio: ativa }) ?? '';
    const modoLeituraPrimeiro = b.modoLeituraPrimeiro !== false && b.modoLeituraPrimeiro !== 'false';
    const intervaloVerificacaoSeg = b.intervaloVerificacaoSeg
      ? inteiro(b.intervaloVerificacaoSeg, 'o intervalo (segundos)', { min: 15, max: 600 })
      : 60;
    const cfg = { ativa, enderecoSecundario, modoLeituraPrimeiro, intervaloVerificacaoSeg };
    await this.salvarConfigInstalacao('alta_disponibilidade', cfg);
    return { ...cfg, emVigor: false, pendencia: ServidorOperacaoController.CONTINGENCIA_PENDENTE };
  }

  // --- 484: Janela de atualização escolhida pelo escritório ------------------------------------

  @Get('janela-atualizacao')
  async lerJanela(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const janela = await this.lerConfigInstalacao<JanelaAtualizacao>('janela_atualizacao', JANELA_PADRAO);
    return {
      ...janela,
      agoraDentroDaJanela: dentroDaJanelaAtualizacao(janela, new Date()),
    };
  }

  @Put('janela-atualizacao')
  async salvarJanela(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const ativa = b.ativa !== false && b.ativa !== 'false';
    const horaInicio = texto(b.horaInicio, 'a hora de início', { max: 5 })!;
    const horaFim = texto(b.horaFim, 'a hora de fim', { max: 5 })!;
    if (!HORA_RE.test(horaInicio) || !HORA_RE.test(horaFim)) {
      throw new BadRequestException('Informe hora de início e fim no formato HH:MM.');
    }
    const diasBrutos = Array.isArray(b.diasSemana) ? b.diasSemana.map(Number) : [6, 7];
    const diasSemana = [...new Set(diasBrutos.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort();
    if (diasSemana.length === 0) {
      throw new BadRequestException('Escolha ao menos um dia da semana para a janela de atualização.');
    }
    const avisarEquipeAntesMin = b.avisarEquipeAntesMin
      ? inteiro(b.avisarEquipeAntesMin, 'o aviso prévio (minutos)', { min: 5, max: 240 })
      : 30;
    const janela: JanelaAtualizacao = { ativa, diasSemana, horaInicio, horaFim, avisarEquipeAntesMin };
    await this.salvarConfigInstalacao('janela_atualizacao', janela);
    return { ...janela, agoraDentroDaJanela: dentroDaJanelaAtualizacao(janela, new Date()) };
  }

  // --- 485: Guia de antivírus, firewall, terminal remoto e Mac/Linux ---------------------------

  @Get('guia-ti')
  async guiaTi(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return GUIA_TI;
  }

  // --- 487: Situação interna das últimas 24h (funcionando, lento, falhou) ----------------------

  @Get('situacao-24h')
  async situacao24h(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const linhas = await this.banco.comoSistema(async (c) => (await c.query<{
      nome: string; ok: boolean; duracao_ms: number; erro: string | null; falhas24h: number;
    }>(
      `select r.nome, coalesce(r.ok, true) ok, coalesce(r.duracao_ms, 0) duracao_ms, r.erro,
              coalesce((select count(*)::int from app.rotinas_execucoes e
                         where e.nome = r.nome and not e.ok and e.iniciada_em >= now() - interval '24 hours'), 0) falhas24h
         from app.rotinas r
        order by r.nome`,
    )).rows);

    const itens = classificarSituacao24h(
      linhas.map((r) => ({ ...r, rotulo: ROTINAS[r.nome] ?? r.nome })),
    );
    return {
      geradoEm: new Date().toISOString(),
      resumo: {
        funcionando: itens.filter((i) => i.estado === 'funcionando').length,
        lento: itens.filter((i) => i.estado === 'lento').length,
        falhou: itens.filter((i) => i.estado === 'falhou').length,
      },
      itens,
    };
  }

  // --- 488: Diagnóstico em um clique (sem dados de clientes, processos ou senhas) --------------

  @Get('diagnostico-pacote')
  async diagnosticoPacote(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const sit = await this.situacao24h(ctx);
    const estat = await this.banco.comoSistema(async (c) => (await c.query<{
      versao_banco: string;
      tamanho_banco: string;
      escritorios: number;
      usuarios_ativos: number;
    }>(
      `select version() versao_banco,
              pg_database_size(current_database())::text tamanho_banco,
              (select count(*)::int from app.escritorios) escritorios,
              (select count(*)::int from app.usuarios where ativo) usuarios_ativos`,
    )).rows[0]!);

    return {
      avisoPrivacidade: 'Este arquivo contém apenas métricas técnicas e erros de rotina. Nenhum nome de cliente, processo, documento ou senha foi incluído.',
      geradoEm: new Date().toISOString(),
      ambiente: {
        sistemaOperacional: `${platform()} ${release()}`,
        node: process.version,
        maquina: hostname(),
        memoriaTotalMb: Math.round(totalmem() / 1024 / 1024),
        memoriaLivreMb: Math.round(freemem() / 1024 / 1024),
        tempoLigadoMin: Math.round(uptime() / 60),
      },
      disco: disco(),
      banco: {
        versao: estat.versao_banco.slice(0, 120),
        tamanhoBytes: Number(estat.tamanho_banco),
        escritorios: estat.escritorios,
        usuariosAtivos: estat.usuarios_ativos,
      },
      situacao24h: sit,
    };
  }
}
