import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { hashCodigo, novoCodigoConvite } from '../auth/onboarding.controller.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, esquecerSessao } from '../auth/contexto.js';
import { abrirSessao } from '../auth/sessoes.js';
import { conferirSenha, gerarHashSenha } from '../auth/token.js';
import { politicaDoEscritorio, type PoliticaSenha, validarSenha } from '../seguranca/senha.js';
import { ErroAssentos, exigirAssentoLivre } from '../infra/licenca.js';
import { emSequencia } from '../sequencia.js';
import { data, inteiro, texto, umDe } from '../validacao.js';

const PAPEIS = ['socio_admin', 'coordenador', 'associado', 'estagiario'] as const;

async function exigirSocio(c: pg.PoolClient) {
  const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
  if (papel !== 'socio_admin') throw new ForbiddenException('Somente sócio administrador pode fazer isso.');
}


@Controller()
@UseGuards(ContextoGuard)
export class UsuariosController {
  constructor(private readonly banco: BancoService) {}

  /** Senha nova conferida contra a política do escritório (backlog 22). */
  private async senhaNova(ctx: ContextoRequisicao, v: unknown, alvo?: { usuarioId?: string; papel?: unknown }) {
    // A política do papel da pessoa (backlog 279), quando mais exigente que a do escritório.
    return validarSenha(v, await this.banco.comEscritorio(ctx, async (c) => {
      const papel = typeof alvo?.papel === 'string' ? alvo.papel
        : (await c.query<{ p: string }>('select papel::text p from app.usuarios where id = $1', [alvo?.usuarioId ?? ctx.usuarioId])).rows[0]?.p;
      if (!papel || !['socio_admin', 'coordenador', 'associado', 'estagiario'].includes(papel)) return politicaDoEscritorio(c, ctx.escritorioId);
      return (await c.query<PoliticaSenha>('select * from app.politica_senha_papel($1, $2)', [ctx.escritorioId, papel])).rows[0] ?? politicaDoEscritorio(c, ctx.escritorioId);
    }));
  }

  /** Usuários ativos do escritório (para escolher responsável e revisor). */
  @Get('usuarios')
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select id, nome, papel, id = app.usuario_atual() as eu
           from app.usuarios where ativo order by nome`,
      )).rows,
    );
  }

  /** Equipe completa, inclusive desativados (tela de Configurações). */
  @Get('equipe')
  async equipe(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select u.id, u.nome, u.email, u.papel, u.ativo, u.ultimo_acesso_em, u.id = app.usuario_atual() as eu,
                u.somente_leitura, u.acesso_ate, u.areas, u.so_atribuidos, u.externo, u.acesso_pedido_em,
                cv.tem_senha, case when not cv.tem_senha and cv.usado_em is null then cv.expira_em end convite_expira_em
           from app.usuarios u
           left join auth.convites_do_escritorio() cv on cv.usuario_id = u.id
          order by (u.acesso_pedido_em is not null) desc, u.ativo desc, u.nome`,
      )).rows,
    );
  }

  /** Assentos do plano: a recusa chega à tela como pedido inválido, com o que fazer. */
  private async conferirAssento(c: pg.PoolClient) {
    try {
      await exigirAssentoLivre(c);
    } catch (erro) {
      if (erro instanceof ErroAssentos) throw new BadRequestException(erro.message);
      throw erro;
    }
  }

  /**
   * Cadastro de pessoa da equipe (sócio administrador). Com senha inicial, já entra;
   * sem senha, recebe um código de convite (7 dias) e define a própria senha no primeiro acesso.
   */
  @Post('usuarios')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome', { max: 200 })!;
    const email = texto(b.email, 'o e-mail', { max: 200 })!.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('E-mail inválido.');
    const papel = umDe(b.papel, 'o papel', PAPEIS)!;
    const comSenha = typeof b.senha === 'string' && b.senha !== '';
    const hash = comSenha ? await gerarHashSenha(await this.senhaNova(ctx, b.senha, { papel })) : null;
    const codigo = comSenha ? null : novoCodigoConvite();
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      await this.conferirAssento(c);
      const { rows } = await c.query<{ id: string }>(
        `insert into app.usuarios (nome, email, papel, convidado_por) values ($1, $2, $3, app.usuario_atual()) returning id`,
        [nome, email, papel]);
      const id = rows[0]!.id;
      if (hash) {
        await c.query('select auth.definir_senha($1, $2)', [id, hash]);
        return { id };
      }
      const expira = (await c.query<{ e: Date }>('select auth.registrar_convite($1, $2) e', [id, hashCodigo(codigo!)])).rows[0]!.e;
      return { id, convite: { codigo, expiraEm: expira } };
    });
  }

  /**
   * Pedido de acesso feito na tela de entrada (0.9.7): o sócio aprova escolhendo o papel. Aprovar
   * liga a conta e ocupa assento, como religar alguém; a pessoa entra com a senha que escolheu.
   */
  @Post('usuarios/:id/aprovar')
  @HttpCode(200)
  async aprovarPedido(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const papel = umDe(b.papel, 'o papel', PAPEIS)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      await this.conferirAssento(c);
      const r = await c.query<{ nome: string }>(
        `update app.usuarios set ativo = true, papel = $2, acesso_pedido_em = null, convidado_por = app.usuario_atual()
          where id = $1 and acesso_pedido_em is not null returning nome`, [id, papel]);
      if (!r.rows[0]) throw new NotFoundException('Pedido de acesso não encontrado (talvez outro sócio já respondeu).');
      await c.query(`update app.alertas set lido_em = coalesce(lido_em, now()) where chave_dedup = $1`, [`pedido-acesso:${id}`]);
      esquecerSessao(id);
      return { id, nome: r.rows[0].nome, papel };
    });
  }

  /**
   * Recusa o pedido. Nada se apaga: a conta fica desligada, como a de quem saiu, e o e-mail volta a
   * ficar livre (para um convite ou um pedido novo, se foi engano).
   */
  @Post('usuarios/:id/recusar')
  @HttpCode(200)
  async recusarPedido(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      const r = await c.query(
        `update app.usuarios set acesso_pedido_em = null, email = 'pedido-recusado-' || id || '@sciadv.invalid'
          where id = $1 and acesso_pedido_em is not null and not ativo returning id`, [id]);
      if (!r.rows[0]) throw new NotFoundException('Pedido de acesso não encontrado (talvez outro sócio já respondeu).');
      await c.query(`update app.alertas set lido_em = coalesce(lido_em, now()) where chave_dedup = $1`, [`pedido-acesso:${id}`]);
      return { id };
    });
  }

  /** Novo código de convite (o anterior deixa de valer). Serve também para quem esqueceu a senha. */
  @Post('usuarios/:id/convite')
  async convidar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const codigo = novoCodigoConvite();
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      const expira = (await c.query<{ e: Date }>('select auth.registrar_convite($1, $2) e', [id, hashCodigo(codigo)])).rows[0]!.e;
      return { id, convite: { codigo, expiraEm: expira } };
    });
  }

  /** Muda papel ou ativa/desativa (sócio administrador). Quem sai deixa as tarefas sem responsável. */
  @Patch('usuarios/:id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      if (id === ctx.usuarioId && ('ativo' in b || 'papel' in b || 'somenteLeitura' in b || 'acessoAte' in b)) {
        throw new BadRequestException('Você não pode mudar o próprio papel, o próprio acesso nem se desativar.');
      }
      const atual = await c.query<{ ativo: boolean }>('select ativo from app.usuarios where id = $1', [id]);
      if (!atual.rows[0]) throw new NotFoundException('Pessoa não encontrada.');
      if ('papel' in b) await c.query('update app.usuarios set papel = $2 where id = $1', [id, umDe(b.papel, 'o papel', PAPEIS)]);
      // Somente leitura (auditoria externa, estagiário temporário) e acesso até uma data (backlog 140).
      if ('somenteLeitura' in b) {
        await c.query('update app.usuarios set somente_leitura = $2 where id = $1', [id, b.somenteLeitura === true || b.somenteLeitura === 'true' || b.somenteLeitura === 'on']);
        esquecerSessao(id);
      }
      if ('acessoAte' in b) {
        const ate = data(b.acessoAte, 'a data de fim do acesso', { obrigatorio: false });
        if (ate && ate < new Date().toISOString().slice(0, 10)) throw new BadRequestException('A data de fim do acesso já passou.');
        await c.query('update app.usuarios set acesso_ate = $2 where id = $1', [id, ate ?? null]);
        esquecerSessao(id);
      }
      // Carteira (backlog 193 e 194): áreas que a pessoa vê, só os processos atribuídos, correspondente externo.
      if ('areas' in b || 'soAtribuidos' in b || 'externo' in b) {
        const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'];
        const lista = (Array.isArray(b.areas) ? b.areas : typeof b.areas === 'string' ? b.areas.split(',') : []).map((x) => String(x).trim()).filter(Boolean);
        if (lista.some((a) => !AREAS.includes(a))) throw new BadRequestException('Área inválida.');
        const sim = (v: unknown) => v === true || v === 'true' || v === 'on';
        const externo = sim(b.externo);
        const papel = (await c.query<{ papel: string }>('select papel from app.usuarios where id = $1', [id])).rows[0]!.papel;
        if (externo && ['socio_admin', 'coordenador'].includes(papel)) throw new BadRequestException('Correspondente externo não pode ser sócio nem coordenador. Mude o papel antes.');
        if (id === ctx.usuarioId && (lista.length || sim(b.soAtribuidos) || externo)) throw new BadRequestException('Você não pode limitar a própria carteira.');
        await c.query('update app.usuarios set areas = $2, so_atribuidos = $3, externo = $4 where id = $1', [id, lista.length ? lista : null, sim(b.soAtribuidos), externo]);
        esquecerSessao(id);
      }
      if ('ativo' in b) {
        const ativo = b.ativo === true || b.ativo === 'true';
        // Religar quem estava desligado ocupa assento igual a um cadastro novo.
        if (ativo) await this.conferirAssento(c);
        await c.query('update app.usuarios set ativo = $2 where id = $1', [id, ativo]);
        esquecerSessao(id);
        if (!ativo) {
          await c.query(
            `update app.tarefas set responsavel_id = null
              where responsavel_id = $1 and status not in ('concluida', 'cancelada')`, [id]);
        }
      }
      return { id };
    });
  }

  /** Sócio define nova senha para alguém da equipe (ex.: esqueceu a senha). */
  @Post('usuarios/:id/senha')
  @HttpCode(200)
  async redefinirSenha(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const hash = await gerarHashSenha(await this.senhaNova(ctx, b.senha, { usuarioId: id }));
    const r = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      await c.query('select auth.definir_senha($1, $2)', [id, hash]);
      await c.query('select auth.encerrar_sessoes($1, $2)', [id, new Date()]);
      return { id };
    });
    esquecerSessao(id);
    return r;
  }

  /** Troca da própria senha, conferindo a atual. */
  @Post('auth/senha')
  @HttpCode(200)
  async trocarMinhaSenha(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>, @Req() req: Request) {
    const nova = await this.senhaNova(ctx, b.nova);
    await this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ h: string | null }>('select auth.hash_minha_senha() h')).rows[0]?.h ?? null;
      if (!(await conferirSenha(typeof b.atual === 'string' ? b.atual : '', atual))) {
        throw new BadRequestException('A senha atual não confere.');
      }
      if (typeof b.atual === 'string' && b.atual === nova) throw new BadRequestException('A senha nova precisa ser diferente da atual.');
      await c.query('select auth.definir_senha(app.usuario_atual(), $1)', [await gerarHashSenha(nova)]);
      await c.query('select auth.encerrar_sessoes(app.usuario_atual(), $1)', [new Date()]);
    });
    // A troca encerra as outras sessões; este dispositivo continua com um token novo.
    esquecerSessao(ctx.usuarioId);
    return { ok: true, token: await abrirSessao(this.banco, req, ctx.usuarioId, ctx.escritorioId, 'renovada') };
  }

  /** Configurações do escritório. */
  @Get('escritorio')
  async escritorio(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(`select id, nome, cnpj, plano, fuso_horario, marcos_padrao, cidade, uf::text uf, endereco,
                             (extract(epoch from escalonar_critico_apos) / 60)::int escalonar_minutos
                        from app.escritorios where id = app.tenant_atual()`)).rows[0]);
  }

  /** Marcos internos padrão (dias úteis antes do fatal) e nome do escritório (sócio administrador). */
  @Patch('escritorio')
  async editarEscritorio(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do escritório', { obrigatorio: false, max: 200 });
    const cidade = texto(b.cidade, 'a cidade', { obrigatorio: false, max: 80 });
    const uf = typeof b.uf === 'string' && /^[A-Za-z]{2}$/.test(b.uf) ? b.uf.toUpperCase() : null;
    const endereco = texto(b.endereco, 'o endereço', { obrigatorio: false, max: 300 });
    if (endereco && endereco.length < 3) {
      throw new BadRequestException('Informe um endereço com pelo menos 3 caracteres.');
    }
    const minuta = inteiro(b.minuta, 'Os dias da minuta', { min: 0, max: 30 });
    const revisao = inteiro(b.revisao, 'Os dias da revisão', { min: 0, max: 30 });
    const protocolo = inteiro(b.protocolo, 'Os dias do protocolo', { min: 0, max: 30 });
    if (!(minuta >= revisao && revisao >= protocolo)) {
      throw new BadRequestException('A ordem precisa ser: minuta antes da revisão, revisão antes do protocolo.');
    }
    const hora = typeof b.horaProtocolo === 'string' && /^\d{2}:\d{2}$/.test(b.horaProtocolo) ? b.horaProtocolo : '16:00';
    const marcos = [
      { tipo: 'minuta', dias_antes: minuta },
      { tipo: 'revisao', dias_antes: revisao },
      { tipo: 'protocolo', dias_antes: protocolo, hora_limite: hora },
    ];
    const escalonarMin = b.escalonarMinutos !== undefined && b.escalonarMinutos !== ''
      ? inteiro(b.escalonarMinutos, 'O tempo para escalar', { min: 1, max: 4320 }) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      await emSequencia([
        () => c.query('update app.escritorios set marcos_padrao = $1 where id = app.tenant_atual()', [JSON.stringify(marcos)]),
        () => (escalonarMin ? c.query(`update app.escritorios set escalonar_critico_apos = make_interval(mins => $1) where id = app.tenant_atual()`, [escalonarMin]) : Promise.resolve(null)),
        () => (nome ? c.query('update app.escritorios set nome = $1 where id = app.tenant_atual()', [nome]) : Promise.resolve(null)),
        () => ('cidade' in b ? c.query('update app.escritorios set cidade = $1, uf = $2::app.uf where id = app.tenant_atual()', [cidade, uf]) : Promise.resolve(null)),
        () => ('endereco' in b ? c.query('update app.escritorios set endereco = $1 where id = app.tenant_atual()', [endereco]) : Promise.resolve(null)),
      ]);
      return { ok: true };
    });
  }

  /** Tipos de prazo disponíveis (globais e do escritório). */
  @Get('tipos-prazo')
  async tiposPrazo(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select id, codigo, nome, quantidade, unidade, area, base_legal, esteira_modelo_codigo
           from app.tipos_prazo where ativo order by nome`,
      )).rows,
    );
  }

  /** Tribunais (para cadastro de processo). */
  @Get('tribunais')
  async tribunais(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query('select id, sigla, nome, segmento_j, codigo_tr from ref.tribunais order by sigla')).rows,
    );
  }
}
