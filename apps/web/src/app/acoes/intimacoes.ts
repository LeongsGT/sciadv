'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Intimações ----------------------------------------------------------------

export async function triarIntimacao(_: Estado, fd: FormData): Promise<Estado> {
  const acao = txt(fd, 'acao');
  const r = await tentar(async () => {
    await api.triarIntimacao(txt(fd, 'id')!, { acao, processoId: txt(fd, 'processoId') });
  });
  if (r?.erro) return r;
  if (acao === 'vinculada') {
    refresh();
    return { ok: 'Intimação vinculada ao processo.' };
  }
  redirect('/intimacoes');
}

// --- OABs e captura do DJEN ----------------------------------------------------

export async function criarOab(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarOab({ numero: txt(fd, 'numero'), uf: txt(fd, 'uf'), nomeAdvogado: txt(fd, 'nomeAdvogado'), usuarioId: txt(fd, 'usuarioId') });
    refresh();
    return { ok: 'OAB cadastrada. Use "Buscar agora" para trazer as publicações dos últimos 30 dias.' };
  });
}

export async function editarOab(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarOab(txt(fd, 'id')!, { monitorar: fd.get('monitorar') === 'true' });
    refresh();
    return null;
  });
}

export async function atualizarAndamentos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.atualizarAndamentos(txt(fd, 'id')!);
    refresh();
    return r.mensagem.startsWith('Falha') ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}

export async function capturarOab(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.capturarOab(txt(fd, 'id')!);
    refresh();
    return r.mensagem.startsWith('Falha') ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}

// --- Intimações: nomes monitorados, lote, audiência ------------------------------

export async function criarNomeMonitorado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarNomeMonitorado({ tipo: txt(fd, 'tipo'), nome: txt(fd, 'nome') });
    refresh();
    return { ok: 'Nome cadastrado. Use "Buscar agora" para trazer as publicações dos últimos 30 dias.' };
  });
}

export async function editarNomeMonitorado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarNomeMonitorado(txt(fd, 'id')!, fd.get('monitorar') === 'true');
    refresh();
    return null;
  });
}

export async function excluirNomeMonitorado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirNomeMonitorado(txt(fd, 'id')!);
    refresh();
    return { ok: 'Nome removido.' };
  });
}

export async function capturarNome(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.capturarNome(txt(fd, 'id')!);
    refresh();
    return r.mensagem.startsWith('Falha') ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}

/** Triagem em lote: devolve a mensagem para a barra de seleção. */
export async function triarLote(ids: string[], acao: 'ciencia' | 'nao_e_do_escritorio'): Promise<Estado> {
  return tentar(async () => {
    const r = await api.triarLote(ids, acao);
    refresh();
    return { ok: `${r.triadas} intimação(ões) arquivada(s).` };
  });
}

export async function agendarAudiencia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.agendarAudiencia(txt(fd, 'id')!, {
      titulo: txt(fd, 'titulo'), data: txt(fd, 'data'), horaInicio: txt(fd, 'horaInicio'), modalidade: txt(fd, 'modalidade'), linkSala: txt(fd, 'linkSala'),
    });
    refresh();
    return { ok: 'Audiência na agenda; a intimação foi dada por triada.' };
  });
}

/** "Sugerir com a IA" (backlog 141): o assistente lê o teor e o inteiro teor e preenche prazo e tarefa. */
export async function sugerirComIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.sugestaoIa(txt(fd, 'id')!);
    refresh();
    return { ok: 'Sugestão pronta: confira o prazo e a tarefa abaixo.' };
  });
}
