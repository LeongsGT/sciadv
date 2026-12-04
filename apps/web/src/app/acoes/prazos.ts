'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { type PrazoRecalculado, api, ErroApi, type CalculoPrazo } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Prazos --------------------------------------------------------------------

function corpoPrazo(fd: FormData) {
  return {
    processoId: txt(fd, 'processoId'), intimacaoId: txt(fd, 'intimacaoId'), tipoPrazoId: txt(fd, 'tipoPrazoId'),
    descricao: txt(fd, 'descricao'), quantidade: txt(fd, 'quantidade'), unidade: txt(fd, 'unidade'),
    emDobro: fd.get('emDobro') === 'on', motivoDobro: txt(fd, 'motivoDobro'),
    dataDisponibilizacao: fd.get('unidade') === 'horas' || fd.get('referencia') === 'publicacao' ? undefined : txt(fd, 'data'),
    dataPublicacao: fd.get('unidade') !== 'horas' && fd.get('referencia') === 'publicacao' ? txt(fd, 'data') : undefined,
    dataHoraIntimacao: fd.get('unidade') === 'horas' ? `${txt(fd, 'data') ?? ''}T${txt(fd, 'hora') ?? ''}` : undefined,
    responsavelId: txt(fd, 'responsavelId'), criarEsteira: fd.get('criarEsteira') === 'on',
    dataVencimentoAjustada: txt(fd, 'dataVencimentoAjustada'), justificativaAjuste: txt(fd, 'justificativaAjuste'),
    tribunalId: txt(fd, 'tribunalId'), comarca: txt(fd, 'comarca'), rito: txt(fd, 'rito'),
  };
}

export async function simularPrazo(fd: FormData): Promise<{ calculo?: CalculoPrazo; erro?: string }> {
  try {
    return { calculo: await api.calcularPrazo(corpoPrazo(fd)) };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function criarPrazo(_: Estado, fd: FormData): Promise<Estado> {
  let vencimento = '';
  const r = await tentar(async () => {
    ({ vencimento } = await api.criarPrazo(corpoPrazo(fd)));
  });
  if (r?.erro) return r;
  if (txt(fd, 'intimacaoId')) redirect('/intimacoes');
  refresh();
  return { ok: `Prazo criado. Vencimento fatal: ${vencimento.split('-').reverse().join('/')}.` };
}

export async function baixarPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    if (fd.get('modo') === 'sem_comprovante') {
      await api.baixarPrazo(id, { modo: 'sem_comprovante', justificativa: txt(fd, 'justificativa') });
    } else {
      const arquivo = fd.get('comprovante');
      if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Anexe o comprovante de protocolo.' };
      await api.baixarPrazo(id, {
        modo: 'comprovante', arquivoNome: arquivo.name, mime: arquivo.type,
        arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
      });
    }
    refresh();
    return { ok: 'Prazo baixado como cumprido.' };
  });
}

export async function cancelarPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarPrazo(txt(fd, 'id')!);
    refresh();
    return { ok: 'Prazo cancelado.' };
  });
}

// --- Prazos: conferência, reabertura, recálculo; calendário; esteiras ---------------

/** Prazos refeitos sozinhos pela data nova (backlog 144). */
const listaRecalculados = (r: PrazoRecalculado[] = []) => {
  const mudaram = r.filter((x) => x.mudou);
  const manuais = r.filter((x) => x.erro);
  return `${mudaram.length ? ` ${mudaram.length} prazo(s) recalculado(s) e o responsável avisado: ${mudaram.slice(0, 5).map((x) => `${x.descricao} (${x.antes?.split('-').reverse().join('/')} → ${x.depois?.split('-').reverse().join('/')})`).join('; ')}${mudaram.length > 5 ? '…' : ''}.` : ' Nenhum prazo em aberto mudou.'}${manuais.length ? ` Confira à mão: ${manuais.map((x) => x.descricao).join('; ')}.` : ''}`;
};

const listaAfetados = (a: { descricao: string; numero_cnj: string; data_vencimento: string }[]) =>
  a.length ? ` Atenção: ${a.length} prazo(s) em aberto passam por essas datas e devem ser recalculados (botão "Recalcular" em Prazos): ${a.slice(0, 5).map((x) => `${x.descricao} (${x.numero_cnj})`).join('; ')}${a.length > 5 ? '…' : ''}.` : '';

export async function conferirPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.conferirPrazo(txt(fd, 'id')!);
    refresh();
    return { ok: 'Conferido.' };
  });
}

export async function reabrirPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.reabrirPrazo(txt(fd, 'id')!, txt(fd, 'justificativa') ?? '');
    refresh();
    return { ok: 'Prazo reaberto.' };
  });
}

export async function recalcularPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.recalcularPrazo(txt(fd, 'id')!);
    refresh();
    const br = (d: string) => d.split('-').reverse().join('/');
    return { ok: r.mudou ? `Vencimento calculado passou de ${br(r.antes)} para ${br(r.depois)}. Confira de novo.` : 'Sem mudança: o vencimento continua o mesmo.' };
  });
}

const escopoCalendario = (fd: FormData) => ({
  abrangencia: txt(fd, 'abrangencia'), uf: txt(fd, 'uf'), tribunalId: txt(fd, 'tribunalId'), comarca: txt(fd, 'comarca'),
  efeito: txt(fd, 'efeito'), fonte: txt(fd, 'fonte'),
});

export async function criarEventoCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarEventoCalendario({ ...escopoCalendario(fd), descricao: txt(fd, 'descricao'), dataInicio: txt(fd, 'dataInicio'), dataFim: txt(fd, 'dataFim') });
    refresh();
    return { ok: `Data cadastrada.${listaAfetados(r.afetados)}${listaRecalculados(r.recalculados)}` };
  });
}

export async function importarCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.importarCalendario({ ...escopoCalendario(fd), texto: (fd.get('texto') as string) ?? '' });
    refresh();
    return { ok: `${r.importados} data(s) importada(s).${listaAfetados(r.afetados)}${listaRecalculados(r.recalculados)}` };
  });
}

export async function excluirEventoCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirEventoCalendario(txt(fd, 'id')!);
    refresh();
    return { ok: 'Data excluída. Prazos já calculados não mudam sozinhos: recalcule os que passam por ela.' };
  });
}

export async function salvarEsteira(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const titulos = fd.getAll('titulo').map(String);
    const dias = fd.getAll('dias').map(String);
    const papeis = fd.getAll('papel').map(String);
    const etapas = titulos.map((t, i) => ({ titulo: t.trim(), dias: Number(dias[i]), papel: papeis[i] || null })).filter((e) => e.titulo);
    await api.salvarEsteira(txt(fd, 'id')!, etapas);
    refresh();
    return { ok: 'Esteira salva. Vale para os próximos prazos.' };
  });
}

// --- Intimações e prazos, segunda rodada (backlog 142, 143 e 145) ------------------------------

export async function importarCatalogoFeriados(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.importarCatalogo({
      ids: fd.getAll('ids').map(String), anos: fd.getAll('anos').map(String), conferido: fd.get('conferido') === 'on',
      comarca: txt(fd, 'comarca'), tribunalId: txt(fd, 'tribunalId'),
    });
    refresh();
    return { ok: `${r.importados} feriado(s) importado(s).${listaRecalculados(r.recalculados)}` };
  });
}

/** Painel: solta o prazo na coluna de outra pessoa (ou escolhe na lista, pelo teclado). */
export async function trocarResponsavelPrazo(id: string, responsavelId: string): Promise<{ ok?: string; erro?: string }> {
  const r = await tentar(async () => {
    await api.trocarResponsavelPrazo(id, responsavelId);
    refresh();
    return { ok: 'Prazo passado; a pessoa foi avisada.' };
  });
  return r ?? {};
}

export async function definirConferenciaDupla(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.definirConferencia(fd.getAll('tipos').map(String));
    refresh();
    return { ok: r.tipos.length ? `Duas conferências para: ${r.tipos.length} tipo(s) de prazo.` : 'Uma conferência para todos os tipos.' };
  });
}
