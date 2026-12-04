'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Prazos e intimações, terceira rodada (backlog 231 a 240) -------------------------------------

const br = (d: string) => d.split('-').reverse().join('/');

export async function criarPrescricao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarPrescricao({
      processoId: txt(fd, 'processoId'), pessoaId: txt(fd, 'pessoaId'), natureza: txt(fd, 'natureza'), descricao: txt(fd, 'descricao'),
      fundamento: txt(fd, 'fundamento'), marcoInicial: txt(fd, 'marcoInicial'), anos: txt(fd, 'anos'), meses: txt(fd, 'meses'), dias: txt(fd, 'dias'),
      interrupcao: txt(fd, 'interrupcao'), responsavelId: txt(fd, 'responsavelId'),
    });
    refresh();
    return { ok: `Cadastrada. Vence em ${br(r.vencimento)}.${r.avisos.length ? ` ${r.avisos.join(' ')}` : ''}` };
  });
}

export async function registrarInterrupcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = {};
    if (txt(fd, 'interrupcao')) corpo.interrupcao = txt(fd, 'interrupcao');
    if (txt(fd, 'suspensaoInicio')) {
      const atuais = JSON.parse(txt(fd, 'suspensoes') ?? '[]') as unknown[];
      corpo.suspensoes = [...atuais, { inicio: txt(fd, 'suspensaoInicio'), fim: txt(fd, 'suspensaoFim'), motivo: txt(fd, 'suspensaoMotivo') }];
    }
    if (!Object.keys(corpo).length) return { erro: 'Informe a interrupção ou o período suspenso.' };
    const r = await api.editarPrescricao(txt(fd, 'id')!, corpo);
    refresh();
    return { ok: `Recalculado: vence em ${br(r.vencimento)}.${r.avisos.length ? ` ${r.avisos.join(' ')}` : ''}` };
  });
}

export async function resolverPrescricao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.resolverPrescricao(txt(fd, 'id')!, txt(fd, 'resolucao') ?? '');
    refresh();
    return { ok: 'Marcada como resolvida.' };
  });
}

export async function marcarRevisaoCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.marcarRevisaoCalendario(Number(txt(fd, 'ano')), txt(fd, 'observacao'));
    refresh();
    return { ok: 'Calendário marcado como conferido.' };
  });
}

export async function importarArquivoCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const f = fd.get('arquivo');
    if (!(f instanceof File) || !f.size) return { erro: 'Escolha o arquivo exportado pelo SciAdv.' };
    if (f.size > 2_000_000) return { erro: 'Arquivo grande demais.' };
    let conteudo: unknown;
    try { conteudo = JSON.parse(await f.text()); } catch { return { erro: 'O arquivo não é um calendário exportado pelo SciAdv.' }; }
    const r = await api.importarCalendarioArquivo(conteudo);
    refresh();
    const mudou = r.recalculados.filter((x) => x.mudou).length;
    return { ok: `${r.novos} evento(s) novo(s)${r.ignorados.length ? `; ${r.ignorados.length} com problema (${r.ignorados.slice(0, 2).join('; ')})` : ''}${mudou ? `; ${mudou} prazo(s) mudaram de data` : ''}.` };
  });
}

export async function exigirConferenciaDupla(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.exigirConferenciaDupla(txt(fd, 'id')!, txt(fd, 'dupla') !== 'nao');
    refresh();
    return { ok: 'Conferência ajustada.' };
  });
}

export async function registrarIntimacaoPortal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.registrarIntimacaoPortal({
      processoId: txt(fd, 'processoId'), sistema: txt(fd, 'sistema'), envio: txt(fd, 'envio'), consulta: txt(fd, 'consulta'), teor: txt(fd, 'teor'),
    });
    refresh();
    return { ok: `Na caixa de intimações. Ciência ${r.motivo === 'consulta' ? 'na consulta' : 'automática'} em ${br(r.ciencia)}.` };
  });
}

export async function registrarConsultaPortal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.consultaPortal(txt(fd, 'id')!, txt(fd, 'data') ?? '');
    refresh();
    return { ok: `Ciência em ${br(r.ciencia)}.` };
  });
}

export async function configurarLembreteCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const d = txt(fd, 'dias');
    const r = await api.configurarLembreteCliente(d ? Number(d) : null);
    refresh();
    return { ok: r.dias ? `Lembrete ${r.dias} dia(s) antes.` : 'Lembrete desligado.' };
  });
}
