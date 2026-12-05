'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { api, COOKIE_SESSAO, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';
import { pegarCompartilhado } from '../compartilhar/guarda';

// --- Celular e acesso, terceira rodada (backlog 291 a 300) -----------------------------------------

export async function notaRapida(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.notaProcesso(txt(fd, 'processoId')!, txt(fd, 'nota') ?? '');
    refresh();
    return { ok: 'Nota guardada no processo.' };
  });
}

export async function resultadoAudiencia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.resultadoAudiencia(txt(fd, 'eventoId')!, txt(fd, 'resultado') ?? '');
    refresh();
    return { ok: 'Resultado registrado e anotado no processo.' };
  });
}

/** Prazo que saiu na audiência: conta da data de hoje (intimação em audiência). */
export async function prazoDaAudiencia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarPrazo({
      processoId: txt(fd, 'processoId'), descricao: txt(fd, 'descricao'), quantidade: txt(fd, 'quantidade'),
      unidade: txt(fd, 'unidade') ?? 'dias_uteis', dataPublicacao: txt(fd, 'dataPublicacao'),
    });
    refresh();
    return { ok: `Prazo criado: vence em ${r.vencimento.split('-').reverse().join('/')}.` };
  });
}

/** Chamada direto pelo quadro de assinatura. */
export async function assinarNaTela(documentoId: string, dados: { nome: string; cpf: string; declaracao: string; assinaturaPng: string }): Promise<{ id: string } | { erro: string }> {
  try {
    return await api.assinarNaTela(documentoId, dados);
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

/** Guarda no processo escolhido os arquivos compartilhados do celular (backlog 295). */
export async function guardarCompartilhado(_: Estado, fd: FormData): Promise<Estado> {
  const id = txt(fd, 'id') ?? '';
  const processoId = txt(fd, 'processoId');
  if (!processoId) return { erro: 'Escolha o processo.' };
  const itens = pegarCompartilhado(id, (await cookies()).get(COOKIE_SESSAO)?.value);
  if (!itens) return { erro: 'O compartilhamento expirou. Compartilhe de novo.' };
  const r = await tentar(async () => {
    for (const a of itens.arquivos) {
      await api.enviarDocumento({ processoId, tipo: 'outro', arquivoNome: a.nome, mime: a.mime, arquivoBase64: a.base64, descricao: txt(fd, 'descricao') ?? itens.texto ?? 'Enviado pelo celular' });
    }
  });
  if (r?.erro) return r;
  redirect(`/processos/${processoId}`);
}
