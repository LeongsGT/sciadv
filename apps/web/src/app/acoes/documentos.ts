'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, apiPublica, ErroApi } from '@/lib/api';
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

export async function salvarBlocoModelo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id');
    const corpo = {
      nome: txt(fd, 'nome') ?? '',
      descricao: txt(fd, 'descricao'),
      conteudo: (fd.get('conteudo') as string) ?? '',
    };
    if (id) await api.editarBlocoModelo(id, corpo);
    else await api.criarBlocoModelo(corpo);
    refresh();
    return { ok: id ? 'Bloco atualizado. A mudança já vale em todos os modelos que o citam.' : 'Bloco criado.' };
  });
}

export async function excluirBlocoModelo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirBlocoModelo(txt(fd, 'id')!, txt(fd, 'forcar') === 'sim');
    refresh();
    return { ok: 'Bloco excluído.' };
  });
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

// --- Documentos, segunda rodada (backlog 161 a 170) -----------------------------------------

export async function organizarDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.organizarDocumento(txt(fd, 'id')!, { pasta: txt(fd, 'pasta') ?? '', etiquetas: txt(fd, 'etiquetas') ?? '', descricao: txt(fd, 'descricao') ?? '' });
    refresh();
    return { ok: 'Pasta e etiquetas salvas.' };
  });
}

export async function enviarNovaVersao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('arquivo');
    if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Escolha o arquivo da nova versão.' };
    const r = await api.novaVersao(txt(fd, 'id')!, {
      arquivoNome: arquivo.name, mime: arquivo.type, nota: txt(fd, 'nota'), arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
    });
    refresh();
    return { ok: `Versão ${r.versao} enviada. A anterior continua guardada.` };
  });
}

/** OCR melhor (backlog 426): troca pela versão endireitada; a torta fica no histórico. */
export async function salvarVersaoEndireitada(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.salvarEndireitado(txt(fd, 'id')!);
    refresh();
    return { ok: `Versão ${r.versao} guardada com ${r.paginasEndireitadas} página(s) endireitada(s). A torta continua nas versões.` };
  });
}

export async function lerDeNovoOcr(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.refazerOcr(txt(fd, 'id')!);
    refresh();
    return { ok: 'O documento será lido de novo em segundo plano, em alguns minutos.' };
  });
}

export async function converterParaPdf(_: Estado, fd: FormData): Promise<Estado> {
  let novo = '';
  const r = await tentar(async () => {
    const c = await api.documentoParaPdf(txt(fd, 'id')!);
    novo = c.id;
    return { ok: c.fiel ? 'PDF criado.' : 'PDF criado (conversão simples: confira tabelas e imagens).' };
  });
  if (novo) redirect(`/documento/${novo}?convertido=${r?.ok?.includes('simples') ? 'simples' : 'fiel'}`);
  return r;
}

export async function assinarComCertificado(_: Estado, fd: FormData): Promise<Estado> {
  let novo = '';
  const r = await tentar(async () => {
    const arquivo = fd.get('certificado');
    if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Escolha o arquivo do certificado A1 (.pfx ou .p12).' };
    const senha = fd.get('senha');
    const a = await api.assinarIcp(txt(fd, 'id')!, {
      certificadoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'), senha: typeof senha === 'string' ? senha : '', motivo: txt(fd, 'motivo'),
    });
    novo = a.id;
    return { ok: `Assinado por ${a.certificado.titular}.` };
  });
  if (novo) redirect(`/documento/${novo}`);
  return r;
}

export async function resumirComIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.resumirDocumento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Resumo pronto.' };
  });
}

export async function revisarContratoComIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.revisarContrato(txt(fd, 'id')!);
    refresh();
    return { ok: 'Revisão pronta.' };
  });
}

export async function marcarRascunhoRevisado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.marcarRevisado(txt(fd, 'id')!);
    refresh();
    return { ok: 'Marcado como revisado.' };
  });
}

export async function perguntarAoAcervo(_: unknown, fd: FormData): Promise<{ erro?: string; resposta?: import('@/lib/api').RespostaAcervo; pergunta?: string }> {
  const pergunta = txt(fd, 'pergunta') ?? '';
  try {
    return { pergunta, resposta: await api.perguntarAcervo({ pergunta, processoId: txt(fd, 'processoId') }) };
  } catch (erro) {
    if (erro instanceof ErroApi) return { pergunta, erro: erro.message };
    throw erro;
  }
}

export async function digitalizarFotos(_: Estado, fd: FormData): Promise<Estado> {
  let novo = '';
  const r = await tentar(async () => {
    const fotos = fd.getAll('fotos').filter((a): a is File => a instanceof File && a.size > 0);
    if (!fotos.length) return { erro: 'Tire ao menos uma foto.' };
    const imagens = await Promise.all(fotos.map(async (f) => Buffer.from(await f.arrayBuffer()).toString('base64')));
    const d = await api.digitalizar({ processoId: txt(fd, 'processoId'), pessoaId: txt(fd, 'pessoaId'), nome: txt(fd, 'nome'), descricao: txt(fd, 'descricao'), imagens });
    novo = d.id;
    return { ok: `${d.paginas} página(s) guardada(s).` };
  });
  if (novo) redirect(`/documento/${novo}?digitalizado=1`);
  return r;
}

export async function pedirRascunhoIa(_: Estado, fd: FormData): Promise<Estado> {
  let novo = '';
  const r = await tentar(async () => {
    const d = await api.rascunhoIa(txt(fd, 'intimacaoId')!, { modeloId: txt(fd, 'modeloId'), instrucoes: txt(fd, 'instrucoes') });
    novo = d.id;
    return { ok: 'Rascunho pronto.' };
  });
  if (novo) redirect(`/documento/${novo}`);
  return r;
}

export async function salvarPontosRevisao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.definirPontosRevisao(txt(fd, 'pontos') ?? '');
    refresh();
    return { ok: `${r.pontos.length} ponto(s) salvos.` };
  });
}

export async function previaModeloTexto(conteudo: string, origem: { processoId?: string; pessoaId?: string }) {
  try {
    return await api.previaModeloTexto({ conteudo, ...origem });
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível montar a prévia.' };
  }
}


// --- Assinatura própria do SciAdv e validação pública (backlog 420) -------------------------

export async function criarAssinaturaSciadvAcao(
  documentoId: string,
  corpo: { signatarios: { nome: string; email?: string; telefone?: string; documento?: string }[]; validadeDias?: number; mostrarSignatarios?: boolean },
): Promise<{ links: { nome: string; token: string; expiraEm: string }[] } | { erro: string }> {
  try {
    const r = await api.criarAssinaturaSciadv(documentoId, corpo);
    refresh();
    return { links: r.signatarios.map((s) => ({ nome: s.nome, token: s.token, expiraEm: s.expiraEm })) };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function aceitarAssinaturaPublica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const token = txt(fd, 'token')!;
    const r = await apiPublica.aceitarAssinatura(token, {
      documento: txt(fd, 'documento') ?? undefined,
      rubrica: txt(fd, 'rubrica') ?? undefined,
    });
    refresh();
    return {
      ok: r.concluida && r.codigoValidacao
        ? `Assinatura registrada. Todos assinaram — código de validação: ${r.codigoValidacao}.`
        : 'Assinatura registrada com sucesso.',
    };
  });
}

export async function recusarAssinaturaPublica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await apiPublica.recusarAssinatura(txt(fd, 'token')!, { motivo: txt(fd, 'motivo') ?? '' });
    refresh();
    return { ok: 'Recusa registrada.' };
  });
}

export async function conferirValidacaoPublica(
  codigo: string,
  sha256: string,
): Promise<{ integro: boolean | null; revogado: boolean; erro?: string }> {
  try {
    const r = await apiPublica.conferirValidacaoDocumento(codigo, { sha256 });
    return { integro: r.integro, revogado: !!r.revogado_em };
  } catch (erro) {
    if (erro instanceof ErroApi) return { integro: null, revogado: false, erro: erro.message };
    throw erro;
  }
}


// --- Integridade, lixeira, duplicados e links de documento com senha (427, 428, 429 e 434) ---

export async function restaurarItemLixeira(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.restaurarLixeira(txt(fd, 'tipo')!, txt(fd, 'id')!);
    refresh();
    return { ok: 'Item restaurado com sucesso.' };
  });
}

export async function salvarPrazoLixeira(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.definirPrazoLixeira(Number(txt(fd, 'dias')));
    refresh();
    return { ok: `Prazo de guarda da lixeira definido para ${r.prazoDias} dias.` };
  });
}

export async function esvaziarLixeiraAcao(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.esvaziarLixeira();
    refresh();
    return { ok: r.documentosEliminados ? `${r.documentosEliminados} documento(s) vencido(s) eliminado(s).` : 'Nenhum documento vencido para eliminar.' };
  });
}

export async function mesclarDuplicadoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const tipo = txt(fd, 'tipo') as 'pessoa' | 'processo';
    await api.mesclarDuplicados({ tipo, principalId: txt(fd, 'principalId')!, secundarioId: txt(fd, 'secundarioId')! });
    refresh();
    return { ok: 'Cadastros juntados. O histórico foi preservado e a mesclagem pode ser revertida abaixo.' };
  });
}

export async function reverterMesclagemAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.reverterMesclagem(txt(fd, 'id')!);
    refresh();
    return { ok: `Mesclagem revertida (${r.revertidos} vínculo(s) devolvido(s)).` };
  });
}

export async function conferirIntegridadeArquivosAcao(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.conferirIntegridadeArquivos();
    refresh();
    return r.ok
      ? { ok: `Conferência concluída: ${r.verificados} arquivo(s) íntegro(s).` }
      : { erro: `Encontrados ${r.problemas.length} problema(s) em ${r.verificados} arquivo(s).` };
  });
}

export async function criarLinkDocumentoAcao(
  documentoId: string,
  corpo: { destinatario?: string; validadeDias?: number; senha?: string },
): Promise<{ token: string; expiraEm: string; exigeSenha: boolean } | { erro: string }> {
  try {
    const r = await api.criarLinkDocumento(documentoId, corpo);
    refresh();
    return { token: r.token, expiraEm: r.expiraEm, exigeSenha: r.exigeSenha };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function revogarLinkDocumentoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.revogarLinkDocumento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Link revogado.' };
  });
}
