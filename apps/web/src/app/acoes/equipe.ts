'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Sugestões (backlog 110) ---------------------------------------------------------------------------

export async function enviarSugestao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarSugestao({ tipo: txt(fd, 'tipo'), texto: txt(fd, 'texto'), tela: txt(fd, 'tela'), anexarDiagnostico: fd.get('anexarDiagnostico') === 'on', navegador: txt(fd, 'navegador') });
    refresh();
    if (r.codigo) {
      return { ok: r.encaminhar
        ? `Pedido de ajuda ${r.codigo} enviado ao suporte. A resposta aparece aqui e no sino; guarde o código se for falar com o suporte.`
        : `Pedido de ajuda ${r.codigo} registrado. Este servidor não tem suporte configurado: o sócio do escritório vê o pedido.` };
    }
    return { ok: r.encaminhar ? 'Obrigado! Sua mensagem segue para o suporte, e o sócio do escritório também vê.' : 'Obrigado! O sócio do escritório vê a sua mensagem.' };
  });
}

export async function marcarSugestaoResolvida(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.sugestaoResolvida(txt(fd, 'id')!);
    refresh();
    return { ok: 'Marcada como resolvida.' };
  });
}

export async function conferirCapturaAgora(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.conferirCaptura();
    refresh();
    return r.djenFaltando || r.datajudFaltando
      ? { erro: `Faltava: ${r.djenFaltando} publicação(ões) do DJEN e ${r.datajudFaltando} movimento(s) do DataJud. A captura foi refeita.` }
      : { ok: 'Conferido: nada faltando.' };
  });
}

// --- Equipe e gestão (backlog 191 a 200) --------------------------------------------------------------

export async function novaAusencia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novaAusencia({ usuarioId: txt(fd, 'usuarioId'), inicio: txt(fd, 'inicio'), fim: txt(fd, 'fim'), motivo: txt(fd, 'motivo'), substitutoId: txt(fd, 'substitutoId'), observacao: txt(fd, 'observacao') });
    refresh();
    return { ok: 'Ausência registrada. Prazos e tarefas novos vão para o substituto.' };
  });
}

export async function cancelarAusencia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarAusencia(txt(fd, 'id')!);
    refresh();
    return { ok: 'Ausência cancelada.' };
  });
}

export async function redistribuirAusencia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.redistribuir(txt(fd, 'id')!, { paraId: txt(fd, 'paraId'), prazos: fd.getAll('prazos').map(String), tarefas: fd.getAll('tarefas').map(String) });
    refresh();
    return { ok: `${r.prazos} prazo(s) e ${r.tarefas} tarefa(s) passados adiante.` };
  });
}

export async function marcarPasso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.marcarPasso(txt(fd, 'passo')!, fd.get('desfazer') === 'sim');
    refresh();
    return { ok: fd.get('desfazer') === 'sim' ? 'Desmarcado.' : 'Feito!' };
  });
}

export async function novoCanalChat(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novoCanalChat({ tipo: txt(fd, 'tipo'), nome: txt(fd, 'nome'), url: txt(fd, 'url'), niveis: fd.getAll('niveis').map(String).join(',') });
    refresh();
    return { ok: 'Canal ligado. Use "Testar" para conferir.' };
  });
}

export async function testarCanalChat(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.testarCanalChat(txt(fd, 'id')!);
    return { ok: 'Mensagem de teste enviada.' };
  });
}

export async function apagarCanalChat(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarCanalChat(txt(fd, 'id')!);
    refresh();
    return { ok: 'Canal removido.' };
  });
}

export async function novaChaveApi(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.novaChaveApi({ nome: txt(fd, 'nome') ?? '', escrita: fd.get('escrita') === 'on' });
    refresh();
    return { ok: `Copie agora (ela não aparece de novo): ${r.chave}` };
  });
}

export async function revogarChaveApi(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.revogarChaveApi(txt(fd, 'id')!);
    refresh();
    return { ok: 'Chave revogada.' };
  });
}

export async function novaFilial(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novaFilial({ nome: txt(fd, 'nome'), cnpj: txt(fd, 'cnpj'), administrador: txt(fd, 'administrador'), email: txt(fd, 'email'), senha: fd.get('senha') });
    refresh();
    return { ok: 'Filial criada. Quem administra entra com o e-mail e a senha informados.' };
  });
}

/** Importação de outros sistemas: sem "confirmar" mostra a prévia; com, grava as linhas válidas. */
export async function importarOutros(_: unknown, fd: FormData) {
  const arquivo = fd.get('arquivo');
  if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Escolha o arquivo.' };
  try {
    const r = await api.importarOutros({
      tipo: txt(fd, 'tipo') ?? 'processos',
      sistemaOrigem: txt(fd, 'sistemaOrigem') ?? 'outro',
      coexistencia: fd.get('coexistencia') === 'sim',
      arquivoNome: arquivo.name,
      arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
      confirmar: fd.get('confirmar') === 'sim',
    });
    if (r.importadas) refresh();
    return { resultado: r };
  } catch (erro) {
    return { erro: erro instanceof Error ? erro.message : 'Não foi possível importar.' };
  }
}

/** Conversa interna (backlog 349): nova mensagem no fio, respondendo ou não a uma anterior. */
export async function escreverConversa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo = txt(fd, 'corpo');
    if (!corpo) return { erro: 'Escreva a mensagem.' };
    await api.escreverConversa(txt(fd, 'tipo')!, txt(fd, 'id')!, { corpo, respondendoA: txt(fd, 'respondendoA') ?? undefined });
    refresh();
    return { ok: 'Mensagem enviada.' };
  });
}

// --- Onboarding do novo colaborador (backlog 356) -------------------------------------------------

export async function alternarAcessoOnboarding(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.liberarAcesso(txt(fd, 'usuarioId')!, txt(fd, 'item')!, txt(fd, 'liberar') === 'sim');
    refresh();
    return { ok: 'Acesso atualizado.' };
  });
}

export async function definirPrimeiroCaso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const processoId = txt(fd, 'processoId');
    const mentorId = txt(fd, 'mentorId');
    if (!processoId || !mentorId) return { erro: 'Escolha o processo e quem acompanha.' };
    await api.definirPrimeiroCaso(txt(fd, 'usuarioId')!, { processoId, mentorId });
    refresh();
    return { ok: 'Primeiro caso definido. Quem acompanha recebeu um alerta.' };
  });
}

export async function concluirPrimeiroCaso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.concluirPrimeiroCaso(txt(fd, 'usuarioId')!, txt(fd, 'nota') ?? undefined);
    refresh();
    return { ok: 'Primeiro caso confirmado.' };
  });
}
