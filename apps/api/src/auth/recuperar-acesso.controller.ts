import { BadRequestException, Body, Controller, Headers, HttpCode, HttpException, HttpStatus, Logger, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { esquecerSessao } from './contexto.js';
import { EmailService } from '../notificacoes/email.service.js';
import { ESCRITORIO_DEMO } from './onboarding.controller.js';
import { gerarHashSenha } from './token.js';

/**
 * Recuperar o acesso do sócio no próprio computador do SciAdv (app de desktop).
 *
 * Quem instala de novo, ou esquece a senha, ficava sem saída: o primeiro acesso só existe enquanto
 * não há escritório, e o convite precisa de um sócio que entre. Estas rotas só respondem ao app de
 * desktop que subiu esta API (segredo interno da execução, SCIADV_SEGREDO_INTERNO): quem chega
 * pela rede, pelo navegador ou de fora não alcança nada aqui.
 *
 * Antes de abrir a janela, o app pede a confirmação de administrador do Windows (senha ou PIN do
 * computador). Depois da troca, todas as sessões do sócio caem, os sócios do escritório recebem um
 * aviso crítico (com o usuário do Windows que fez a troca) e o sócio recebe um e-mail, se o
 * escritório tiver e-mail configurado. A verificação em duas etapas continua valendo: a senha nova
 * não pula o código do aplicativo nem a chave de segurança.
 */
@Controller('interno/recuperar-acesso')
export class RecuperarAcessoController {
  private readonly log = new Logger('Recuperar acesso');

  constructor(private readonly banco: BancoService, private readonly estado: EstadoService, private readonly email: EmailService) {}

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
    // Até 3 trocas por hora neste computador: recuperar é exceção, não rotina.
    const espera = await this.estado.bloqueio(LIMITE);
    if (espera > 0) throw new HttpException(`Muitas trocas de senha pela recuperação. Tente de novo em ${espera} minuto(s).`, HttpStatus.TOO_MANY_REQUESTS);
    const quem = typeof b.usuarioWindows === 'string' ? b.usuarioWindows.replace(/[^\p{L}\p{N} ._@\\-]/gu, '').slice(0, 80).trim() : '';
    const alvo = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio_id: string; email: string; nome: string }>(
      `select escritorio_id, email, nome from app.usuarios
        where id = $1 and ativo and papel = 'socio_admin' and escritorio_id <> $2`, [id, ESCRITORIO_DEMO])).rows[0]);
    if (!alvo) throw new NotFoundException('Sócio administrador não encontrado.');
    const hash = await gerarHashSenha(senha);
    await this.banco.comEscritorio({ escritorioId: alvo.escritorio_id, usuarioId: id }, async (c) => {
      // A própria auth.definir_senha registra a troca na auditoria (auth.credenciais, UPDATE).
      await c.query('select auth.definir_senha($1, $2)', [id, hash]);
      // Quem estava entrado com a senha antiga sai de todos os aparelhos.
      await c.query('select auth.encerrar_sessoes($1, $2)', [id, new Date()]);
    });
    esquecerSessao(id); // vale já no próximo pedido, sem esperar os 15 s da conferência guardada
    await this.estado.falha(LIMITE, { limite: 3, janelaMs: 3_600_000, bloqueioMs: 3_600_000 });
    const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    const porQuem = quem ? ` pelo usuário do Windows "${quem}"` : '';
    const corpo = `A senha de ${alvo.nome} foi trocada em ${quando}, no computador do servidor do SciAdv${porQuem}. `
      + 'Se não foi a própria pessoa, troque a senha de novo e confira em Auditoria quem entrou depois disso.';
    await this.banco.comoSistema((c) => c.query(
      `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
       select $1, u.id, 'critico', 'senha_recuperada', left('Senha de ' || $2 || ' trocada no computador do servidor', 200), $3, 'senha-recuperada:' || $4::text || ':' || now()
         from app.usuarios u where u.escritorio_id = $1 and u.ativo and (u.papel = 'socio_admin' or u.id = $4::uuid)
       on conflict do nothing`, [alvo.escritorio_id, alvo.nome, corpo, id]));
    // O e-mail chega mesmo que a pessoa não entre no SciAdv; sem e-mail configurado, fica o aviso.
    await this.email.enviar(alvo.escritorio_id, alvo.email, 'SciAdv: sua senha foi trocada no computador do servidor', corpo, `<p>${escapar(corpo)}</p>`)
      .catch((e: Error) => this.log.warn(`aviso por e-mail não enviado: ${e.message}`));
    // O bloqueio de 5 minutos por senhas erradas também sai: quem acabou de recuperar entra na hora.
    await this.estado.apagar(`login:${alvo.email.toLowerCase()}`);
    return { email: alvo.email };
  }
}

const LIMITE = 'recuperar-acesso:servidor';

const escapar = (t: string) => t.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
