'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Integrações: agenda do Google/Outlook e diários fora do DJEN (backlog 71 e 45) --------

export async function ligarAgendaExterna(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.ligarAgendaExterna({ provedor: txt(fd, 'provedor'), url: txt(fd, 'url'), nome: txt(fd, 'nome') });
    refresh();
    return { ok: `Agenda ligada: ${r.eventos} compromisso(s) trazido(s). Ela é lida de novo a cada 30 minutos.` };
  });
}

export async function sincronizarAgendaExterna(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.sincronizarAgendaExterna(txt(fd, 'id')!);
    refresh();
    return { ok: `Atualizada: ${r.eventos} compromisso(s).` };
  });
}

export async function desligarAgendaExterna(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligarAgendaExterna(txt(fd, 'id')!);
    refresh();
    return { ok: 'Agenda desligada. Os compromissos dela saíram do SciAdv.' };
  });
}

export async function criarDiario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarDiario({ nome: txt(fd, 'nome'), tribunalSigla: txt(fd, 'tribunalSigla'), urlModelo: txt(fd, 'urlModelo') });
    refresh();
    return { ok: r.exemplo ? `Diário cadastrado. Endereço da edição de hoje: ${r.exemplo}` : 'Diário cadastrado. Envie o PDF de cada edição.' };
  });
}

export async function mudarDiario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    if (fd.get('apagar') === 'sim') {
      await api.apagarDiario(id);
      refresh();
      return { ok: 'Diário removido. As intimações que ele trouxe continuam na Central.' };
    }
    await api.editarDiario(id, { ativo: fd.get('ativo') === 'sim' });
    refresh();
    return { ok: fd.get('ativo') === 'sim' ? 'Leitura automática ligada.' : 'Leitura automática pausada.' };
  });
}

export async function lerDiario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('arquivo');
    const r = arquivo instanceof File && arquivo.size > 0
      ? await api.enviarDiario(txt(fd, 'id')!, txt(fd, 'data') ?? '', Buffer.from(await arquivo.arrayBuffer()).toString('base64'))
      : await api.lerDiario(txt(fd, 'id')!, txt(fd, 'data'));
    refresh();
    return r.status === 'erro' ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}
