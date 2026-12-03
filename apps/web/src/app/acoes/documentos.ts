'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Documentos ----------------------------------------------------------------

export async function enviarDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivos = fd.getAll('arquivo').filter((a): a is File => a instanceof File && a.size > 0);
    if (!arquivos.length) return { erro: 'Escolha o arquivo.' };
    for (const arquivo of arquivos) {
      await api.enviarDocumento({
        processoId: txt(fd, 'processoId'), pessoaId: txt(fd, 'pessoaId'), tipo: txt(fd, 'tipo'), descricao: txt(fd, 'descricao'),
        arquivoNome: arquivo.name, mime: arquivo.type, arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
      });
    }
    refresh();
    return { ok: arquivos.length > 1 ? `${arquivos.length} documentos enviados.` : 'Documento enviado.' };
  });
}

export async function excluirDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirDocumento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Documento excluído.' };
  });
}

// --- Inteiro teor e assinatura eletrônica (backlog 50 e 79) --------------------------------

export async function inteiroTeor(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    const arquivo = fd.get('arquivo');
    const r = arquivo instanceof File && arquivo.size > 0
      ? await api.enviarInteiroTeor(id, Buffer.from(await arquivo.arrayBuffer()).toString('base64'))
      : await api.buscarInteiroTeor(id);
    refresh();
    return r.status === 'obtido' ? { ok: r.mensagem } : { erro: r.mensagem };
  });
}

export async function enviarParaAssinatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    let signatarios: object[];
    try {
      signatarios = JSON.parse(txt(fd, 'signatarios') ?? '[]') as object[];
    } catch {
      return { erro: 'Signatários inválidos.' };
    }
    await api.enviarAssinatura(txt(fd, 'id')!, signatarios);
    refresh();
    return { ok: 'Enviado para assinatura. Quem tem e-mail recebe o link; para os outros, copie o link e mande pelo WhatsApp.' };
  });
}

export async function registrarAssinaturaManual(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('arquivo');
    if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Anexe o contrato assinado em PDF.' };
    await api.assinaturaManual(txt(fd, 'id')!, { assinadoEm: txt(fd, 'assinadoEm'), arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64') });
    refresh();
    return { ok: 'Contrato assinado guardado nos documentos.' };
  });
}

export async function acompanharAssinatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    if (fd.get('cancelar') === 'sim') {
      await api.cancelarAssinatura(id);
      refresh();
      return { ok: 'Envio cancelado. Os links deixaram de valer.' };
    }
    const a = await api.atualizarAssinatura(id);
    refresh();
    return { ok: a.status === 'assinado' ? 'Todos assinaram: o contrato assinado está nos documentos.' : `Ainda aguardando: ${a.signatarios.filter((s) => s.status !== 'assinou').map((s) => s.nome).join(', ')}.` };
  });
}

export async function salvarConfigAssinatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigAssinatura({ token: txt(fd, 'token'), ambiente: txt(fd, 'ambiente'), remover: fd.get('remover') === 'on' });
    refresh();
    return { ok: 'Assinatura eletrônica salva.' };
  });
}

export async function testarAssinatura(): Promise<Estado> {
  return tentar(async () => ({ ok: (await api.testarAssinatura()).mensagem }));
}

// --- Modelos de documentos (backlog 76, 77) ---------------------------------------

const corpoModelo = (fd: FormData) => ({
  nome: txt(fd, 'nome'), categoria: txt(fd, 'categoria'), descricao: txt(fd, 'descricao'), conteudo: (fd.get('conteudo') as string) ?? '',
});

export async function salvarModelo(_: Estado, fd: FormData): Promise<Estado> {
  const id = txt(fd, 'id');
  let novo = '';
  const r = await tentar(async () => {
    if (id) await api.editarModelo(id, corpoModelo(fd));
    else novo = (await api.criarModelo(corpoModelo(fd))).id;
    refresh();
    return { ok: 'Modelo salvo.' };
  });
  if (novo) redirect(`/modelos/${novo}`);
  return r;
}

export async function duplicarModelo(_: Estado, fd: FormData): Promise<Estado> {
  let novo = '';
  const r = await tentar(async () => { novo = (await api.duplicarModelo(txt(fd, 'id')!)).id; });
  if (novo) redirect(`/modelos/${novo}`);
  return r;
}

export async function excluirModelo(_: Estado, fd: FormData): Promise<Estado> {
  const r = await tentar(async () => { await api.excluirModelo(txt(fd, 'id')!); });
  if (r?.erro) return r;
  redirect('/modelos');
}

export async function previaModelo(modeloId: string, origem: { pessoaId?: string; processoId?: string; contratoId?: string }) {
  try {
    return await api.gerarModelo(modeloId, origem);
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível gerar.' };
  }
}

export async function guardarDocumentoGerado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.salvarModelo(txt(fd, 'modeloId')!, { pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId') });
    refresh();
    return { ok: r.faltando.length ? 'Documento guardado em Word, com campos para completar à mão.' : 'Documento guardado em Word nos documentos.' };
  });
}
