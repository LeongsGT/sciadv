'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Arquivo físico e malote (backlog 422 e 425).

/**
 * O caminho do local é digitado numa linha só ("Prédio A > Sala 2 > Armário 3"), porque é assim que
 * alguém descreve onde o papel está. Aqui ele volta a ser a lista de níveis que a API espera.
 */
const niveis = (linha: string | undefined) =>
  (linha ?? '').split(/[>›/]/).map((n) => n.trim()).filter(Boolean);

export async function criarLocalArquivo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarLocalArquivo({
      nome: txt(fd, 'nome'), caminho: niveis(txt(fd, 'caminho')), endereco: txt(fd, 'endereco'),
      guardiao: txt(fd, 'guardiao'), capacidade: txt(fd, 'capacidade'), observacao: txt(fd, 'observacao'),
    });
    refresh();
    return { ok: `"${r.nome}" entrou no mapa do arquivo: já pode receber pasta.` };
  });
}

export async function alterarLocalArquivo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const caminho = txt(fd, 'caminho');
    const r = await api.alterarLocalArquivo(txt(fd, 'id')!, {
      nome: txt(fd, 'nome'), endereco: txt(fd, 'endereco') ?? null, guardiao: txt(fd, 'guardiao') ?? null,
      capacidade: txt(fd, 'capacidade') ?? null, observacao: txt(fd, 'observacao') ?? null,
      ...(caminho === undefined ? {} : { caminho: niveis(caminho) }),
    });
    refresh();
    return { ok: `"${r.nome}" atualizado.` };
  });
}

/** Desativar não apaga nada: o local para de aparecer na hora de guardar pasta nova. */
export async function desativarLocalArquivo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const ativar = txt(fd, 'ativo') === 'sim';
    const r = await api.alterarLocalArquivo(txt(fd, 'id')!, { ativo: ativar });
    refresh();
    return {
      ok: ativar
        ? `"${r.nome}" voltou a valer: aparece de novo na escolha do local.`
        : `"${r.nome}" desativado: as pastas que estão lá continuam lá, mas ele não aparece mais para guardar pasta nova.`,
    };
  });
}

export async function apagarLocalArquivo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarLocalArquivo(txt(fd, 'id')!);
    refresh();
    return { ok: 'Local apagado do mapa do arquivo.' };
  });
}

export async function criarPastaFisica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarPastaFisica({
      processoId: txt(fd, 'processoId'), pessoaId: txt(fd, 'pessoaId'), descricao: txt(fd, 'descricao'),
      localId: txt(fd, 'localId'), volumes: txt(fd, 'volumes'),
    });
    refresh();
    return { ok: `Pasta ${r.codigo} criada. Imprima a etiqueta e cole na lombada: é o código ${r.codigo} que acha a pasta depois.` };
  });
}

export async function alterarPastaFisica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const estado = txt(fd, 'estado');
    const local = fd.get('localId');
    const r = await api.alterarPastaFisica(txt(fd, 'id')!, {
      ...(local === null ? {} : { localId: txt(fd, 'localId') ?? null }),
      ...(txt(fd, 'descricao') === undefined ? {} : { descricao: txt(fd, 'descricao') }),
      ...(txt(fd, 'volumes') === undefined ? {} : { volumes: txt(fd, 'volumes') }),
      ...(estado === undefined ? {} : { estado }),
    });
    refresh();
    return { ok: `Pasta ${r.codigo} atualizada.` };
  });
}

export async function emprestarPastaFisica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.emprestarPastaFisica(txt(fd, 'id')!, {
      usuarioId: txt(fd, 'usuarioId'), quemExterno: txt(fd, 'quemExterno'),
      devolverAte: txt(fd, 'devolverAte'), motivo: txt(fd, 'motivo'),
    });
    refresh();
    const ate = r.devolverAte ? String(r.devolverAte).slice(0, 10).split('-').reverse().join('/') : null;
    return {
      ok: ate
        ? `Pasta ${r.codigo} saiu da estante, para voltar até ${ate}. Ela entra na lista "A devolver".`
        : `Pasta ${r.codigo} saiu da estante. Sem data de devolução ela não aparece na lista "A devolver" — informe uma data se quiser cobrar.`,
    };
  });
}

export async function devolverPastaFisica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.devolverPastaFisica(txt(fd, 'id')!, { observacao: txt(fd, 'observacao') });
    refresh();
    return { ok: `Pasta ${r.codigo} voltou${r.devolvidaPor ? ` das mãos de ${r.devolvidaPor}` : ''} e está no lugar.` };
  });
}

export async function descartarPastaFisica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.descartarPastaFisica(txt(fd, 'id')!, {
      motivo: txt(fd, 'motivo'), descartadaEm: txt(fd, 'descartadaEm'),
    });
    refresh();
    return { ok: `Pasta ${r.codigo} registrada como descartada em ${String(r.descartada_em).slice(0, 10).split('-').reverse().join('/')}, com o motivo que você escreveu. O registro fica; o papel é que foi.` };
  });
}

export async function criarMalote(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarMalote({
      destino: txt(fd, 'destino'), portadorId: txt(fd, 'portadorId'), portadorExterno: txt(fd, 'portadorExterno'),
      especie: txt(fd, 'especie'), rastreio: txt(fd, 'rastreio'), previstoPara: txt(fd, 'previstoPara'),
      observacao: txt(fd, 'observacao'),
    });
    refresh();
    return { ok: `Malote ${r.numero} aberto para ${r.destino}. Acrescente agora o que está indo nele.` };
  });
}

export async function alterarMalote(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.alterarMalote(txt(fd, 'id')!, {
      estado: txt(fd, 'estado'), observacao: txt(fd, 'observacao'), rastreio: txt(fd, 'rastreio'),
      previstoPara: txt(fd, 'previstoPara'), recebidoPor: txt(fd, 'recebidoPor'),
      voltou: txt(fd, 'voltou') === 'sim',
    });
    refresh();
    return {
      ok: r.voltou_em
        ? `Malote ${r.numero} dado por voltado (${r.estado.replace(/_/g, ' ')}). Ele não recebe mais peça: o que sair agora vai em malote novo.`
        : `Malote ${r.numero} agora está como "${r.estado.replace(/_/g, ' ')}".`,
    };
  });
}

export async function criarItemMalote(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarItemMalote(txt(fd, 'id')!, {
      descricao: txt(fd, 'descricao'), processoId: txt(fd, 'processoId'), pastaId: txt(fd, 'pastaId'),
      documentoId: txt(fd, 'documentoId'), prazoId: txt(fd, 'prazoId'),
    });
    refresh();
    return { ok: `"${r.descricao}" entrou no malote, esperando a volta do balcão.` };
  });
}

/** A volta do balcão, item por item: é o item que recebe o número do protocolo, não o malote. */
export async function responderItemMalote(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.alterarItemMalote(txt(fd, 'id')!, txt(fd, 'itemId')!, {
      estado: txt(fd, 'estado'), numeroProtocolo: txt(fd, 'numeroProtocolo'),
      protocoladoEm: txt(fd, 'protocoladoEm'), motivoRecusa: txt(fd, 'motivoRecusa'),
    });
    refresh();
    if (r.estado === 'protocolado') {
      return { ok: `"${r.descricao}" protocolado sob o nº ${r.numero_protocolo} em ${String(r.protocolado_em).slice(0, 10).split('-').reverse().join('/')}. Esse número é o que se confere no tribunal.` };
    }
    if (r.estado === 'recusado') return { ok: `"${r.descricao}" recusado no balcão: ${r.motivo_recusa}. Corrija e mande de novo.` };
    return { ok: `"${r.descricao}" voltou sem protocolo.` };
  });
}
