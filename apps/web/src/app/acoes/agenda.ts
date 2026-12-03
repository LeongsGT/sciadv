'use server';

import { refresh } from 'next/cache';
import { api, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Agenda --------------------------------------------------------------------

const corpoEvento = (fd: FormData) => ({
  tipo: txt(fd, 'tipo'), titulo: txt(fd, 'titulo'), data: txt(fd, 'data'),
  horaInicio: txt(fd, 'horaInicio'), horaFim: txt(fd, 'horaFim'), modalidade: txt(fd, 'modalidade'),
  linkSala: txt(fd, 'linkSala'), endereco: txt(fd, 'endereco'), observacoes: txt(fd, 'observacoes'),
  processoId: txt(fd, 'processoId'), salaId: txt(fd, 'salaId'),
  recorrencia: txt(fd, 'recorrencia'), repetirAte: txt(fd, 'repetirAte'), escopo: txt(fd, 'escopo'),
  participantes: fd.getAll('participantes').filter((v): v is string => typeof v === 'string' && v !== ''),
});

/** Cria ou, com "id" no formulário, edita o compromisso. */
export async function criarEvento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id');
    if (id) {
      const r = await api.editarEvento(id, corpoEvento(fd));
      refresh();
      return { ok: r.alterados > 1 ? `${r.alterados} compromissos da série atualizados.` : 'Compromisso atualizado.' };
    }
    const r = await api.criarEvento(corpoEvento(fd));
    refresh();
    return { ok: r.ocorrencias > 1 ? `${r.ocorrencias} compromissos agendados (série).` : 'Compromisso agendado.' };
  });
}

export async function cancelarEvento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.cancelarEvento(txt(fd, 'id')!, txt(fd, 'escopo'));
    refresh();
    return { ok: r.cancelados > 1 ? `${r.cancelados} compromissos cancelados.` : 'Compromisso cancelado.' };
  });
}

// --- Agenda: salas, assinatura iCal e timesheet (backlog 65, 71, 73, 74, 85) ---------

export async function criarSala(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarSala({ nome: txt(fd, 'nome'), capacidade: txt(fd, 'capacidade') ?? '' });
    refresh();
    return { ok: 'Sala cadastrada.' };
  });
}

export async function editarSala(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarSala(txt(fd, 'id')!, { ativa: fd.get('ativa') === 'true' });
    refresh();
    return null;
  });
}

export async function gerarAssinaturaAgenda(): Promise<Estado & { token?: string }> {
  try {
    const r = await api.gerarAssinatura();
    return { ok: 'Link gerado.', token: r.token };
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível gerar o link.' };
  }
}

export async function desligarAssinaturaAgenda(): Promise<Estado> {
  return tentar(async () => {
    await api.apagarAssinatura();
    refresh();
    return { ok: 'Link desligado. Quem tinha o endereço não recebe mais a agenda.' };
  });
}

export async function iniciarCronometro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.iniciarCronometro({ tarefaId: txt(fd, 'tarefaId'), processoId: txt(fd, 'processoId'), descricao: txt(fd, 'descricao') });
    refresh();
    return { ok: r.parado ? `Cronômetro ligado. O anterior foi parado com ${r.parado.minutos} min.` : 'Cronômetro ligado.' };
  });
}

export async function pararCronometro(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.pararCronometro();
    refresh();
    return { ok: `Parado: ${r.minutos} min lançados.` };
  });
}

export async function lancarHoras(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.lancarHoras({
      data: txt(fd, 'data'), tempo: txt(fd, 'tempo'), processoId: txt(fd, 'processoId'), descricao: txt(fd, 'descricao'),
      faturavel: fd.get('faturavel') === 'on',
    });
    refresh();
    return { ok: 'Horas lançadas.' };
  });
}

export async function excluirApontamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirApontamento(txt(fd, 'id')!);
    refresh();
    return null;
  });
}
