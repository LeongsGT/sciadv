import { BadRequestException, Body, Controller, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { ESCRITORIO_DEMO } from './onboarding.controller.js';
import { gerarHashSenha } from './token.js';

/**
 * Recuperar o acesso do sócio no próprio computador do SciAdv (app de desktop).
 *
 * Quem instala de novo, ou esquece a senha, ficava sem saída: o primeiro acesso só existe enquanto
 * não há escritório, e o convite precisa de um sócio que entre. Estas rotas só respondem ao app de
 * desktop que subiu esta API (segredo interno da execução, SCIADV_SEGREDO_INTERNO): quem chega
 * pela rede, pelo navegador ou de fora não alcança nada aqui. Quem está sentado no computador do
 * servidor já tem a pasta de dados inteira nas mãos; a recuperação não dá a ele nada a mais.
 */
@Controller('interno/recuperar-acesso')
export class RecuperarAcessoController {
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService) {}

  private conferir(segredo?: string) {
    const esperado = process.env.SCIADV_SEGREDO_INTERNO;
    const ok = !!esperado && typeof segredo === 'string' && segredo.length === esperado.length
      && timingSafeEqual(Buffer.from(segredo), Buffer.from(esperado));
    if (!ok) throw new NotFoundException();
  }

  /** Sócios administradores ativos dos escritórios de verdade (a demonstração fica de fora). */
  @Post('socios')
  @HttpCode(200)
  async socios(@Headers('x-sciadv-interno') segredo?: string) {
    this.conferir(segredo);
    return this.banco.comoSistema(async (c) => (await c.query<{ id: string; nome: string; email: string; escritorio: string }>(
      `select u.id, u.nome, u.email, e.nome escritorio
         from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
        where u.ativo and u.papel = 'socio_admin' and u.escritorio_id <> $1
        order by e.nome, u.nome`, [ESCRITORIO_DEMO])).rows);
  }

  /** Define a senha nova do sócio escolhido e tira o bloqueio por tentativas erradas. */
  @Post(':id/senha')
  @HttpCode(200)
  async senha(@Headers('x-sciadv-interno') segredo: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    this.conferir(segredo);
    const senha = b.senha;
    if (typeof senha !== 'string' || senha.length < 8) throw new BadRequestException('A senha precisa ter pelo menos 8 caracteres.');
    if (senha.length > 200) throw new BadRequestException('Senha longa demais.');
    const alvo = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio_id: string; email: string }>(
      `select escritorio_id, email from app.usuarios
        where id = $1 and ativo and papel = 'socio_admin' and escritorio_id <> $2`, [id, ESCRITORIO_DEMO])).rows[0]);
    if (!alvo) throw new NotFoundException('Sócio administrador não encontrado.');
    const hash = await gerarHashSenha(senha);
    await this.banco.comEscritorio({ escritorioId: alvo.escritorio_id, usuarioId: id }, async (c) => {
      await c.query('select auth.definir_senha($1, $2)', [id, hash]);
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
        ['senha_recuperada_no_servidor', { usuario_id: id }]);
    });
    // O bloqueio de 5 minutos por senhas erradas também sai: quem acabou de recuperar entra na hora.
    await this.estado.apagar(`login:${alvo.email.toLowerCase()}`);
    return { email: alvo.email };
  }
}
