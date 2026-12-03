import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { cifrar, decifrar } from '../cifra.js';
import { PERMISSOES } from '../auth/auth.controller.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, esquecerSessao, esquecerTodas } from '../auth/contexto.js';
import { abrirSessao } from '../auth/sessoes.js';
import { exigirPermissao } from './senha.js';
import { conferirCodigo, novoSegredo, urlOtpauth } from './totp.js';

const PAPEIS_CONFIGURAVEIS = ['coordenador', 'associado', 'estagiario'] as const;

async function exigirSocio(c: pg.PoolClient) {
  const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
  if (papel !== 'socio_admin') throw new ForbiddenException('Somente sócio administrador pode fazer isso.');
}

/** Converte erros de permissão do banco (42501) em 403 com a mensagem dele. */
async function doBanco<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (erro) {
    const e = erro as { code?: string; message?: string };
    if (e.code === '42501') throw new ForbiddenException(e.message);
    if (e.code === '22023') throw new BadRequestException(e.message);
    throw erro;
  }
}

/**
 * Segurança e acesso (backlog 16, 17, 18, 20, 22): dois fatores, sessões, política de senha,
 * perfis de permissão e a trilha de auditoria.
 */
@Controller()
@UseGuards(ContextoGuard)
export class SegurancaController {
  constructor(private readonly banco: BancoService) {}

  // --- Dois fatores (TOTP) -----------------------------------------------------

  /** Gera a chave e o endereço para o QR code. Só vale depois de confirmada com o primeiro código. */
  @Post('seguranca/2fa/preparar')
  @HttpCode(200)
  async preparar2fa(@Contexto() ctx: ContextoRequisicao) {
    const segredo = novoSegredo();
    return this.banco.comEscritorio(ctx, async (c) => {
      const eu = (await c.query<{ email: string; escritorio: string }>(
        `select u.email, e.nome escritorio from app.usuarios u join app.escritorios e on e.id = u.escritorio_id where u.id = app.usuario_atual()`)).rows[0]!;
      await c.query('select auth.totp_preparar($1)', [cifrar(segredo, 'totp')]);
      return { segredo, url: urlOtpauth(segredo, eu.email, eu.escritorio) };
    });
  }

  @Post('seguranca/2fa/confirmar')
  @HttpCode(200)
  async confirmar2fa(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const t = (await c.query<{ pendente: string | null }>('select pendente from auth.meu_totp()')).rows[0];
      if (!t?.pendente) throw new BadRequestException('Gere o código QR antes de confirmar.');
      const passo = conferirCodigo(decifrar(t.pendente, 'totp'), b.codigo);
      if (passo === null) throw new BadRequestException('Código incorreto. Confira se o relógio do celular está certo e digite o código atual.');
      await doBanco(() => c.query('select auth.totp_confirmar($1)', [passo]));
      return { ok: true };
    });
  }

  /** Desliga os próprios dois fatores (pede o código atual, para ninguém fazer isso numa sessão esquecida aberta). */
  @Post('seguranca/2fa/desligar')
  @HttpCode(200)
  async desligar2fa(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const t = (await c.query<{ segredo: string | null }>('select segredo from auth.meu_totp()')).rows[0];
      if (!t?.segredo) throw new BadRequestException('Os dois fatores não estão ligados.');
      if (conferirCodigo(decifrar(t.segredo, 'totp'), b.codigo) === null) throw new BadRequestException('Código incorreto.');
      await doBanco(() => c.query('select auth.totp_desligar(app.usuario_atual())'));
      return { ok: true };
    });
  }

  /** Sócio desliga os dois fatores de alguém (perdeu o celular). */
  @Post('usuarios/:id/2fa/desligar')
  @HttpCode(200)
  async desligar2faDeOutro(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      await doBanco(() => c.query('select auth.totp_desligar($1)', [id]));
      return { id };
    });
  }

  // --- Sessões -------------------------------------------------------------------

  /** Encerra a sessão em todos os outros dispositivos; este continua com um token novo. */
  @Post('seguranca/sessoes/encerrar')
  @HttpCode(200)
  async encerrarMinhas(@Contexto() ctx: ContextoRequisicao, @Req() req: Request) {
    const desde = new Date();
    await this.banco.comEscritorio(ctx, (c) => doBanco(() => c.query('select auth.encerrar_sessoes(app.usuario_atual(), $1)', [desde])));
    esquecerSessao(ctx.usuarioId);
    return { ok: true, token: await abrirSessao(this.banco, req, ctx.usuarioId, ctx.escritorioId, 'renovada') };
  }

  @Post('usuarios/:id/sessoes/encerrar')
  @HttpCode(200)
  async encerrarDeOutro(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    if (id === ctx.usuarioId) throw new BadRequestException('Para encerrar as suas sessões, use "Sair dos outros dispositivos".');
    await this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      await doBanco(() => c.query('select auth.encerrar_sessoes($1, $2)', [id, new Date()]));
    });
    esquecerSessao(id);
    return { id };
  }

  /** 2FA e data da senha de cada pessoa (Configurações → Equipe). */
  @Get('seguranca/equipe')
  async equipe(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      return (await c.query('select usuario_id, totp_ativo, senha_definida_em from auth.seguranca_da_equipe()')).rows;
    });
  }

  // --- Política do escritório ------------------------------------------------------

  @Get('seguranca/politica')
  async politica(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select senha_minima, senha_variada, senha_validade_dias, exigir_2fa, inatividade_minutos, acesso_externo
         from app.escritorios where id = app.tenant_atual()`)).rows[0]);
  }

  @Put('seguranca/politica')
  async salvarPolitica(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const sim = (v: unknown) => v === true || v === 'true' || v === 'on';
    const numero = (v: unknown, nome: string, min: number, max: number, opcional: boolean) => {
      if (opcional && (v === undefined || v === null || v === '' || v === 0 || v === '0')) return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestException(`${nome}: use um número de ${min} a ${max}${opcional ? ' (ou deixe em branco)' : ''}.`);
      return n;
    };
    const dados = [
      numero(b.senhaMinima ?? 8, 'Tamanho mínimo da senha', 8, 64, false), sim(b.senhaVariada),
      numero(b.senhaValidadeDias, 'Validade da senha (dias)', 30, 365, true), sim(b.exigir2fa),
      numero(b.inatividadeMinutos, 'Bloqueio por inatividade (minutos)', 5, 480, true),
      b.acessoExterno === undefined ? null : ['bloqueado', 'com_2fa', 'liberado'].includes(String(b.acessoExterno)) ? String(b.acessoExterno)
        : (() => { throw new BadRequestException('Acesso de fora do escritório: escolha desligado, só com verificação em duas etapas ou liberado.'); })(),
    ];
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      await c.query(
        `update app.escritorios set senha_minima = $1, senha_variada = $2, senha_validade_dias = $3, exigir_2fa = $4, inatividade_minutos = $5,
                acesso_externo = coalesce($6, acesso_externo)
          where id = app.tenant_atual()`, dados);
      esquecerTodas();
      return { ok: true };
    });
  }

  // --- Perfis de permissão -----------------------------------------------------------

  @Get('seguranca/permissoes')
  async permissoes(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ papel: string; permissao: string; permitido: boolean }>(
      `select pa.papel::text papel, pe.permissao,
              coalesce(pp.permitido, app.permissao_padrao(pa.papel, pe.permissao)) permitido
         from unnest(array['coordenador','associado','estagiario']::app.papel[]) pa(papel)
         cross join unnest($1::text[]) pe(permissao)
         left join app.permissoes_papel pp on pp.papel = pa.papel and pp.permissao = pe.permissao`, [PERMISSOES])).rows);
  }

  /** Recebe a matriz inteira (o que não vier marcado fica proibido). */
  @Put('seguranca/permissoes')
  async salvarPermissoes(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const marcadas = new Set(Array.isArray(b.permitidas) ? b.permitidas.filter((x): x is string => typeof x === 'string') : []);
    for (const m of marcadas) {
      const [papel, perm] = m.split(':');
      if (!PAPEIS_CONFIGURAVEIS.includes(papel as never) || !PERMISSOES.includes(perm as never)) throw new BadRequestException(`Permissão desconhecida: ${m}`);
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c);
      for (const papel of PAPEIS_CONFIGURAVEIS) {
        for (const perm of PERMISSOES) {
          await c.query(
            `insert into app.permissoes_papel (papel, permissao, permitido) values ($1, $2, $3)
             on conflict (escritorio_id, papel, permissao) do update set permitido = excluded.permitido, atualizado_em = now()
             where app.permissoes_papel.permitido is distinct from excluded.permitido`,
            [papel, perm, marcadas.has(`${papel}:${perm}`)]);
        }
      }
      return { ok: true };
    });
  }

  // --- Auditoria ------------------------------------------------------------------------

  /** Trilha de auditoria (backlog 20): quem fez o quê e quando, com filtros e páginas de 50. */
  @Get('auditoria')
  async auditoria(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const pagina = Math.max(1, Math.min(1000, Number(q.pagina) || 1));
    const data = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    const pessoa = q.pessoa && /^[0-9a-f-]{36}$/i.test(q.pessoa) ? q.pessoa : null;
    const tipo = q.tipo && /^[a-z_.]{2,60}$/.test(q.tipo) ? q.tipo : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'auditoria', 'Você não tem permissão para ver a auditoria.');
      const rows = (await c.query(
        `select l.id::text id, l.criado_em, l.usuario_id, u.nome usuario, host(l.ip) ip, l.tabela, l.registro_id, l.operacao,
                l.campos_alterados,
                case when l.operacao = 'EVENTO' then l.depois
                     when l.operacao = 'UPDATE' then (select jsonb_object_agg(k, jsonb_build_array(l.antes -> k, l.depois -> k))
                                                        from unnest(l.campos_alterados) k
                                                       where k not in ('senha_hash', 'atualizado_em', 'conteudo', 'texto'))
                     else null end detalhe,
                coalesce(case when l.tabela = 'app.permissoes_papel' then
                           (coalesce(l.depois, l.antes) ->> 'papel') || ' · ' || (coalesce(l.depois, l.antes) ->> 'permissao')
                           || case when (l.depois ->> 'permitido')::boolean then ' (liberada)' else ' (bloqueada)' end end,
                         l.depois ->> 'titulo', l.depois ->> 'descricao', l.depois ->> 'nome', l.antes ->> 'titulo', l.antes ->> 'descricao', l.antes ->> 'nome',
                         alvo.nome) rotulo,
                case when l.tabela = 'app.processos' then l.registro_id
                     else coalesce(l.depois ->> 'processo_id', l.antes ->> 'processo_id') end processo_id
           from audit.logs l
           left join app.usuarios u on u.id = l.usuario_id
           left join app.usuarios alvo on l.tabela in ('acesso', 'auth.credenciais', 'app.usuarios') and alvo.id::text = l.registro_id
          where ($1::uuid is null or l.usuario_id = $1)
            and ($2::text is null or l.tabela = $2)
            and ($3::date is null or l.criado_em >= ($3::date)::timestamp at time zone (select fuso_horario from app.escritorios where id = app.tenant_atual()))
            and ($4::date is null or l.criado_em < ($4::date + 1)::timestamp at time zone (select fuso_horario from app.escritorios where id = app.tenant_atual()))
          order by l.criado_em desc, l.id desc
          limit 51 offset $5`,
        [pessoa, tipo, data(q.de), data(q.ate), (pagina - 1) * 50])).rows;
      return { pagina, temMais: rows.length > 50, registros: rows.slice(0, 50) };
    });
  }
}
