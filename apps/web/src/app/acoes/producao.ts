'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ErroApi, type PontoPeca } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Produção jurídica (backlog 241 a 250) --------------------------------------------------------

const lista = (fd: FormData, campo: string) => fd.getAll(campo).filter((v): v is string => typeof v === 'string' && v !== '');
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export async function criarPeca(_: Estado, fd: FormData): Promise<Estado> {
  const processoId = txt(fd, 'processoId')!;
  let destino = '';
  const r = await tentar(async () => {
    const p = await api.criarPeca(processoId, { titulo: txt(fd, 'titulo'), tipoPeca: txt(fd, 'tipoPeca'), modeloId: txt(fd, 'modeloId') });
    destino = `/processos/${processoId}/pecas/${p.id}`;
  });
  if (destino) redirect(destino);
  return r;
}

export async function salvarPeca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.salvarPeca(txt(fd, 'id')!, { texto: String(fd.get('texto') ?? ''), titulo: txt(fd, 'titulo'), tipoPeca: txt(fd, 'tipoPeca') });
    refresh();
    return { ok: r.novaVersao ? `Salvo como versão ${r.versao}.` : 'Nada mudou desde a última versão.' };
  });
}

export async function gerarWordPeca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.wordPeca(txt(fd, 'id')!, fd.get('finalizar') === 'on');
    refresh();
    return { ok: `"${r.nome}" guardado nos documentos do processo.` };
  });
}

export async function reabrirPeca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.reabrirPeca(txt(fd, 'id')!);
    refresh();
    return { ok: 'Peça reaberta para edição.' };
  });
}

export async function excluirPeca(_: Estado, fd: FormData): Promise<Estado> {
  const r = await tentar(async () => { await api.excluirPeca(txt(fd, 'id')!); });
  if (!r) redirect(`/processos/${txt(fd, 'processoId')}/pecas`);
  return r;
}

/** Chamada direto pelo editor: devolve os pontos para a tela mostrar ao lado do texto. */
export async function revisarPecaAgora(id: string, ia: boolean): Promise<{ pontos: PontoPeca[]; ia: { pontos: PontoPeca[]; erro: string | null } | null } | { erro: string }> {
  try {
    return await api.revisarPeca(id, ia);
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

/** Chamada direto pelo editor: o texto pronto para entrar na peça (e conta o uso). */
export async function usarDaBiblioteca(id: string): Promise<{ texto: string } | { erro: string }> {
  try {
    return await api.usarDaBiblioteca(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function guardarNaBiblioteca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.guardarNaBiblioteca({
      tipo: txt(fd, 'tipo'), titulo: txt(fd, 'titulo'), texto: txt(fd, 'texto'), area: txt(fd, 'area'),
      etiquetas: (txt(fd, 'etiquetas') ?? '').split(',').map((e) => e.trim()).filter(Boolean),
      tribunal: txt(fd, 'tribunal'), numero: txt(fd, 'numero'), relator: txt(fd, 'relator'), julgadoEm: txt(fd, 'julgadoEm'), link: txt(fd, 'link'),
    });
    refresh();
    return { ok: 'Guardado na biblioteca.' };
  });
}

export async function apagarDaBiblioteca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarDaBiblioteca(txt(fd, 'id')!);
    refresh();
    return { ok: 'Removido da biblioteca.' };
  });
}

export async function julgadoParaBiblioteca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.julgadoParaBiblioteca(txt(fd, 'id')!, txt(fd, 'julgado')!);
    return { ok: r.jaExistia ? 'Esse julgado já estava na biblioteca.' : 'Copiado para a biblioteca do escritório.' };
  });
}

export async function juntarParaProtocolo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const ordem = (d: string) => Number(fd.get(`ordem_${d}`) ?? 0) || 999;
    const documentos = lista(fd, 'documentos').sort((a, b) => ordem(a) - ordem(b));
    if (!documentos.length) return { erro: 'Marque os documentos, na ordem em que devem entrar.' };
    const r = await api.juntarParaProtocolo(txt(fd, 'processoId')!, { documentos, titulo: txt(fd, 'titulo'), sistema: txt(fd, 'sistema'), pdfa: fd.get('pdfa') === 'on' });
    refresh();
    const nomes = r.documentos.map((d) => d.nome).join(', ');
    return { ok: `Pronto: ${nomes} (${r.paginas} páginas, com índice). ${r.avisos.join(' ')}`.trim() };
  });
}

export async function conferirProtocolo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.conferirProtocolo(txt(fd, 'processoId')!, { tipoPeca: txt(fd, 'tipoPeca')!, marcados: lista(fd, 'marcados') });
    refresh();
    return r.completa ? { ok: 'Conferência completa registrada. Pode protocolar.' } : { erro: `Registrado, mas falta: ${r.faltando.join('; ')}.` };
  });
}

export async function definirChecklist(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.definirChecklist(txt(fd, 'tipo')!, String(fd.get('itens') ?? ''));
    refresh();
    return { ok: r.proprio ? 'Lista do escritório salva.' : 'Voltou para a lista padrão.' };
  });
}

export async function criarAlvara(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarAlvara(txt(fd, 'processoId')!, {
      descricao: txt(fd, 'descricao'), valorPedido: txt(fd, 'valorPedido'), pedidoEm: txt(fd, 'pedidoEm'), honorariosPercentual: txt(fd, 'honorariosPercentual'), observacao: txt(fd, 'observacao'),
    });
    refresh();
    return { ok: 'Alvará registrado.' };
  });
}

export async function avancarAlvara(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const etapa = txt(fd, 'etapa')!;
    const r = await api.avancarAlvara(txt(fd, 'id')!, etapa, {
      expedidoEm: txt(fd, 'expedidoEm'), numeroAlvara: txt(fd, 'numeroAlvara'), levantadoEm: txt(fd, 'levantadoEm'), valorLevantado: txt(fd, 'valorLevantado'),
      honorariosPercentual: txt(fd, 'honorariosPercentual'), repassadoEm: txt(fd, 'repassadoEm'),
    });
    refresh();
    if (etapa === 'levantado') return { ok: `Levantado. Honorários de ${reais(r.honorarios ?? 0)} lançados como recebidos; ${reais(r.repasse ?? 0)} a repassar ao cliente.` };
    return { ok: { expedido: 'Marcado como expedido.', repassado: `Repasse de ${reais(r.repasse ?? 0)} registrado.`, cancelar: 'Alvará cancelado.' }[etapa] ?? 'Feito.' };
  });
}

export async function criarPedidoDocumentos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarPedidoDocumentos(txt(fd, 'pessoaId')!, { titulo: txt(fd, 'titulo'), itens: String(fd.get('itens') ?? ''), prazo: txt(fd, 'prazo'), processoId: txt(fd, 'processoId') });
    refresh();
    return { ok: `Pedido criado com ${r.itens} documento(s). ${r.temPortal ? 'O cliente já vê no portal.' : 'Gere o link do portal para o cliente enviar.'}` };
  });
}

export async function itemPedidoRecebido(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.itemPedidoRecebido(txt(fd, 'itemId')!);
    refresh();
    return { ok: r.concluido ? 'Recebido. Pedido completo.' : 'Marcado como recebido.' };
  });
}

export async function cancelarPedidoDocumentos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarPedidoDocumentos(txt(fd, 'id')!);
    refresh();
    return { ok: 'Pedido cancelado.' };
  });
}

/** Biblioteca por área (381): a gestão diz quem cuida da área (vazio tira). */
export async function definirCuradorArea(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirCuradorArea(txt(fd, 'area')!, txt(fd, 'curadorId') ?? null);
    refresh();
    return { ok: 'Pronto. Quem cuida da área foi avisado.' };
  });
}
