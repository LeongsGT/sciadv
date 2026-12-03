import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, esquecerSessao, esquecerSessaoId } from '../auth/contexto.js';
import { EstadoService } from '../estado.js';
import { concluirCadastro, opcoesCadastro } from './passkeys.js';

/** Erros das funções do banco (pessoa de outro escritório, sem permissão) viram 400/403 legíveis. */
async function doBanco<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (erro) {
    const e = erro as { code?: string; message: string };
    if (e.code === '42501') throw new BadRequestException('Somente a própria pessoa ou o sócio administrador pode fazer isso.');
    if (e.code === '22023') throw new BadRequestException(e.message);
    throw erro;
  }
}

/**
 * Sessões por aparelho (backlog 135) e chaves de segurança (139): de cada pessoa, para ela mesma,
 * e de toda a equipe para o sócio administrador (as funções do banco conferem).
 */
@Controller()
@UseGuards(ContextoGuard)
export class ContaController {
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService) {}

  private sessoes(ctx: ContextoRequisicao, usuarioId: string) {
    return this.banco.comEscritorio(ctx, (c) => doBanco(async () => (await c.query('select * from auth.sessoes_de($1)', [usuarioId])).rows));
  }

  @Get('auth/sessoes')
  async minhasSessoes(@Contexto() ctx: ContextoRequisicao) {
    return { atual: ctx.sessaoId ?? null, sessoes: await this.sessoes(ctx, ctx.usuarioId) };
  }

  @Get('usuarios/:id/sessoes')
  async sessoesDe(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return { atual: ctx.sessaoId ?? null, sessoes: await this.sessoes(ctx, id) };
  }

  @Post('auth/sessoes/:id/encerrar')
  @HttpCode(200)
  async encerrar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    if (id === ctx.sessaoId) throw new BadRequestException('Esta é a sessão que você está usando agora: para sair dela, use "Sair".');
    await this.banco.comEscritorio(ctx, (c) => doBanco(() => c.query('select auth.sessao_encerrar($1)', [id])));
    esquecerSessaoId(id);
    return { ok: true };
  }

  // --- Chaves de segurança ---------------------------------------------------------------

  private chaves(ctx: ContextoRequisicao, usuarioId: string) {
    return this.banco.comEscritorio(ctx, (c) => doBanco(async () => (await c.query('select * from auth.passkeys_de($1)', [usuarioId])).rows));
  }

  @Get('auth/passkeys')
  minhasChaves(@Contexto() ctx: ContextoRequisicao) {
    return this.chaves(ctx, ctx.usuarioId);
  }

  @Get('usuarios/:id/passkeys')
  chavesDe(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.chaves(ctx, id);
  }

  @Post('auth/passkeys/opcoes')
  @HttpCode(200)
  opcoes(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return opcoesCadastro(this.banco, this.estado, ctx, b.origem);
  }

  @Post('auth/passkeys')
  async cadastrar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const r = await doBanco(() => concluirCadastro(this.banco, this.estado, ctx, b.resposta, b.nome));
    esquecerSessao(ctx.usuarioId); // passa a valer como segundo fator na política
    return r;
  }

  @Delete('auth/passkeys/:id')
  async remover(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.banco.comEscritorio(ctx, (c) => doBanco(() => c.query('select auth.passkey_remover($1)', [id])));
    return { ok: true };
  }
}
