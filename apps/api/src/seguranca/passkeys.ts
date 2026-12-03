import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  type AuthenticationResponseJSON, generateAuthenticationOptions, generateRegistrationOptions, type RegistrationResponseJSON,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { BancoService } from '../banco/banco.service.js';
import type { ContextoRequisicao } from '../auth/contexto.js';
import type { EstadoService } from '../estado.js';

// Chave de segurança (FIDO2/passkey) como segundo fator (backlog 139). O navegador só deixa usar em
// endereço seguro com nome: localhost, o app de desktop ou o domínio do escritório com https. A
// interface web manda o endereço que o navegador está usando (origem); ele vira o "RP ID".

const PRAZO_MS = 5 * 60 * 1000;

export function origemValida(origem: unknown): { origem: string; rpId: string } {
  const o = typeof origem === 'string' ? origem.trim() : '';
  const m = /^(https?):\/\/([a-z0-9.-]+)(:\d{1,5})?$/i.exec(o);
  if (!m) throw new BadRequestException('Endereço inválido para a chave de segurança.');
  const host = m[2]!.toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    throw new BadRequestException('A chave de segurança não funciona por endereço IP. Abra o SciAdv por localhost, pelo app ou pelo domínio do escritório.');
  }
  if (m[1] === 'http' && host !== 'localhost' && !host.endsWith('.localhost')) {
    throw new BadRequestException('A chave de segurança só funciona com https (ou em localhost).');
  }
  return { origem: `${m[1]!.toLowerCase()}://${host}${m[3] ?? ''}`, rpId: host };
}

interface Pendente { desafio: string; origem: string; rpId: string }

/** Opções para cadastrar uma chave nova (Minha segurança). */
export async function opcoesCadastro(banco: BancoService, estado: EstadoService, ctx: ContextoRequisicao, origem: unknown) {
  const o = origemValida(origem);
  const { eu, existentes } = await banco.comEscritorio(ctx, async (c) => ({
    eu: (await c.query<{ nome: string; email: string }>('select nome, email from app.usuarios where id = app.usuario_atual()')).rows[0]!,
    existentes: (await c.query<{ credencial: string; transportes: string[] }>('select credencial, transportes from auth.passkeys_login(app.usuario_atual())')).rows,
  }));
  const opcoes = await generateRegistrationOptions({
    rpName: 'SciAdv', rpID: o.rpId, userName: eu.email, userDisplayName: eu.nome,
    userID: new TextEncoder().encode(ctx.usuarioId),
    attestationType: 'none',
    excludeCredentials: existentes.map((k) => ({ id: k.credencial, transports: k.transportes as never })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  await estado.guardar(`wa:cadastro:${ctx.usuarioId}`, { desafio: opcoes.challenge, ...o } satisfies Pendente, PRAZO_MS);
  return opcoes;
}

export async function concluirCadastro(banco: BancoService, estado: EstadoService, ctx: ContextoRequisicao, resposta: unknown, nome: unknown) {
  const p = await estado.tomar<Pendente>(`wa:cadastro:${ctx.usuarioId}`);
  if (!p) throw new BadRequestException('O cadastro da chave demorou demais. Comece de novo.');
  const n = typeof nome === 'string' && nome.trim() ? nome.trim().slice(0, 60) : 'Chave de segurança';
  let v;
  try {
    v = await verifyRegistrationResponse({
      response: resposta as RegistrationResponseJSON, expectedChallenge: p.desafio, expectedOrigin: p.origem, expectedRPID: p.rpId,
      requireUserVerification: false,
    });
  } catch (erro) {
    throw new BadRequestException(`A chave não foi aceita: ${(erro as Error).message}`);
  }
  if (!v.verified) throw new BadRequestException('A chave não foi aceita.');
  const k = v.registrationInfo.credential;
  return banco.comEscritorio(ctx, async (c) => ({
    id: (await c.query<{ id: string }>('select auth.passkey_adicionar($1, $2, $3, $4, $5) id',
      [k.id, Buffer.from(k.publicKey), k.counter, k.transports ?? [], n])).rows[0]!.id,
    nome: n,
  }));
}

/** No login, depois da senha: desafio para a chave da pessoa. */
export async function opcoesLogin(banco: BancoService, estado: EstadoService, usuarioId: string, origem: unknown) {
  let o: { origem: string; rpId: string };
  try {
    o = origemValida(origem);
  } catch {
    return null; // endereço sem suporte: só o código do aplicativo serve
  }
  const chaves = await banco.semEscritorio(async (c) => (await c.query<{ credencial: string; transportes: string[] }>(
    'select credencial, transportes from auth.passkeys_login($1)', [usuarioId])).rows);
  if (!chaves.length) return null;
  const opcoes = await generateAuthenticationOptions({
    rpID: o.rpId, userVerification: 'preferred',
    allowCredentials: chaves.map((k) => ({ id: k.credencial, transports: k.transportes as never })),
  });
  await estado.guardar(`wa:login:${usuarioId}`, { desafio: opcoes.challenge, ...o } satisfies Pendente, PRAZO_MS);
  return opcoes;
}

/** Confere a assinatura da chave no login. Lança Unauthorized se não confere. */
export async function conferirLogin(banco: BancoService, estado: EstadoService, usuarioId: string, assercao: unknown): Promise<void> {
  const p = await estado.tomar<Pendente>(`wa:login:${usuarioId}`);
  if (!p) throw new UnauthorizedException('A confirmação com a chave demorou demais. Entre de novo.');
  const a = assercao as AuthenticationResponseJSON;
  const k = await banco.semEscritorio(async (c) => (await c.query<{ credencial: string; chave_publica: Buffer; contador: string; transportes: string[] }>(
    'select * from auth.passkeys_login($1) where credencial = $2', [usuarioId, typeof a?.id === 'string' ? a.id : ''])).rows[0]);
  if (!k) throw new UnauthorizedException('Esta chave de segurança não é da sua conta.');
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response: a, expectedChallenge: p.desafio, expectedOrigin: p.origem, expectedRPID: p.rpId, requireUserVerification: false,
      credential: { id: k.credencial, publicKey: new Uint8Array(k.chave_publica), counter: Number(k.contador), transports: k.transportes as never },
    });
  } catch {
    throw new UnauthorizedException('A chave de segurança não confirmou o acesso.');
  }
  if (!v.verified) throw new UnauthorizedException('A chave de segurança não confirmou o acesso.');
  await banco.semEscritorio((c) => c.query('select auth.passkey_usada($1, $2, $3)', [usuarioId, k.credencial, v.authenticationInfo.newCounter]));
}
