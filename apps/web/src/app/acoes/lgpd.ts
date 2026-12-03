'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- LGPD (backlog 131 e 132) --------------------------------------------------------------

export async function registrarSolicitacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const s = await api.registrarSolicitacao({
      tipo: txt(fd, 'tipo'), pessoaId: txt(fd, 'pessoaId'), titular: txt(fd, 'titular'),
      descricao: txt(fd, 'descricao'), canal: txt(fd, 'canal'), recebidaEm: txt(fd, 'recebidaEm'),
    });
    refresh();
    return { ok: `Pedido registrado. Prazo para responder: ${s.prazo.split('-').reverse().join('/')}.` };
  });
}

export async function responderSolicitacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.responderSolicitacao(txt(fd, 'id')!, { status: txt(fd, 'status'), resposta: txt(fd, 'resposta') });
    refresh();
    return { ok: 'Resposta registrada.' };
  });
}

export async function eliminarTitular(_: Estado, fd: FormData): Promise<Estado> {
  if (txt(fd, 'confirmacao')?.toUpperCase() !== 'ELIMINAR') return { erro: 'Digite ELIMINAR para confirmar.' };
  return tentar(async () => {
    const r = await api.eliminarTitular(txt(fd, 'id')!, { confirmacao: 'ELIMINAR', solicitacaoId: txt(fd, 'solicitacaoId') });
    refresh();
    return r.pendencias.length
      ? { erro: `Dados eliminados, com pendências nas cópias: ${r.pendencias.join('; ')}` }
      : { ok: `Dados eliminados (${r.documentos} documento(s) apagados da pasta, do backup, do S3 e da cópia externa).` };
  });
}

export async function configurarGuarda(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.configurarGuarda({ anos: txt(fd, 'anos') ?? 'nunca', marcaDagua: fd.get('marcaDagua') === 'on' });
    refresh();
    return { ok: r.anos ? `Guarda de ${r.anos} anos depois do encerramento.` : 'Sem prazo de guarda: nada é sugerido para eliminar.' };
  });
}

export async function eliminarGuarda(_: Estado, fd: FormData): Promise<Estado> {
  if (txt(fd, 'confirmacao')?.toUpperCase() !== 'ELIMINAR') return { erro: 'Digite ELIMINAR para confirmar.' };
  const processos = fd.getAll('processos').filter((x): x is string => typeof x === 'string');
  if (!processos.length) return { erro: 'Marque os processos.' };
  return tentar(async () => {
    const r = await api.eliminarGuarda(processos, 'ELIMINAR');
    refresh();
    return { ok: `${r.documentos} documento(s) de ${r.processos} processo(s) eliminado(s).${r.pendencias.length ? ` Pendências: ${r.pendencias.join('; ')}` : ''}` };
  });
}
