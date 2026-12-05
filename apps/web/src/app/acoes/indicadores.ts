'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Indicadores e relatórios, terceira rodada (backlog 261 a 270) --------------------------------

export async function salvarRelatorioPeriodico(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirRelatorioPeriodico(txt(fd, 'pessoaId')!, {
      frequencia: txt(fd, 'frequencia'), email: txt(fd, 'email'), comRiscos: fd.get('comRiscos') === 'on', ativo: fd.get('ativo') === 'on',
    });
    refresh();
    return { ok: 'Relatório periódico salvo.' };
  });
}

export async function enviarRelatorioPeriodico(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.enviarRelatorioPeriodico(txt(fd, 'pessoaId')!);
    refresh();
    return { ok: 'Enviado ao cliente, com a planilha.' };
  });
}

export async function enviarResumoSemanal(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarResumoSemanal();
    return r.enviado ? { ok: 'Enviado para o seu e-mail.' } : { ok: 'Nada a resumir nesta semana: nenhum e-mail enviado.' };
  });
}

export async function salvarRelatorio(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarRelatorio({
      nome: txt(fd, 'nome'), frequencia: txt(fd, 'frequencia'),
      filtros: { clienteId: txt(fd, 'clienteId'), status: txt(fd, 'status'), responsavelId: txt(fd, 'responsavelId') },
      destinatarios: fd.getAll('destinatarios').filter((v): v is string => typeof v === 'string' && v !== ''),
    });
    refresh();
    return { ok: 'Relatório salvo.' };
  });
}

export async function apagarRelatorioSalvo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarRelatorioSalvo(txt(fd, 'id')!);
    refresh();
    return { ok: 'Relatório apagado.' };
  });
}

export async function enviarRelatorioSalvo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarRelatorioSalvo(txt(fd, 'id')!);
    refresh();
    return r.enviados ? { ok: `Enviado a ${r.enviados} pessoa(s).` } : { erro: 'Não foi enviado: confira o e-mail do escritório em Configurações.' };
  });
}
