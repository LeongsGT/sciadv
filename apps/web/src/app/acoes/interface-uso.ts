'use server';

import { refresh } from 'next/cache';
import { api, type ConfigBlocoInicio, type ItemDesfazerMassa, type PreviaEdicaoMassa } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Ações de interface e uso diário (backlog 451 a 456).

export async function salvarTelaInicialAcao(blocos: ConfigBlocoInicio[]): Promise<Estado> {
  return tentar(async () => {
    await api.salvarTelaInicial(blocos);
    refresh();
    return { ok: 'Tela inicial atualizada.' };
  });
}

export async function alternarFavoritoFiltroAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id') ?? '';
    const r = await api.alternarFavoritoFiltro(id);
    refresh();
    return { ok: r.favorito ? 'Filtro marcado como favorito.' : 'Filtro removido dos favoritos.' };
  });
}

export async function lembrarUltimoFiltroAcao(tela: string, consulta: string): Promise<void> {
  try {
    await api.salvarUltimoFiltro(tela, consulta);
  } catch {
    // Preferência best-effort: não interrompe a navegação da lista.
  }
}

export async function simularEdicaoMassaAcao(corpo: {
  ids: string[];
  responsavelId?: string | null;
  fase?: string | null;
  adicionarEtiquetas?: string[];
  removerEtiquetas?: string[];
}): Promise<{ ok?: PreviaEdicaoMassa; erro?: string }> {
  try {
    const ok = await api.simularEdicaoMassaProcessos(corpo);
    return { ok };
  } catch (e) {
    return { erro: e instanceof Error ? e.message : 'Não foi possível simular a edição em massa.' };
  }
}

export async function aplicarEdicaoMassaAcao(corpo: {
  ids: string[];
  responsavelId?: string | null;
  fase?: string | null;
  adicionarEtiquetas?: string[];
  removerEtiquetas?: string[];
}): Promise<{ atualizados?: number; desfazer?: ItemDesfazerMassa[]; erro?: string }> {
  try {
    const r = await api.aplicarEdicaoMassaProcessos(corpo);
    refresh();
    return { atualizados: r.atualizados, desfazer: r.desfazer };
  } catch (e) {
    return { erro: e instanceof Error ? e.message : 'Não foi possível aplicar a edição em massa.' };
  }
}

export async function desfazerEdicaoMassaAcao(itens: ItemDesfazerMassa[]): Promise<Estado> {
  return tentar(async () => {
    const r = await api.desfazerEdicaoMassaProcessos(itens);
    refresh();
    const mudados = r.mudadosDepois ?? 0;
    return {
      ok: `${r.restaurados} processo(s) restaurado(s) ao estado anterior.`
        + (mudados ? ` ${mudados} ficou(aram) como está(ão), porque alguém mudou depois da edição em massa.` : ''),
    };
  });
}

export async function criarAnotacaoLeituraAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const tipo = txt(fd, 'tipo') === 'peca' ? 'peca' : 'documento';
    const alvoId = txt(fd, 'alvoId') ?? '';
    const trecho = txt(fd, 'trecho');
    const nota = txt(fd, 'nota') ?? '';
    await api.criarAnotacaoLeitura(tipo, alvoId, { trecho, nota });
    refresh();
    return { ok: 'Anotação salva.' };
  });
}

export async function excluirAnotacaoLeituraAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id') ?? '';
    await api.excluirAnotacaoLeitura(id);
    refresh();
    return { ok: 'Anotação removida.' };
  });
}

export async function registrarHistoricoAcao(corpo: {
  tipo: string;
  alvoId?: string | null;
  titulo: string;
  caminho: string;
  acao?: 'abriu' | 'editou';
}): Promise<void> {
  try {
    await api.registrarHistorico(corpo);
  } catch {
    // Registro em segundo plano: nunca atrapalha a navegação.
  }
}

export async function limparHistoricoAcao(): Promise<Estado> {
  return tentar(async () => {
    await api.limparHistorico();
    refresh();
    return { ok: 'Histórico pessoal limpo.' };
  });
}

export async function registrarPresencaProcessoAcao(id: string) {
  try {
    return await api.registrarPresencaProcesso(id);
  } catch {
    return null;
  }
}
