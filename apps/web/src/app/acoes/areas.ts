'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Áreas do direito (backlog 361 a 385).

/**
 * Grava um registro de área (certidão, precatório, perícia, testemunha, tabela de custas...).
 * O formulário manda `chave` e os campos do catálogo; o que não está no catálogo a API ignora.
 */
export async function salvarRegistroArea(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const chave = txt(fd, 'chave')!;
    const id = txt(fd, 'id');
    const corpo: Record<string, unknown> = {};
    for (const [nome, valor] of fd.entries()) {
      if (nome === 'chave' || nome === 'id' || typeof valor !== 'string') continue;
      corpo[nome] = valor;
    }
    // Caixas de marcar não vêm no FormData quando estão desmarcadas: as declaradas no formulário
    // viajam em `_booleanos` para o "não" chegar como não.
    for (const nome of (txt(fd, '_booleanos') ?? '').split(',').filter(Boolean)) corpo[nome] = fd.get(nome) === 'on';
    delete corpo._booleanos;
    if (id) await api.registroAlterar(chave, id, corpo);
    else await api.registroCriar(chave, corpo);
    refresh();
    return { ok: id ? 'Registro alterado.' : 'Registro cadastrado.' };
  });
}

export async function apagarRegistroArea(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.registroApagar(txt(fd, 'chave')!, txt(fd, 'id')!);
    refresh();
    return { ok: 'Registro apagado.' };
  });
}

export async function criarAcordo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarAcordo({
      titulo: txt(fd, 'titulo'), processoId: txt(fd, 'processoId'), pessoaId: txt(fd, 'pessoaId'),
      papel: txt(fd, 'papel') ?? 'credor', valorTotal: txt(fd, 'valorTotal'),
      firmadoEm: txt(fd, 'firmadoEm'), homologadoEm: txt(fd, 'homologadoEm'),
      parcelas: txt(fd, 'parcelas') ?? '1', entrada: txt(fd, 'entrada'),
      primeiroVencimento: txt(fd, 'primeiroVencimento'),
      correcao: txt(fd, 'correcao') ?? 'nenhuma',
      multaAtraso: txt(fd, 'multaAtraso'), jurosAtraso: txt(fd, 'jurosAtraso'),
      descumprimento: txt(fd, 'descumprimento'), observacao: txt(fd, 'observacao'),
    });
    refresh();
    return { ok: 'Acordo guardado com as parcelas geradas.' };
  });
}

export async function baixarParcelaAcordo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const desfazer = fd.get('desfazer') === 'sim';
    const r = await api.baixarParcela(txt(fd, 'id')!, Number(txt(fd, 'numero') ?? 0),
      desfazer ? {} : { pagoEm: txt(fd, 'pagoEm'), valorPago: txt(fd, 'valorPago') });
    refresh();
    return { ok: desfazer ? 'Baixa desfeita.' : r.quitado ? 'Última parcela: o acordo está quitado.' : 'Parcela baixada.' };
  });
}

export async function salvarGarantiaAcordo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.garantiaAcordo(txt(fd, 'id')!, {
      tipo: txt(fd, 'tipo'), descricao: txt(fd, 'descricao'), valor: txt(fd, 'valor'), venceEm: txt(fd, 'venceEm'),
    });
    refresh();
    return { ok: 'Garantia guardada.' };
  });
}

export async function marcarDescumprimento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.descumprimentoAcordo(txt(fd, 'id')!, { estado: txt(fd, 'estado') });
    refresh();
    return { ok: r.estado === 'em_execucao' ? 'Acordo marcado para execução.' : `Acordo marcado como ${r.estado.replace('_', ' ')}.` };
  });
}

export async function abrirCumprimento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.abrirCumprimento(txt(fd, 'processoId')!, {
      transitoEm: txt(fd, 'transitoEm'), responsavelId: txt(fd, 'responsavelId'), modeloId: txt(fd, 'modeloId'),
    });
    refresh();
    return { ok: r.recado };
  });
}

export async function criarLote(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('arquivo');
    if (!(arquivo instanceof File) || !arquivo.size) return { erro: 'Escolha a planilha (.xlsx ou .csv).' };
    const r = await api.criarLote({
      nome: txt(fd, 'nome'), arquivo: arquivo.name, modeloId: txt(fd, 'modeloId'),
      tipoPeca: txt(fd, 'tipoPeca') ?? 'peticao_inicial',
      obrigatorias: (txt(fd, 'obrigatorias') ?? '').split(',').map((x) => x.trim()).filter(Boolean),
      arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
    });
    refresh();
    return {
      ok: r.comErro
        ? `${r.linhas} linha(s) lidas, ${r.comErro} com problema apontado. ${r.recado}`
        : `${r.linhas} linha(s) lidas. ${r.recado}`,
    };
  });
}

export async function gerarPecasDoLote(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.gerarLote(txt(fd, 'id')!);
    refresh();
    return { ok: `${r.geradas} peça(s) gerada(s)${r.comErro ? `, ${r.comErro} com problema` : ''}. ${r.recado}` };
  });
}

export async function mandarLoteParaProtocolo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const itens = fd.getAll('item').filter((x): x is string => typeof x === 'string');
    if (!itens.length) return { erro: 'Marque as linhas que você conferiu.' };
    const r = await api.loteParaProtocolo(txt(fd, 'id')!, itens);
    refresh();
    return { ok: `${r.marcadas} linha(s) na fila de protocolo.` };
  });
}

export async function apagarLote(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarLote(txt(fd, 'id')!);
    refresh();
    return { ok: 'Lote apagado.' };
  });
}

export async function salvarRegraTriagem(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarRegraTriagem({
      nome: txt(fd, 'nome'), padrao: txt(fd, 'padrao'), acao: txt(fd, 'acao'), etiqueta: txt(fd, 'etiqueta'),
    });
    refresh();
    return { ok: 'Regra guardada. Veja a pilha antes de aplicar.' };
  });
}

export async function apagarRegraTriagem(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarRegraTriagem(txt(fd, 'id')!);
    refresh();
    return { ok: 'Regra apagada.' };
  });
}

export async function aplicarRegraTriagem(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.aplicarTriagem(txt(fd, 'id')!, Number(txt(fd, 'dias') ?? 30));
    refresh();
    return { ok: r.recado };
  });
}

/**
 * Guarda um cálculo de área no histórico do processo. A simulação roda na própria tela (pelo
 * endereço, para poder ser compartilhada); guardar é um ato à parte, com título e processo.
 */
export async function guardarCalculoArea(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const tipo = txt(fd, 'tipo');
    const corpo = JSON.parse(txt(fd, 'parametros') ?? '{}') as Record<string, unknown>;
    const comum = { ...corpo, guardar: true, titulo: txt(fd, 'titulo'), processoId: txt(fd, 'processoId') };
    if (tipo === 'rescisao') await api.rescisao(comum);
    else if (tipo === 'horas') await api.horasExtras(comum);
    else if (tipo === 'liquidacao') await api.liquidacao(comum);
    else if (tipo === 'rmi') await api.rmi(txt(fd, 'cnisId')!, comum);
    else return { erro: 'Cálculo desconhecido.' };
    refresh();
    return { ok: 'Cálculo guardado no histórico do processo, com a memória de cálculo.' };
  });
}
