'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Ações de servidor, TI e operação corporativa (backlog 480 a 488).

export async function salvarCopiaSecundariaAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarCopiaSecundaria({
      ativa: fd.get('ativa') === 'sim',
      provedor: txt(fd, 'provedor') ?? 's3',
      destino: txt(fd, 'destino') ?? '',
      retencaoDias: Number(txt(fd, 'retencaoDias') ?? '30'),
      rodizioComPrimaria: fd.get('rodizioComPrimaria') === 'sim',
      credencial: txt(fd, 'credencial'),
    });
    refresh();
    return { ok: 'Configuração da segunda cópia externa salva.' };
  });
}

export async function marcarPassoTrocaAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const passo = Number(txt(fd, 'passo') ?? '0');
    const concluido = fd.get('concluido') !== 'nao';
    await api.marcarPassoTroca(passo, concluido, txt(fd, 'observacao'));
    refresh();
    return { ok: `Passo ${passo} atualizado.` };
  });
}

export async function autorizarSuporteAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const motivo = txt(fd, 'motivo') ?? '';
    const duracaoMin = Number(txt(fd, 'duracaoMin') ?? '60');
    const r = await api.autorizarSuporte(motivo, duracaoMin);
    refresh();
    return { ok: `Código temporário gerado (exibido uma única vez): ${r.codigo} · válido por ${r.duracaoMin} min.` };
  });
}

export async function revogarSuporteAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.revogarSuporte(txt(fd, 'id') ?? '');
    refresh();
    return { ok: 'Autorização de suporte remoto revogada.' };
  });
}

export async function salvarJanelaAtualizacaoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const dias = fd.getAll('diasSemana').map(Number).filter((n) => Number.isInteger(n));
    await api.salvarJanelaAtualizacao({
      ativa: fd.get('ativa') === 'sim',
      diasSemana: dias.length > 0 ? dias : [6, 7],
      horaInicio: txt(fd, 'horaInicio') ?? '20:00',
      horaFim: txt(fd, 'horaFim') ?? '06:00',
      avisarEquipeAntesMin: Number(txt(fd, 'avisarEquipeAntesMin') ?? '30'),
    });
    refresh();
    return { ok: 'Janela de atualização salva.' };
  });
}
