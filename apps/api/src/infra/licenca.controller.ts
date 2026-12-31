// Licença, ativação offline, painel do operador, telemetria, recursos por plano,
// loja de integrações, pedidos de recurso, indicação e comunidade (backlog 489 a 499).

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, umDe } from '../validacao.js';
import {
  avaliarLicenca, CATALOGO_INTEGRACOES, detectarDadosPessoaisNoTexto, EXPLICACAO_TELEMETRIA,
  type PlanoLicenca, RECURSOS_PLANO, verificarChaveOffline,
} from './licenca.js';
import { CHAVE_PUBLICA_DO_SCIADV } from './licenca-publica.js';

// A chave pública que confere a chave de ativação offline (formato SCIA2, Ed25519). Ela só confere:
// emitir exige a chave privada, que fica com quem vende o SciAdv e não vai para a instalação. Sem ela
// configurada, a ativação offline não existe nesta instalação, e a tela diz isso.
const chavePublicaLicenca = () => {
  // A que veio no executável vale primeiro: se a variável mandasse, quem tem o computador do
  // escritório trocaria a chave pública pela sua e emitiria a própria licença. A variável só serve
  // enquanto o executável não traz chave nenhuma, e nos testes.
  const embutida = CHAVE_PUBLICA_DO_SCIADV.trim();
  const variavel = process.env.SCIADV_LICENCA_CHAVE_PUBLICA?.trim() ?? '';
  const chave = process.env.NODE_ENV === 'test' ? variavel || embutida : embutida || variavel;
  if (!chave) {
    throw new BadRequestException(
      'A ativação por chave não está configurada neste servidor, então não há como conferir se a chave é verdadeira. '
      + 'Fale com quem cuida da instalação (a configuração é SCIADV_LICENCA_CHAVE_PUBLICA) ou ative pela internet.',
    );
  }
  return chave;
};

@Controller()
export class LicencaController {
  constructor(private readonly banco: BancoService) {}

  private async exigirSocio(ctx: ContextoRequisicao) {
    const papel = await this.banco.comEscritorio(ctx, async (c) =>
      (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
    if (papel !== 'socio_admin') {
      throw new ForbiddenException('Somente o sócio administrador altera a licença e as preferências comerciais.');
    }
  }

  // --- 489, 490, 493, 494 e 498: Licença, assentos, recursos por plano, telemetria e indicação -

  @Get('licenca')
  @UseGuards(ContextoGuard)
  async lerLicenca(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const ativos = (await c.query<{ n: number }>('select count(*)::int n from app.usuarios where ativo')).rows[0]!.n;
      const row = (await c.query<{
        plano: PlanoLicenca; assentos: number; valida_ate: string | null; situacao: string;
        recursos: Record<string, boolean> | null; telemetria_ativa: boolean;
        codigo_indicacao: string | null; indicado_por: string | null; chave_offline?: string | null;
      }>(
        `select plano, assentos, valida_ate::text valida_ate, situacao, recursos, telemetria_ativa,
                codigo_indicacao, indicado_por, chave_offline
           from app.licencas limit 1`,
      )).rows[0] ?? {
        plano: 'completo' as PlanoLicenca,
        assentos: 10,
        valida_ate: null,
        situacao: 'ativa',
        recursos: {},
        telemetria_ativa: false,
        codigo_indicacao: null,
        indicado_por: null,
      };

      // Sem chave ativada não há limite de assentos (exigirAssentoLivre): a tela não diz o contrário.
      const avaliacao = avaliarLicenca(row.chave_offline ? row : { ...row, assentos: Math.max(row.assentos, ativos + 1) }, ativos, hoje);
      return {
        ...avaliacao,
        // Quem vende emite a chave para este id: sem ele a chave não ativa (licenca.ts).
        escritorioId: ctx.escritorioId,
        telemetria: {
          ativa: row.telemetria_ativa,
          ...EXPLICACAO_TELEMETRIA,
        },
        indicacao: {
          meuCodigo: row.codigo_indicacao,
          indicadoPor: row.indicado_por,
        },
      };
    });
  }

  /** Ativação ou renovação offline com chave assinada SCIA1... (backlog 490). */
  @Post('licenca/ativar-offline')
  @UseGuards(ContextoGuard)
  @HttpCode(200)
  async ativarOffline(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const chave = texto(b.chave, 'a chave de ativação', { max: 1000 })!;
    const dados = verificarChaveOffline(chave, chavePublicaLicenca());
    if (!dados) {
      throw new BadRequestException('Chave de ativação inválida, adulterada ou do formato antigo. Confira o código recebido ou peça uma chave nova.');
    }
    if (dados.escritorioId !== ctx.escritorioId.toLowerCase()) {
      throw new BadRequestException('Esta chave de ativação pertence a outro escritório.');
    }

    await this.banco.comEscritorio(ctx, async (c) => {
      // Chave vencida não ativa: senão uma chave velha guardada servia para voltar a um plano maior.
      const hoje = (await c.query<{ d: string }>(
        'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      if (dados.validaAte < hoje) {
        throw new BadRequestException(`Esta chave de ativação venceu em ${dados.validaAte.split('-').reverse().join('/')}. Peça uma chave nova.`);
      }
      await c.query(
        `insert into app.licencas (escritorio_id, plano, assentos, valida_ate, chave_offline, situacao, atualizado_em)
         values (app.tenant_atual(), $1, $2, $3::date, $4, 'ativa', now())
         on conflict (escritorio_id) do update
           set plano = excluded.plano, assentos = excluded.assentos, valida_ate = excluded.valida_ate,
               chave_offline = excluded.chave_offline, situacao = 'ativa', atualizado_em = now()`,
        [dados.plano, dados.assentos, dados.validaAte, chave],
      );
      await c.query('select audit.evento($1, $2, $3, $4::jsonb)', [
        ctx.escritorioId, ctx.usuarioId, 'licenca_ativada',
        JSON.stringify({ plano: dados.plano, assentos: dados.assentos, validaAte: dados.validaAte }),
      ]);
    });

    return this.lerLicenca(ctx);
  }

  /** Liga/desliga recursos por plano sem trocar de instalador (backlog 494). */
  @Put('licenca/recursos')
  @UseGuards(ContextoGuard)
  async salvarRecursos(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const overrides: Record<string, boolean> = {};
    for (const r of RECURSOS_PLANO) {
      if (typeof b[r] === 'boolean') overrides[r] = b[r] as boolean;
    }
    await this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.licencas (escritorio_id, recursos, atualizado_em)
         values (app.tenant_atual(), $1::jsonb, now())
         on conflict (escritorio_id) do update
           set recursos = coalesce(app.licencas.recursos, '{}'::jsonb) || $1::jsonb, atualizado_em = now()`,
        [JSON.stringify(overrides)],
      );
    });
    return this.lerLicenca(ctx);
  }

  /** Liga ou desliga telemetria opcional com registro em auditoria (backlog 493). */
  @Put('licenca/telemetria')
  @UseGuards(ContextoGuard)
  async salvarTelemetria(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const ativa = b.ativa === true || b.ativa === 'true' || b.ativa === 'sim';
    await this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.licencas (escritorio_id, telemetria_ativa, atualizado_em)
         values (app.tenant_atual(), $1, now())
         on conflict (escritorio_id) do update set telemetria_ativa = $1, atualizado_em = now()`,
        [ativa],
      );
      await c.query('select audit.evento($1, $2, $3, $4::jsonb)', [
        ctx.escritorioId, ctx.usuarioId, 'telemetria_alterada', JSON.stringify({ ativa }),
      ]);
    });
    return { ativa };
  }

  /** Programa de indicação entre escritórios (backlog 498). */
  @Post('licenca/indicacao/gerar')
  @UseGuards(ContextoGuard)
  @HttpCode(200)
  async gerarCodigoIndicacao(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    const novo = `IND-${randomBytes(3).toString('hex').toUpperCase()}`;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ codigo_indicacao: string }>(
        `insert into app.licencas (escritorio_id, codigo_indicacao, atualizado_em)
         values (app.tenant_atual(), $1, now())
         on conflict (escritorio_id) do update
           set codigo_indicacao = coalesce(app.licencas.codigo_indicacao, excluded.codigo_indicacao),
               atualizado_em = now()
         returning codigo_indicacao`,
        [novo],
      )).rows[0]!;
      return { codigo: r.codigo_indicacao };
    });
  }

  @Post('licenca/indicacao/aplicar')
  @UseGuards(ContextoGuard)
  @HttpCode(200)
  async aplicarIndicacao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    const codigo = texto(b.codigo, 'o código de indicação', { max: 30 })!.toUpperCase();
    return this.banco.comEscritorio(ctx, async (c) => {
      const meu = (await c.query<{ codigo_indicacao: string | null }>('select codigo_indicacao from app.licencas limit 1')).rows[0]?.codigo_indicacao;
      if (meu && meu === codigo) {
        throw new BadRequestException('Não é possível usar o código de indicação do próprio escritório.');
      }
      // A indicação é registrada uma vez: trocar o código depois apagaria a de quem indicou primeiro.
      const ja = (await c.query<{ indicado_por: string | null }>('select indicado_por from app.licencas limit 1')).rows[0]?.indicado_por;
      if (ja && ja !== codigo) throw new BadRequestException('Este escritório já registrou uma indicação.');
      await c.query(
        `insert into app.licencas (escritorio_id, indicado_por, atualizado_em)
         values (app.tenant_atual(), $1, now())
         on conflict (escritorio_id) do update set indicado_por = $1, atualizado_em = now()`,
        [codigo],
      );
      return { indicadoPor: codigo };
    });
  }

  // --- 492: Painel do operador (sem nenhum dado de processo ou cliente) ------------------------

  @Get('plataforma/operador')
  async painelOperador(@Headers('x-sciadv-interno') segredo?: string) {
    this.exigirOperador(segredo);

    return this.banco.comoSistema(async (c) => {
      const escritorios = (await c.query<{
        id: string; nome: string; plano: string; assentos: number; situacao: string;
        usuarios_ativos: number; processos_ativos: number; telemetria_ativa: boolean;
      }>(
        `select e.id, e.nome,
                coalesce(l.plano, 'completo') plano,
                coalesce(l.assentos, 10) assentos,
                coalesce(l.situacao, 'ativa') situacao,
                coalesce(l.telemetria_ativa, false) telemetria_ativa,
                (select count(*)::int from app.usuarios u where u.escritorio_id = e.id and u.ativo) usuarios_ativos,
                (select count(*)::int from app.processos p where p.escritorio_id = e.id and p.excluido_em is null and p.status = 'ativo') processos_ativos
           from app.escritorios e
           left join app.licencas l on l.escritorio_id = e.id
          order by e.criado_em desc`,
      )).rows;

      const quebradas = (await c.query<{ nome: string; erro: string | null; falhas_seguidas: number }>(
        'select nome, erro, falhas_seguidas from app.rotinas where not coalesce(ok, true) order by falhas_seguidas desc',
      )).rows;

      return {
        geradoEm: new Date().toISOString(),
        versao: process.env.SCIADV_VERSAO ?? process.env.npm_package_version ?? null,
        totalEscritorios: escritorios.length,
        rotinasQuebradas: quebradas,
        escritorios,
      };
    });
  }

  // --- 495: Loja de integrações (o que existe, o que está ligado, o que precisa conta) ---------

  @Get('integracoes/loja')
  @UseGuards(ContextoGuard)
  async lojaIntegracoes(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const st = (await c.query<Record<string, boolean>>(
        `select exists (select 1 from app.oabs where monitorar) djen,
                exists (select 1 from app.processos where excluido_em is null) datajud,
                exists (select 1 from app.config_email where ativo) email,
                exists (select 1 from app.config_cobranca where asaas_chave_cifrada is not null) asaas,
                exists (select 1 from app.config_assinatura where zapsign_token_cifrado is not null) zapsign,
                exists (select 1 from app.config_whatsapp where ativo) whatsapp,
                exists (select 1 from app.webhooks_chat where ativo) chat_equipe,
                exists (select 1 from app.webhooks where ativo) webhooks`,
      )).rows[0]!;

      return CATALOGO_INTEGRACOES.map((item) => ({
        ...item,
        ligada: Boolean(st[item.id]),
      }));
    });
  }

  // --- 497: Pedidos de recurso -----------------------------------------------------------------

  @Get('comunidade/pedidos')
  @UseGuards(ContextoGuard)
  async listarPedidos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select p.id, p.titulo, p.descricao, p.estado, p.resposta, p.votos, p.criado_em, u.nome autor
           from app.pedidos_recurso p
           join app.usuarios u on u.id = p.usuario_id
          order by p.criado_em desc
          limit 50`,
      )).rows);
  }

  @Post('comunidade/pedidos')
  @UseGuards(ContextoGuard)
  async criarPedido(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título do pedido', { max: 160 })!;
    const descricao = texto(b.descricao, 'a descrição do pedido', { max: 2000 })!;
    if (titulo.length < 4 || descricao.length < 10) {
      throw new BadRequestException('Descreva o pedido de recurso com clareza (título >= 4 e descrição >= 10 caracteres).');
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ id: string }>(
        `insert into app.pedidos_recurso (titulo, descricao) values ($1, $2) returning id`,
        [titulo, descricao],
      )).rows[0]!;
      return r;
    });
  }

  // --- 499: Modelos e teses da comunidade (sem dado de cliente) --------------------------------

  @Get('comunidade/acervo')
  @UseGuards(ContextoGuard)
  async listarAcervo(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select id, tipo, area, titulo, conteudo, autor_exibicao, curado, criado_em
           from app.comunidade_acervo
          order by curado desc, criado_em desc
          limit 50`,
      )).rows);
  }

  @Post('comunidade/acervo')
  @UseGuards(ContextoGuard)
  async publicarAcervo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', ['modelo', 'tese'] as const)!;
    const area = texto(b.area, 'a área', { max: 60, obrigatorio: false }) ?? 'geral';
    const titulo = texto(b.titulo, 'o título', { max: 160 })!;
    const conteudo = texto(b.conteudo, 'o conteúdo', { max: 20000 })!;
    const autorExibicao = texto(b.autorExibicao, 'o nome de exibição', { max: 120, obrigatorio: false }) ?? 'Escritório colaborador';

    if (conteudo.length < 20) {
      throw new BadRequestException('O conteúdo precisa ter pelo menos 20 caracteres.');
    }

    // 499: impede publicação com dados reais de clientes ou processos.
    const vazados = detectarDadosPessoaisNoTexto(`${titulo}\n${conteudo}`);
    if (vazados.length > 0) {
      throw new BadRequestException(
        `Remova dados identificáveis antes de compartilhar na comunidade (encontrado: ${vazados.join(', ')}). Use campos como {{cliente.nome}}.`,
      );
    }

    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const r = (await c.query<{ id: string }>(
        `insert into app.comunidade_acervo (tipo, area, titulo, conteudo, autor_exibicao)
         values ($1, $2, $3, $4, $5)
         returning id`,
        [tipo, area, titulo, conteudo, autorExibicao],
      )).rows[0]!;
      return {
        ...r,
        curado: false,
        aviso: 'Publicado. Já aparece aqui para o seu escritório; para os outros escritórios, aparece'
          + ' depois que a equipe do SciAdv revisar (a revisão existe para nenhum dado de cliente escapar).',
      };
    });
  }

  /**
   * Curadoria do acervo (499), pelo painel do operador.
   *
   * A política de acesso do banco só mostra a um escritório o que é dele ou o que está curado, e
   * nada marcava como curado: sem esta porta, o acervo "compartilhado" nunca compartilhava nada.
   * A revisão fica com quem opera a plataforma, e não com quem publica, justamente para ninguém
   * publicar direto para os outros escritórios.
   */
  @Get('plataforma/comunidade/pendentes')
  async pendentesCuradoria(@Headers('x-sciadv-interno') segredo?: string) {
    this.exigirOperador(segredo);
    return this.banco.comoSistema(async (c) => ({
      itens: (await c.query(
        `select id, tipo, area, titulo, conteudo, autor_exibicao, curado, criado_em
           from app.comunidade_acervo
          order by curado, criado_em
          limit 200`,
      )).rows,
    }));
  }

  @Put('plataforma/comunidade/:id/curadoria')
  async curar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
    @Headers('x-sciadv-interno') segredo?: string,
  ) {
    this.exigirOperador(segredo);
    const curado = b.curado === true || b.curado === 'true' || b.curado === 'sim';
    return this.banco.comoSistema(async (c) => {
      const r = (await c.query<{ id: string; curado: boolean }>(
        'update app.comunidade_acervo set curado = $2 where id = $1 returning id, curado',
        [id, curado],
      )).rows[0];
      if (!r) throw new NotFoundException('Item do acervo não encontrado.');
      return r;
    });
  }

  /** O painel do operador não é do escritório: quem não tem o segredo não descobre que ele existe. */
  private exigirOperador(segredo?: string) {
    const esperado = process.env.SCIADV_SEGREDO_INTERNO;
    // Compara os resumos em tempo constante: com !== o tempo da resposta revela quantos caracteres
    // do começo acertaram, e dá para descobrir o segredo aos poucos.
    const resumo = (v: string) => createHash('sha256').update(v).digest();
    if (!esperado || !segredo || !timingSafeEqual(resumo(segredo), resumo(esperado))) throw new NotFoundException();
  }
}
