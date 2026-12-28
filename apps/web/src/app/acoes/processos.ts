'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Processos -----------------------------------------------------------------

export async function criarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  let id = '';
  const r = await tentar(async () => {
    ({ id } = await api.criarProcesso({
      numeroCnj: txt(fd, 'numeroCnj'), classe: txt(fd, 'classe'), assunto: txt(fd, 'assunto'),
      area: txt(fd, 'area'), fase: txt(fd, 'fase'), valorCausa: txt(fd, 'valorCausa'),
      responsavelId: txt(fd, 'responsavelId'), clienteId: txt(fd, 'clienteId'), cliente: txt(fd, 'cliente'), poloCliente: txt(fd, 'poloCliente'),
      parteContraria: txt(fd, 'parteContraria'), comarca: txt(fd, 'comarca'), tipoCaso: txt(fd, 'tipoCaso'), rito: txt(fd, 'rito'),
      acompanhamento: fd.get('acompanhamento') === 'on', motivo: txt(fd, 'motivo'),
    }));
  });
  if (r?.erro) return r;
  // Cadastro aberto a partir de uma intimação: volta para ela, já ligada ao processo, para criar
  // o prazo. Só aceita endereço de intimação, para o campo não virar um redirecionamento qualquer.
  const voltar = txt(fd, 'voltar');
  if (voltar && /^\/intimacoes\/[0-9a-f-]{36}$/.test(voltar)) redirect(voltar);
  redirect(`/processos/${id}`);
}

export async function editarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarProcesso(txt(fd, 'id')!, {
      classe: txt(fd, 'classe') ?? null, assunto: txt(fd, 'assunto') ?? null, area: txt(fd, 'area') ?? null,
      fase: txt(fd, 'fase') ?? null, valorCausa: txt(fd, 'valorCausa') ?? null, comarca: txt(fd, 'comarca') ?? null,
      ...(fd.has('orgaoJulgador') ? { orgaoJulgador: txt(fd, 'orgaoJulgador') ?? null } : {}),
      ...(fd.has('juiz') ? { juiz: txt(fd, 'juiz') ?? null } : {}),
      ...(fd.has('proximoPassoCliente') ? { proximoPassoCliente: txt(fd, 'proximoPassoCliente') ?? null } : {}),
      ...(fd.has('rito') ? { rito: txt(fd, 'rito') } : {}),
      responsavelId: txt(fd, 'responsavelId'), status: txt(fd, 'status'),
      ...(fd.has('etiquetas') ? { etiquetas: txt(fd, 'etiquetas') ?? '' } : {}),
      ...(fd.has('risco') ? { risco: txt(fd, 'risco') ?? null } : {}),
      ...(fd.has('valorProvisionado') ? { valorProvisionado: txt(fd, 'valorProvisionado') ?? null } : {}),
      ...(fd.has('chanceExito') ? { chanceExito: txt(fd, 'chanceExito') ?? null } : {}),
    });
    refresh();
    return { ok: 'Dados do processo salvos.' };
  });
}

// --- Processos: importação, notas, partes, relações, sigilo, encerramento ----------

export async function consultarCarteira(oabId: string) {
  try {
    return { carteira: await api.carteiraOab(oabId) };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function importarProcessos(linhas: object[], simular: boolean, origem: 'oab' | 'csv') {
  try {
    const r = await api.importarProcessos(linhas, simular, origem);
    if (!simular) refresh();
    return { resultado: r };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function notaProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.notaProcesso(txt(fd, 'id')!, txt(fd, 'corpo') ?? '');
    refresh();
    return { ok: r.mencoes ? `Nota registrada; ${r.mencoes} pessoa(s) avisada(s).` : 'Nota registrada.' };
  });
}

export async function novaParte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novaParte(txt(fd, 'id')!, { nome: txt(fd, 'nome'), polo: txt(fd, 'polo'), pessoaId: txt(fd, 'pessoaId'), contatoId: txt(fd, 'contatoId'), ehCliente: fd.get('ehCliente') === 'on' });
    refresh();
    return { ok: 'Parte incluída.' };
  });
}

export async function removerParte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.removerParte(txt(fd, 'id')!, txt(fd, 'parteId')!);
    refresh();
    return { ok: 'Parte removida.' };
  });
}

/** Seletor de polo da parte: o id vem como "processo|parte". */
export async function editarPoloParte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const [processoId, parteId] = (txt(fd, 'id') ?? '').split('|');
    await api.editarParte(processoId!, parteId!, { polo: txt(fd, 'polo') });
    refresh();
    return null;
  });
}

export async function relacionarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.relacionar(txt(fd, 'id')!, { numeroCnj: txt(fd, 'numeroCnj'), tipo: txt(fd, 'tipo') });
    refresh();
    return { ok: 'Processos relacionados.' };
  });
}

export async function desrelacionarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desrelacionar(txt(fd, 'id')!, txt(fd, 'outroId')!);
    refresh();
    return { ok: 'Relação removida.' };
  });
}

export async function definirSigilo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const acessos = fd.getAll('acessos').map(String);
    await api.sigilo(txt(fd, 'id')!, fd.get('sigiloso') === 'on', acessos);
    refresh();
    return { ok: fd.get('sigiloso') === 'on' ? 'Sigilo ligado: só as pessoas marcadas enxergam este processo.' : 'Sigilo desligado.' };
  });
}

export async function encerrarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.encerrarProcesso(txt(fd, 'id')!, {
      resultado: txt(fd, 'resultado'), motivo: txt(fd, 'motivo'), encerradoEm: txt(fd, 'encerradoEm'), mesmoComPrazos: fd.get('mesmoComPrazos') === 'on',
    });
    refresh();
    return { ok: 'Processo encerrado.' };
  });
}

export async function reativarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.reativarProcesso(txt(fd, 'id')!);
    refresh();
    return { ok: 'Processo reativado.' };
  });
}

export async function salvarFiltro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarFiltro(
      txt(fd, 'nome') ?? '',
      txt(fd, 'consulta') ?? '',
      txt(fd, 'tela') ?? 'processos',
      fd.get('favorito') === 'sim',
    );
    refresh();
    return { ok: 'Filtro salvo.' };
  });
}

export async function excluirFiltro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirFiltro(txt(fd, 'id')!);
    refresh();
    return null;
  });
}

// --- Jurisprudência (backlog 156) ----------------------------------------------------------

export async function guardarJulgado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.guardarJulgado(txt(fd, 'id')!, {
      tribunal: txt(fd, 'tribunal'), numero: txt(fd, 'numero'), julgadoEm: txt(fd, 'julgadoEm'), ementa: txt(fd, 'ementa'), link: txt(fd, 'link'), observacao: txt(fd, 'observacao'),
    });
    refresh();
    return { ok: 'Julgado guardado.' };
  });
}

export async function apagarJulgado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarJulgado(txt(fd, 'id')!, txt(fd, 'julgado')!);
    refresh();
    return { ok: 'Removido.' };
  });
}

export async function salvarPerfisProtocolo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirPerfisProtocolo({ pje: txt(fd, 'pje'), esaj: txt(fd, 'esaj'), eproc: txt(fd, 'eproc'), projudi: txt(fd, 'projudi') });
    refresh();
    return { ok: 'Limites salvos.' };
  });
}

// --- Cálculos judiciais (backlog 157) ------------------------------------------------------

export async function guardarCalculo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const dados = JSON.parse(String(fd.get('dados') ?? '{}')) as Record<string, unknown>;
    await api.guardarCalculo({ ...dados, titulo: txt(fd, 'titulo') });
    refresh();
    return { ok: 'Cálculo guardado.' };
  });
}
