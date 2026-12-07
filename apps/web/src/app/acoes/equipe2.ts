'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Produtividade e gestão da equipe (backlog 341 a 360).

export async function salvarTipoTarefa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarTipoTarefa({
      id: txt(fd, 'id'), nome: txt(fd, 'nome'), pontos: Number(txt(fd, 'pontos') ?? 0),
      minutosTipicos: txt(fd, 'minutosTipicos') ?? '', ativo: fd.get('ativo') !== 'nao',
    });
    refresh();
    return { ok: 'Peso guardado. Ele vale para as tarefas novas; o que já foi feito não muda.' };
  });
}

export async function apagarTipoTarefa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.apagarTipoTarefa(txt(fd, 'id')!);
    refresh();
    return { ok: r.desligado ? 'Tipo já usado: foi desligado, para o histórico continuar fazendo sentido.' : 'Tipo apagado.' };
  });
}

export async function salvarMetaPontos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarMeta({ mes: txt(fd, 'mes')!, pontos: Number(txt(fd, 'pontos') ?? 0), usuarioId: txt(fd, 'usuarioId') });
    refresh();
    return { ok: 'Meta guardada.' };
  });
}

export async function salvarConfigEquipe(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigEquipe({
      pontosPorDia: Number(txt(fd, 'pontosPorDia') ?? 40),
      maxProcessos: txt(fd, 'maxProcessos') ?? '',
      horasSemana: Number(txt(fd, 'horasSemana') ?? 44),
      exigirAceite: fd.get('exigirAceite') === 'on',
      aceiteHoras: Number(txt(fd, 'aceiteHoras') ?? 24),
    });
    refresh();
    return { ok: 'Combinado guardado.' };
  });
}

export async function salvarPessoaEquipe(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarPessoaEquipe(txt(fd, 'id')!, {
      pontosPorDia: txt(fd, 'pontosPorDia') ?? null,
      maxProcessos: txt(fd, 'maxProcessos') ?? null,
      horasSemana: txt(fd, 'horasSemana') ?? null,
      saidaEm: txt(fd, 'saidaEm') ?? null,
    });
    refresh();
    return { ok: 'Pessoa atualizada.' };
  });
}

export async function calcularBonus(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.calcularBonus({
      inicio: txt(fd, 'inicio'), fim: txt(fd, 'fim'), totalReais: txt(fd, 'totalReais') ?? '0',
      pesoPontos: Number(txt(fd, 'pesoPontos') ?? 0.7), pesoPrazos: Number(txt(fd, 'pesoPrazos') ?? 0.3),
      observacao: txt(fd, 'observacao'), fechar: fd.get('fechar') === 'sim',
    });
    refresh();
    const resumo = r.itens.map((i) => `${i.nome}: ${(i.valorCentavos / 100).toFixed(2)}`).join(' · ');
    return { ok: r.simulacao ? `Simulação: ${resumo}` : `Bônus fechado. ${resumo}` };
  });
}

export async function entrarEmFoco(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.entrarEmFoco({ minutos: Number(txt(fd, 'minutos') ?? 60), motivo: txt(fd, 'motivo') });
    refresh();
    return { ok: `${r.minutos} minutos de foco. ${r.aviso}` };
  });
}

export async function sairDoFoco(): Promise<Estado> {
  return tentar(async () => {
    await api.sairDoFoco();
    refresh();
    return { ok: 'Foco encerrado.' };
  });
}

export async function salvarArtigo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarArtigo({
      id: txt(fd, 'id'), titulo: txt(fd, 'titulo'), texto: txt(fd, 'texto'), tela: txt(fd, 'tela'),
      etiquetas: (txt(fd, 'etiquetas') ?? '').split(',').map((t) => t.trim()).filter(Boolean),
    });
    refresh();
    return { ok: 'Artigo guardado.' };
  });
}

export async function apagarArtigo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarArtigo(txt(fd, 'id')!);
    refresh();
    return { ok: 'Artigo apagado.' };
  });
}

export async function avaliarPessoa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.avaliar({
      usuarioId: txt(fd, 'usuarioId'), inicio: txt(fd, 'inicio'), fim: txt(fd, 'fim'),
      nota: txt(fd, 'nota') ?? '', pontosFortes: txt(fd, 'pontosFortes'), aMelhorar: txt(fd, 'aMelhorar'), combinado: txt(fd, 'combinado'),
    });
    refresh();
    return { ok: 'Avaliação guardada. A pessoa foi avisada para ler e comentar.' };
  });
}

export async function marcarAvaliacaoVista(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.marcarAvaliacaoVista(txt(fd, 'id')!);
    refresh();
    return { ok: 'Marcada como lida.' };
  });
}

export async function transferirCarteira(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.transferirCarteira(txt(fd, 'id')!, txt(fd, 'paraId')!);
    refresh();
    return { ok: `${r.processos} processo(s), ${r.prazos} prazo(s) e ${r.tarefas} tarefa(s) passaram para a outra pessoa.` };
  });
}

export async function aceitarTarefa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.aceitarTarefa(txt(fd, 'id')!);
    refresh();
    return { ok: 'Tarefa aceita.' };
  });
}

export async function devolverDelegacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.devolverDelegacao(txt(fd, 'id')!, txt(fd, 'motivo') ?? '');
    refresh();
    return { ok: 'Devolvida a quem delegou, com o seu motivo.' };
  });
}
