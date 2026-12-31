import { createHash, randomInt, randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Post, Req } from '@nestjs/common';
import { CopiaExternaService, ErroCopia } from '../backups/copia-externa.js';
import type { Request } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { texto } from '../validacao.js';
import { politicaPorEmail, validarSenha } from '../seguranca/senha.js';
import { abrirSessao } from './sessoes.js';
import { gerarHashSenha } from './token.js';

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
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService, private readonly copia: CopiaExternaService) {}

  // --- Computador novo (backlog 203): trazer a cópia externa antes de existir escritório -----
  // Só enquanto não há escritório de verdade (a mesma condição do primeiro acesso): numa
  // instalação em uso, a restauração é do sócio, em Servidor e dados.

  private async exigirInstalacaoNova() {
    if (!(await this.situacao()).podeCriarEscritorio) {
      throw new ForbiddenException('Este servidor já tem um escritório. Para restaurar, entre como sócio e use Servidor e dados.');
    }
    if (!this.copia.disponivel()) throw new BadRequestException('A restauração pela cópia externa é do app de desktop.');
    if (await this.estado.bloqueio('onboarding:copia')) {
      throw new HttpException('Muitas tentativas com a senha da cópia. Tente de novo em 15 minutos.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private async comCopia<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (erro) {
      if (erro instanceof HttpException) throw erro;
      const msg = (erro as Error).message;
      if (/senha/i.test(msg)) await this.estado.falha('onboarding:copia', { limite: 10, janelaMs: 15 * 60_000, bloqueioMs: 15 * 60_000 });
      throw new BadRequestException(erro instanceof ErroCopia ? msg : `Não deu certo: ${msg}`);
    }
  }

  @Post('onboarding/copias')
  @HttpCode(200)
  async copias(@Body() b: Record<string, unknown>) {
    await this.exigirInstalacaoNova();
    return this.comCopia(() => this.copia.listarCopias({ ...b, usarSalvo: false }));
  }

  @Post('onboarding/trazer')
  @HttpCode(202)
  async trazer(@Body() b: Record<string, unknown>) {
    await this.exigirInstalacaoNova();
    if (String(b.confirmacao ?? '').trim().toUpperCase() !== 'RESTAURAR') throw new BadRequestException('Digite RESTAURAR para confirmar.');
    return this.comCopia(() => this.copia.trazer({ ...b, usarSalvo: false }, null));
  }

  /** Andamento de "trazer" (só a etapa: sem destino nem nomes). */
  @Get('onboarding/trazer')
  async trazerSituacao() {
    const t = (await this.copia.situacao()).trazer;
    return t ? { etapa: t.etapa, ok: t.ok ?? null, erro: t.erro ?? null, documentos: t.documentos ?? null, concluidoEm: t.concluidoEm ?? null } : null;
  }

  @Get('onboarding/situacao')
  async situacao() {
    return this.banco.comoSistema(async (c) => {
      const r = await c.query<{ reais: number; demo_ativa: boolean }>(
        // Filial criada a partir da demonstração (mesmo grupo) também é demonstração.
        `select (select count(*)::int from app.escritorios e where e.id <> $1
                   and (e.grupo_id is null or e.grupo_id is distinct from (select grupo_id from app.escritorios where id = $1))) reais,
                exists (select 1 from app.usuarios where escritorio_id = $1 and ativo) demo_ativa`, [ESCRITORIO_DEMO]);
      return { podeCriarEscritorio: r.rows[0]!.reais === 0, demonstracaoAtiva: r.rows[0]!.demo_ativa };
    });
  }

  // Um de cada vez: dois cliques (ou duas pessoas na rede) ao mesmo tempo passariam juntos pela
  // conferência de "ainda não há escritório" e criariam dois.
  private fila: Promise<unknown> = Promise.resolve();

  @Post('onboarding/escritorio')
  async criarEscritorio(@Body() b: Record<string, unknown>, @Req() req: Request) {
    const vez = this.fila.then(() => this.criarEscritorioAgora(b, req));
    this.fila = vez.catch(() => undefined);
    return vez;
  }

  private async criarEscritorioAgora(b: Record<string, unknown>, req: Request) {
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
    // O e-mail é único na instalação inteira, porque é por ele que se entra: duas pessoas com o
    // mesmo e-mail em escritórios diferentes deixariam o login sem saber quem é quem. Sem esta
    // conferência, o banco recusava com "já existe um registro com esses dados", que não diz nada
    // a quem está criando o escritório pela primeira vez.
    const jaUsado = await this.banco.comoSistema(async (c) => (await c.query<{
      escritorio_id: string; nome: string; demo: boolean;
    }>(
      `select u.escritorio_id, u.nome, (u.escritorio_id = $2) demo
         from app.usuarios u where lower(u.email) = lower($1)`, [email, ESCRITORIO_DEMO])).rows[0]);

    if (jaUsado && !jaUsado.demo) {
      throw new BadRequestException(
        `Este e-mail já é de ${jaUsado.nome} nesta instalação. Use outro e-mail para o sócio administrador.`);
    }
    // Usado por uma conta da demonstração: ela é dado de exemplo, não gente. O e-mail volta a
    // ficar livre para a pessoa de verdade, e a conta de demonstração é desligada.
    if (jaUsado) {
      await this.banco.comoSistema((c) => c.query(
        `update app.usuarios set email = 'demo-' || id || '@demo.sciadv.test', ativo = false
          where lower(email) = lower($1) and escritorio_id = $2`, [email, ESCRITORIO_DEMO]));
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
    return { token: await abrirSessao(this.banco, req, usuarioId, escritorioId, 'primeiro_acesso') };
  }

  /** Primeiro acesso de quem recebeu convite: e-mail + código + senha nova. */
  @Post('auth/convite')
  @HttpCode(200)
  async aceitarConvite(@Body() b: Record<string, unknown>, @Req() req: Request) {
    const email = emailValido(b.email);
    const codigo = texto(b.codigo, 'o código do convite', { max: 20 })!;
    const politica = await this.banco.semEscritorio((c) => politicaPorEmail(c, email));
    const hash = await gerarHashSenha(validarSenha(b.senha, politica));

    if (await this.estado.bloqueio(`convite:${email}`)) {
      throw new HttpException('Muitas tentativas com este e-mail. Tente de novo em 15 minutos ou peça um novo convite.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const r = await this.banco.semEscritorio(async (c) => (await c.query<{ usuario_id: string; escritorio_id: string }>(
      'select * from auth.aceitar_convite($1, $2, $3)', [email, hashCodigo(codigo), hash])).rows[0]);
    if (!r) {
      await this.estado.falha(`convite:${email}`, { limite: 5, janelaMs: 15 * 60_000, bloqueioMs: 15 * 60_000 });
      throw new BadRequestException('Convite inválido, vencido ou já usado. Confira o e-mail e o código, ou peça um novo convite ao sócio.');
    }
    await this.estado.apagar(`convite:${email}`);
    return { token: await abrirSessao(this.banco, req, r.usuario_id, r.escritorio_id, 'convite') };
  }
}
