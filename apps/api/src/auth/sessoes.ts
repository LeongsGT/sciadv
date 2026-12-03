import type { Request } from 'express';
import type { BancoService } from '../banco/banco.service.js';
import { pedidoExterno } from './contexto.js';
import { emitirToken, VALIDADE_S } from './token.js';

// Sessões por aparelho (backlog 135) e aviso de login suspeito (136). Cada login abre uma linha em
// auth.sessoes; o token leva o id dela, e a pessoa (ou o sócio) pode encerrar cada uma.

export type MeioSessao = 'senha' | 'google' | 'microsoft' | 'convite' | 'primeiro_acesso' | 'renovada';

/** Navegador e sistema a partir do User-Agent (o bastante para a pessoa reconhecer o aparelho). */
export function descreverAparelho(ua: string | undefined): { navegador: string; sistema: string } {
  const u = ua ?? '';
  const navegador = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /SciAdv|Electron/.test(u) ? 'App SciAdv'
    : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : u ? 'Outro navegador' : 'Desconhecido';
  const sistema = /Windows/.test(u) ? 'Windows' : /Android/.test(u) ? 'Android' : /iPhone|iPad|iPod/.test(u) ? 'iPhone/iPad'
    : /Mac OS X|Macintosh/.test(u) ? 'macOS' : /Linux/.test(u) ? 'Linux' : 'Desconhecido';
  return { navegador, sistema };
}

/** O navegador manda o User-Agent para a interface, que repassa como x-sciadv-ua (a API só fala com a web). */
const userAgent = (req: Request) => req.header('x-sciadv-ua') ?? req.header('user-agent');
const ipDe = (req: Request) => (req.header('x-sciadv-ip') ?? req.ip ?? '').replace(/^::ffff:/, '');

/**
 * Abre a sessão e devolve o token. Login de aparelho novo, ou de fora do escritório fora do horário
 * (antes das 6h ou depois das 22h), vira aviso para a pessoa; de fora com aparelho novo, também
 * para os sócios administradores. O primeiro login da pessoa não avisa.
 */
export async function abrirSessao(banco: BancoService, req: Request, usuarioId: string, escritorioId: string, meio: MeioSessao): Promise<string> {
  const { navegador, sistema } = descreverAparelho(userAgent(req));
  const externo = pedidoExterno(req);
  const r = await banco.semEscritorio(async (c) => (await c.query<{ id: string; aparelho_novo: boolean; primeira: boolean; hora_local: number }>(
    'select * from auth.sessao_abrir($1, $2, $3, $4, $5, $6, $7, $8)',
    [usuarioId, escritorioId, meio, navegador, sistema, ipDe(req), externo, VALIDADE_S])).rows[0]!);
  if (meio !== 'renovada' && !r.primeira) {
    const motivos: string[] = [];
    if (r.aparelho_novo) motivos.push(`aparelho novo (${navegador} no ${sistema})`);
    if (externo) motivos.push('de fora do escritório');
    if (r.hora_local < 6 || r.hora_local >= 22) motivos.push(`às ${String(r.hora_local).padStart(2, '0')}h`);
    const foraDeHora = r.hora_local < 6 || r.hora_local >= 22;
    // Aparelho novo sempre avisa; de fora do escritório fora do horário também.
    if (r.aparelho_novo || (externo && foraDeHora)) {
      await avisarLogin(banco, { usuarioId, escritorioId, sessao: r.id, motivos, socios: externo && r.aparelho_novo }).catch(() => undefined);
    }
  }
  return emitirToken(usuarioId, escritorioId, r.id);
}

async function avisarLogin(banco: BancoService, a: { usuarioId: string; escritorioId: string; sessao: string; motivos: string[]; socios: boolean }) {
  await banco.comoSistema(async (c) => {
    const nome = (await c.query<{ nome: string }>('select nome from app.usuarios where id = $1', [a.usuarioId])).rows[0]?.nome ?? 'alguém';
    const corpo = `Entrada na conta de ${nome}: ${a.motivos.join(', ')}. Não foi você? Encerre a sessão em Minha segurança e troque a senha.`;
    await c.query(
      `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
       select $1, u.id, 'alto', 'login_suspeito', case when u.id = $2 then 'Novo acesso à sua conta' else 'Acesso de fora com aparelho novo: ' || $3 end, $4, 'login:' || $5
         from app.usuarios u
        where u.escritorio_id = $1 and u.ativo and (u.id = $2 or ($6 and u.papel = 'socio_admin'))
       on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
      [a.escritorioId, a.usuarioId, nome, corpo, a.sessao, a.socios]);
    await c.query("select audit.evento($1, $2, 'login_suspeito', $3)", [a.escritorioId, a.usuarioId, JSON.stringify({ sessao: a.sessao, motivos: a.motivos })]);
  });
}
