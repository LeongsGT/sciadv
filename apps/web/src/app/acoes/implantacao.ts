'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, apiPublica, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Lançamento e implantação (backlog 201 a 210) ---------------------------------------------

export async function marcarImplantacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const situacao = txt(fd, 'situacao');
    await api.marcarImplantacao({ chave: txt(fd, 'chave')!, situacao, observacao: txt(fd, 'observacao') });
    refresh();
    return { ok: situacao ? 'Marcado.' : 'Marca desfeita.' };
  });
}

export async function apagarDemonstracao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.apagarDemonstracao(txt(fd, 'confirmacao') ?? '');
    refresh();
    return { ok: r.linhas ? `Demonstração apagada (${r.linhas.toLocaleString('pt-BR')} registros).` : 'A demonstração já tinha sido apagada.' };
  });
}

export async function aceitarTermos(_: Estado, fd: FormData): Promise<Estado> {
  const r = await tentar(async () => {
    if (fd.get('li') !== 'on') return { erro: 'Marque que leu e concorda para continuar.' };
    await api.aceitarTermos(txt(fd, 'versao') ?? '');
  });
  if (r?.erro) return r;
  // O menu lateral fica montado entre uma tela e outra e guarda o "termos pendentes" da primeira
  // vez que foi desenhado. Sem redesenhá-lo aqui, ele continua achando que falta aceitar e manda
  // de volta para os termos a cada clique — foi o que travou o escritório recém-criado.
  refresh();
  redirect('/');
}

export async function dispensarNovidades(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novidadesVista(txt(fd, 'versao') ?? '');
    refresh();
  });
}

// Computador novo (203): restaurar a cópia externa antes de existir escritório. Sem sessão.

type Copias = { erro?: string; destino?: string; copias?: { nome: string; tamanho: number; em: string }[] };

const destinoDe = (fd: FormData) => ({
  tipo: txt(fd, 'tipo'), pasta: txt(fd, 'pasta'), endpoint: txt(fd, 'endpoint'), regiao: txt(fd, 'regiao'), bucket: txt(fd, 'bucket'),
  prefixo: txt(fd, 'prefixo'), chaveAcesso: txt(fd, 'chaveAcesso'), segredo: txt(fd, 'segredo'), senha: txt(fd, 'senha'),
});

export async function buscarCopiasNovas(fd: FormData): Promise<Copias> {
  try {
    return await apiPublica.copiasNovas(destinoDe(fd));
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function trazerCopiaNova(fd: FormData): Promise<{ erro?: string; ok?: boolean }> {
  try {
    await apiPublica.trazerNova({ ...destinoDe(fd), nome: txt(fd, 'nome'), confirmacao: txt(fd, 'confirmacao') });
    return { ok: true };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function situacaoTrazerNova() {
  return apiPublica.trazerNovaSituacao().catch(() => null);
}
