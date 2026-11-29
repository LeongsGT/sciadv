import { createHash, randomInt, randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Post } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { texto } from '../validacao.js';
import { politicaPorEmail, validarSenha } from '../seguranca/senha.js';
import { emitirToken, gerarHashSenha } from './token.js';

/** Escritório de demonstração que vem com o app (db/dev/demo.sql). */
export const ESCRITORIO_DEMO = '5c1ad000-0000-4000-8000-000000000001';

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I/L, que se confundem
/** Código de convite de 8 caracteres, mostrado como ABCD-EFGH. */
export function novoCodigoConvite(): string {
  const c = Array.from({ length: 8 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
export const hashCodigo = (codigo: string) =>
  createHash('sha256').update(codigo.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

function senhaNova(v: unknown): string {
  if (typeof v !== 'string' || v.length < 8) throw new BadRequestException('A senha precisa ter pelo menos 8 caracteres.');
  if (v.length > 200) throw new BadRequestException('Senha longa demais.');
  return v;
}

function emailValido(v: unknown): string {
  const email = texto(v, 'o e-mail', { max: 200 })!.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('E-mail inválido.');
  return email;
}

/**
 * Rotas sem sessão: primeiro acesso (criar o escritório de verdade) e aceite de convite.
 * O primeiro acesso só existe enquanto não houver nenhum escritório além da demonstração:
 * depois disso, gente nova entra por convite do sócio.
 */
@Controller()
export class OnboardingController {
  private readonly tentativasConvite = new Map<string, { n: number; desde: number }>();

  constructor(private readonly banco: BancoService) {}

  @Get('onboarding/situacao')
  async situacao() {
    return this.banco.comoSistema(async (c) => {
      const r = await c.query<{ reais: number; demo_ativa: boolean }>(
        `select (select count(*)::int from app.escritorios where id <> $1) reais,
                exists (select 1 from app.usuarios where escritorio_id = $1 and ativo) demo_ativa`, [ESCRITORIO_DEMO]);
      return { podeCriarEscritorio: r.rows[0]!.reais === 0, demonstracaoAtiva: r.rows[0]!.demo_ativa };
    });
  }

  @Post('onboarding/escritorio')
  async criarEscritorio(@Body() b: Record<string, unknown>) {
    const nomeEscritorio = texto(b.escritorio, 'o nome do escritório', { max: 200 })!;
    const cnpj = typeof b.cnpj === 'string' && b.cnpj.replace(/\D/g, '') ? b.cnpj.replace(/\D/g, '') : null;
    if (cnpj && cnpj.length !== 14) throw new BadRequestException('O CNPJ precisa ter 14 dígitos.');
    const nome = texto(b.nome, 'o seu nome', { max: 200 })!;
    const email = emailValido(b.email);
    const hash = await gerarHashSenha(senhaNova(b.senha));
    const desativarDemo = b.desativarDemonstracao !== false && b.desativarDemonstracao !== 'false';

    const { podeCriarEscritorio } = await this.situacao();
    if (!podeCriarEscritorio) {
      throw new ForbiddenException('O escritório já foi criado neste servidor. Peça um convite ao sócio administrador.');
    }
    const escritorioId = randomUUID();
    const usuarioId = randomUUID();
    await this.banco.comEscritorio({ escritorioId, usuarioId }, async (c) => {
      await c.query('insert into app.escritorios (id, nome, cnpj) values ($1, $2, $3)', [escritorioId, nomeEscritorio, cnpj]);
      await c.query(`insert into app.usuarios (id, nome, email, papel) values ($1, $2, $3, 'socio_admin')`, [usuarioId, nome, email]);
      await c.query('select app.semear_escritorio()');
      await c.query('select auth.definir_senha($1, $2)', [usuarioId, hash]);
    });
    // As contas de demonstração têm senha conhecida: com o servidor na rede, ficam desligadas.
    if (desativarDemo) {
      await this.banco.comoSistema((c) => c.query('update app.usuarios set ativo = false where escritorio_id = $1', [ESCRITORIO_DEMO]));
    }
    return { token: emitirToken(usuarioId, escritorioId) };
  }

  /** Primeiro acesso de quem recebeu convite: e-mail + código + senha nova. */
  @Post('auth/convite')
  @HttpCode(200)
  async aceitarConvite(@Body() b: Record<string, unknown>) {
    const email = emailValido(b.email);
    const codigo = texto(b.codigo, 'o código do convite', { max: 20 })!;
    const politica = await this.banco.semEscritorio((c) => politicaPorEmail(c, email));
    const hash = await gerarHashSenha(validarSenha(b.senha, politica));

    const agora = Date.now();
    const t = this.tentativasConvite.get(email);
    const registro = t && agora - t.desde < 15 * 60_000 ? t : { n: 0, desde: agora };
    if (registro.n >= 5) {
      throw new HttpException('Muitas tentativas com este e-mail. Tente de novo em 15 minutos ou peça um novo convite.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const r = await this.banco.semEscritorio(async (c) => (await c.query<{ usuario_id: string; escritorio_id: string }>(
      'select * from auth.aceitar_convite($1, $2, $3)', [email, hashCodigo(codigo), hash])).rows[0]);
    if (!r) {
      registro.n++;
      this.tentativasConvite.set(email, registro);
      throw new BadRequestException('Convite inválido, vencido ou já usado. Confira o e-mail e o código, ou peça um novo convite ao sócio.');
    }
    this.tentativasConvite.delete(email);
    return { token: emitirToken(r.usuario_id, r.escritorio_id) };
  }
}
