import { Body, Controller, Get, HttpCode, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from './contexto.js';
import { conferirSenha, emitirToken } from './token.js';

interface LinhaLogin {
  usuario_id: string;
  escritorio_id: string;
  papel: string;
  ativo: boolean;
  senha_hash: string | null;
  bloqueado_ate: Date | null;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly banco: BancoService) {}

  /** Login por e-mail e senha. Devolve o token de sessão que o web guarda em cookie httpOnly. */
  @Post('entrar')
  @HttpCode(200)
  async entrar(@Body() corpo: { email?: string; senha?: string }) {
    const email = corpo.email?.trim();
    const senha = corpo.senha ?? '';
    const recusar = () => { throw new UnauthorizedException('E-mail ou senha incorretos.'); };
    if (!email || !senha) recusar();

    const linha = await this.banco.semEscritorio(async (c) =>
      (await c.query<LinhaLogin>('select * from auth.dados_login($1)', [email])).rows[0],
    );
    if (!linha || !linha.ativo) return recusar();
    if (linha.bloqueado_ate && linha.bloqueado_ate > new Date()) {
      throw new UnauthorizedException('Acesso bloqueado temporariamente. Tente de novo em alguns minutos.');
    }
    if (!(await conferirSenha(senha, linha.senha_hash))) return recusar();

    await this.banco.comEscritorio({ escritorioId: linha.escritorio_id, usuarioId: linha.usuario_id }, (c) =>
      c.query('update app.usuarios set ultimo_acesso_em = now() where id = app.usuario_atual()'),
    );
    return { token: emitirToken(linha.usuario_id, linha.escritorio_id) };
  }

  /** Quem está logado. */
  @Get('eu')
  @UseGuards(ContextoGuard)
  async eu(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query(
        `select u.id, u.nome, u.email, u.papel, e.nome escritorio
           from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
          where u.id = app.usuario_atual() and u.ativo`,
      );
      if (!rows[0]) throw new UnauthorizedException('Usuário não encontrado ou desativado.');
      return rows[0];
    });
  }
}
