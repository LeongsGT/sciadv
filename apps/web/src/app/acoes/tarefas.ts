'use server';

import { refresh } from 'next/cache';
import { api, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Tarefas -------------------------------------------------------------------

export async function criarTarefa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarTarefa({
      titulo: txt(fd, 'titulo'), descricao: txt(fd, 'descricao'), processoId: txt(fd, 'processoId'),
      responsavelId: txt(fd, 'responsavelId'), revisorId: txt(fd, 'revisorId'),
      dataInterna: txt(fd, 'dataInterna'), prioridade: txt(fd, 'prioridade'),
      recorrencia: txt(fd, 'recorrencia'), recorrenciaAte: txt(fd, 'recorrenciaAte'),
    });
    refresh();
    return { ok: 'Tarefa criada.' };
  });
}

export async function editarTarefa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, string | null> = {};
    for (const campo of ['status', 'responsavelId', 'revisorId', 'prioridade'] as const) {
      if (fd.has(campo)) corpo[campo] = txt(fd, campo) ?? null;
    }
    await api.editarTarefa(txt(fd, 'id')!, corpo);
    refresh();
    return null;
  });
}

// --- Tarefas: detalhe, checklist, comentários, quadro ----------------------------

export async function carregarTarefa(id: string) {
  try {
    return await api.tarefa(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
}

/** Edição livre da tarefa (quadro e painel de detalhe): devolve erro em texto ou null. */
export async function atualizarTarefa(id: string, corpo: Record<string, unknown>): Promise<string | null> {
  try {
    await api.editarTarefa(id, corpo);
    refresh();
    return null;
  } catch (erro) {
    if (erro instanceof ErroApi) return erro.message;
    throw erro;
  }
}

export async function comentarTarefa(id: string, corpo: string): Promise<string | null> {
  try {
    await api.comentarTarefa(id, corpo);
    return null;
  } catch (erro) {
    if (erro instanceof ErroApi) return erro.message;
    throw erro;
  }
}
