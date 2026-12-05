'use server';

import { refresh } from 'next/cache';
import { api, apiPublica, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Integrações, terceira rodada (backlog 281 a 290) ---------------------------------------------

export async function novoWebhook(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.novoWebhook({ nome: txt(fd, 'nome'), url: txt(fd, 'url'), eventos: fd.getAll('eventos').map(String) });
    refresh();
    return { ok: `Webhook criado. Segredo da assinatura (guarde agora, não aparece de novo): ${r.segredo}` };
  });
}

export async function apagarWebhook(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarWebhook(txt(fd, 'id')!);
    refresh();
    return { ok: 'Webhook apagado.' };
  });
}

export async function ativarWebhook(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.ativarWebhook(txt(fd, 'id')!, txt(fd, 'ativo') === 'sim');
    refresh();
    return { ok: txt(fd, 'ativo') === 'sim' ? 'Ligado.' : 'Desligado.' };
  });
}

export async function testarWebhook(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.testarWebhook(txt(fd, 'id')!);
    refresh();
    return r.situacao === 'entregue' ? { ok: `Entregue (resposta ${r.resposta_status}).` } : { erro: `Não entregou: ${r.erro ?? 'sem resposta'}. Há novas tentativas.` };
  });
}

export async function configurarCorreios(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.configurarCorreios({ usuario: txt(fd, 'usuario'), codigoAcesso: txt(fd, 'codigoAcesso'), cartao: txt(fd, 'cartao') });
    refresh();
    return { ok: 'Correios configurados. Os objetos dos processos são consultados a cada 6 horas.' };
  });
}

export async function novoObjetoPostal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.novoObjetoPostal(txt(fd, 'processoId')!, { codigo: txt(fd, 'codigo'), descricao: txt(fd, 'descricao') });
    refresh();
    return { ok: r.configurado ? 'Cadastrado e consultado nos Correios.' : 'Cadastrado. Configure os Correios em Equipe › Integrações para o rastreio automático.' };
  });
}

export async function atualizarObjetoPostal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.atualizarObjetoPostal(txt(fd, 'id')!);
    refresh();
    return { ok: 'Consultado.' };
  });
}

export async function apagarObjetoPostal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarObjetoPostal(txt(fd, 'id')!);
    refresh();
    return { ok: 'Removido.' };
  });
}

export async function consentimentoBoletim(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const sim = txt(fd, 'consentido') === 'sim';
    await api.consentimentoBoletim(txt(fd, 'pessoaId')!, sim);
    refresh();
    return { ok: sim ? 'Consentimento registrado com a data.' : 'Saída do boletim registrada.' };
  });
}

export async function enviarBoletim(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarBoletim({ assunto: txt(fd, 'assunto'), corpo: txt(fd, 'corpo') });
    refresh();
    return { ok: `Enviado a ${r.enviados} pessoa(s)${r.falhas ? `; ${r.falhas} falharam` : ''}.` };
  });
}

/** Página pública de saída do boletim (sem login). */
export async function sairDoBoletim(_: Estado, fd: FormData): Promise<Estado> {
  try {
    await apiPublica.sairDoBoletim(txt(fd, 'token') ?? '');
    refresh();
    return { ok: 'Pronto: você não vai mais receber o boletim.' };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    return { erro: 'Não foi possível agora. Tente de novo em instantes.' };
  }
}

/** Portal do cliente: receber ou não o boletim. */
export async function boletimPortal(_: Estado, fd: FormData): Promise<Estado> {
  try {
    const r = await apiPublica.boletimPortal(txt(fd, 'token') ?? '', txt(fd, 'receber') === 'sim');
    refresh();
    return { ok: r.receber ? 'Você vai receber o boletim do escritório.' : 'Você não vai mais receber o boletim.' };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    return { erro: 'Não foi possível agora. Tente de novo em instantes.' };
  }
}
