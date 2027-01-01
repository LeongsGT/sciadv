'use server';

import { refresh } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, apiPublica, COOKIE_PASSE, COOKIE_SESSAO, entrarNaApi, ErroApi, registrarErroNaApi } from '@/lib/api';
import { guardarSessao, origemNavegador, tentar, txt, type Estado } from './_apoio';

// --- Sessão ------------------------------------------------------------------

export async function entrar(_: Estado, fd: FormData): Promise<Estado> {
  const email = txt(fd, 'email');
  const senha = typeof fd.get('senha') === 'string' ? (fd.get('senha') as string) : '';
  if (!email || !senha) return { erro: 'Informe e-mail e senha.' };
  let r: Awaited<ReturnType<typeof entrarNaApi>>;
  const assercao = txt(fd, 'assercao');
  try {
    r = await entrarNaApi(email, senha, txt(fd, 'codigo'), { origem: await origemNavegador(), ...(assercao ? { assercao: JSON.parse(assercao) as unknown } : {}) });
  } catch (erro) {
    const segundaEtapa = !!txt(fd, 'codigo') || !!assercao;
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível entrar.', precisaCodigo: segundaEtapa, temCodigo: fd.get('temCodigo') !== 'nao' };
  }
  if (r.precisaCodigo) return { precisaCodigo: true, temCodigo: r.codigo, opcoesChave: r.passkey };
  await guardarSessao(r.token!);
  redirect('/');
}


/** Login com Google ou Microsoft (backlog 21): vai para a tela do provedor. */
export async function entrarComProvedor(fd: FormData) {
  const h = await headers();
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'http';
  const host = h.get('x-forwarded-host') ?? h.get('host');
  let url: string;
  try {
    ({ url } = await apiPublica.loginExternoInicio({
      escritorioId: txt(fd, 'escritorioId'), provedor: txt(fd, 'provedor'), redirectUri: `${proto}://${host}/entrar/externo/retorno`,
    }));
  } catch (erro) {
    redirect(`/entrar?erroExterno=${encodeURIComponent(erro instanceof ErroApi ? erro.message : 'Não foi possível começar o login.')}`);
  }
  redirect(url);
}

/** Código de verificação em duas etapas depois do Google/Microsoft. */
export async function confirmarCodigoExterno(_: Estado, fd: FormData): Promise<Estado> {
  const passe = (await cookies()).get(COOKIE_PASSE)?.value;
  if (!passe) return { erro: 'O login demorou demais. Volte e entre de novo com o Google ou a Microsoft.' };
  let token: string;
  try {
    const assercao = txt(fd, 'assercao');
    ({ token } = await apiPublica.loginExternoCodigo({ passe, codigo: txt(fd, 'codigo'), ...(assercao ? { assercao: JSON.parse(assercao) as unknown } : {}) }));
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível entrar.' };
  }
  (await cookies()).delete(COOKIE_PASSE);
  await guardarSessao(token);
  redirect('/');
}

/** Desafio da chave de segurança depois do Google/Microsoft. */
export async function opcoesChaveExterno(): Promise<{ opcoes?: object; erro?: string }> {
  const passe = (await cookies()).get(COOKIE_PASSE)?.value;
  if (!passe) return { erro: 'O login demorou demais. Volte e entre de novo com o Google ou a Microsoft.' };
  try {
    return { opcoes: await apiPublica.loginExternoChave({ passe, origem: await origemNavegador() }) };
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível usar a chave.' };
  }
}

export async function sair() {
  (await cookies()).delete(COOKIE_SESSAO);
  // "saiu=1": a tela de entrada apaga do aparelho o dia guardado para uso sem internet (backlog 291).
  redirect('/entrar?saiu=1');
}

/** Bloqueio por inatividade (backlog 18): encerra a sessão deste computador. */
export async function sairPorInatividade() {
  (await cookies()).delete(COOKIE_SESSAO);
  redirect('/entrar?inativo=1');
}

// --- Primeiro acesso e convites -------------------------------------------------

async function abrirSessao(token: string) {
  (await cookies()).set(COOKIE_SESSAO, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 });
}

export async function criarEscritorio(_: Estado, fd: FormData): Promise<Estado> {
  const senha = (fd.get('senha') as string) ?? '';
  if (senha !== fd.get('confirmacao')) return { erro: 'A confirmação não bate com a senha.' };
  let token: string;
  try {
    ({ token } = await apiPublica.criarEscritorio({
      escritorio: txt(fd, 'escritorio'), cnpj: txt(fd, 'cnpj'), nome: txt(fd, 'nome'), email: txt(fd, 'email'), senha,
      desativarDemonstracao: fd.get('desativarDemonstracao') === 'on',
    }));
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível criar o escritório.' };
  }
  await abrirSessao(token);
  redirect('/?bemvindo=1');
}

export async function aceitarConvite(_: Estado, fd: FormData): Promise<Estado> {
  const senha = (fd.get('senha') as string) ?? '';
  if (senha !== fd.get('confirmacao')) return { erro: 'A confirmação não bate com a senha.' };
  let token: string;
  try {
    ({ token } = await apiPublica.aceitarConvite({ email: txt(fd, 'email'), codigo: txt(fd, 'codigo'), senha }));
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível usar o convite.' };
  }
  await abrirSessao(token);
  redirect('/');
}

/** Criar conta pela tela de entrada: a conta espera a aprovação de um sócio. */
export async function pedirAcesso(_: Estado, fd: FormData): Promise<Estado> {
  const senha = (fd.get('senha') as string) ?? '';
  if (senha !== fd.get('confirmacao')) return { erro: 'A confirmação não bate com a senha.' };
  try {
    const r = await apiPublica.pedirAcesso({ nome: txt(fd, 'nome'), email: txt(fd, 'email'), senha });
    return { ok: r.mensagem };
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível enviar o pedido.' };
  }
}

export async function aprovarPedidoAcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.aprovarPedidoAcesso(txt(fd, 'id')!, txt(fd, 'papel')!);
    refresh();
    return { ok: `${r.nome} já pode entrar no SciAdv.` };
  });
}

export async function recusarPedidoAcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.recusarPedidoAcesso(txt(fd, 'id')!);
    refresh();
    return { ok: 'Pedido recusado. A conta ficou desligada.' };
  });
}

export async function convidarDeNovo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const { convite } = await api.convidar(txt(fd, 'id')!);
    refresh();
    return { ok: `Novo código: ${convite.codigo} (vale até ${new Date(convite.expiraEm).toLocaleDateString('pt-BR')}). O anterior deixou de valer.` };
  });
}

// --- Segurança e acesso (backlog 16, 17, 18, 20, 22) ------------------------------

export async function preparar2fa(): Promise<{ segredo: string; url: string } | { erro: string }> {
  try {
    return await api.preparar2fa();
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível gerar o código.' };
  }
}

export async function confirmar2fa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.confirmar2fa(txt(fd, 'codigo') ?? '');
    refresh();
    return { ok: 'Verificação em duas etapas ligada. A partir de agora o login pede o código do aplicativo.' };
  });
}

export async function desligar2fa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligar2fa(txt(fd, 'codigo') ?? '');
    refresh();
    return { ok: 'Verificação em duas etapas desligada.' };
  });
}

export async function desligar2faDe(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligar2faDe(txt(fd, 'id')!);
    refresh();
    return { ok: 'Desligada. No próximo login, a pessoa entra só com a senha e pode ligar de novo.' };
  });
}

export async function encerrarSessoes(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.encerrarSessoes();
    await guardarSessao(r.token);
    return { ok: 'Pronto: as sessões nos outros computadores foram encerradas. Este continua conectado.' };
  });
}

export async function encerrarSessoesDe(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.encerrarSessoesDe(txt(fd, 'id')!);
    return { ok: 'Sessões encerradas. A pessoa precisa entrar de novo.' };
  });
}

export async function salvarPolitica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarPolitica({
      senhaMinima: txt(fd, 'senhaMinima'), senhaVariada: fd.get('senhaVariada') === 'on',
      senhaValidadeDias: txt(fd, 'senhaValidadeDias') ?? '', exigir2fa: fd.get('exigir2fa') === 'on',
      inatividadeMinutos: txt(fd, 'inatividadeMinutos') ?? '', acessoExterno: txt(fd, 'acessoExterno'),
    });
    refresh();
    return { ok: 'Política salva.' };
  });
}

export async function salvarPermissoes(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarPermissoes(fd.getAll('permitida').filter((x): x is string => typeof x === 'string'));
    refresh();
    return { ok: 'Permissões salvas. Valem a partir da próxima ação de cada pessoa.' };
  });
}

// --- Registro de erros (backlog 9) -----------------------------------------------------

/** Erro de tela: vai para o registro da API (pasta de registros do app). Nunca lança. */
export async function registrarErro(dados: { mensagem: string; url: string; digest?: string; pilha?: string }) {
  try {
    await registrarErroNaApi(dados);
  } catch {
    // sem API não há onde registrar; a tela de erro continua aparecendo
  }
}

// --- Tour de primeiro uso (backlog 100) ------------------------------------------------

export async function concluirTour() {
  try { await api.marcarTour(false); } catch { /* sem API: volta a aparecer na próxima vez */ }
}

export async function refazerTour() {
  try { await api.marcarTour(true); } catch { /* idem */ }
  refresh();
}

// --- Sessões por aparelho e chaves de segurança (backlog 135 e 139) ------------------------------

export async function encerrarSessao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.encerrarSessao(txt(fd, 'id')!);
    refresh();
    return { ok: 'Sessão encerrada: quem estiver lá precisa entrar de novo.' };
  });
}

/** Desafio para cadastrar uma chave (o navegador cria a chave em seguida). */
export async function opcoesCadastroChave(): Promise<{ opcoes?: object; erro?: string }> {
  try {
    return { opcoes: await api.opcoesChave(await origemNavegador()) };
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível começar o cadastro da chave.' };
  }
}

export async function cadastrarChave(resposta: unknown, nome: string): Promise<{ ok?: string; erro?: string }> {
  try {
    const r = await api.cadastrarChave(resposta, nome);
    refresh();
    return { ok: `Chave "${r.nome}" cadastrada. No próximo login, use-a no lugar do código.` };
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível cadastrar a chave.' };
  }
}

export async function removerChave(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.removerChave(txt(fd, 'id')!);
    refresh();
    return { ok: 'Chave removida.' };
  });
}
