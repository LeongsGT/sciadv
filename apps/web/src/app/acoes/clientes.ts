'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Clientes ------------------------------------------------------------------

const CAMPOS_CLIENTE = ['nome', 'tipo', 'documento', 'email', 'telefone', 'whatsapp', 'rg', 'nascimento', 'nacionalidade',
  'estadoCivil', 'profissao', 'representante', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'observacoes'];

/** Campos do formulário; na edição, vazio vira null (para apagar o que havia). */
const corpoCliente = (fd: FormData, edicao: boolean) =>
  Object.fromEntries(CAMPOS_CLIENTE.filter((c) => fd.has(c)).map((c) => [c, txt(fd, c) ?? (edicao ? null : undefined)]));

export async function criarCliente(_: Estado, fd: FormData): Promise<Estado> {
  let id = '';
  const r = await tentar(async () => {
    ({ id } = await api.criarCliente(corpoCliente(fd, false)));
  });
  if (r?.erro) return r;
  redirect(`/clientes/${id}`);
}

export async function editarCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = corpoCliente(fd, true);
    if (fd.has('ativo')) corpo.ativo = fd.get('ativo') === 'true';
    await api.editarCliente(txt(fd, 'id')!, corpo);
    refresh();
    return { ok: 'Cadastro salvo.' };
  });
}

export async function registrarAtendimento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.registrarAtendimento(txt(fd, 'id')!, {
      canal: txt(fd, 'canal'), resumo: txt(fd, 'resumo'), processoId: txt(fd, 'processoId'), dataHora: txt(fd, 'dataHora'),
    });
    refresh();
    return { ok: 'Atendimento registrado.' };
  });
}

/** Endereço pelo CEP; sem resultado, devolve null e a pessoa digita. */
export async function buscarCep(cep: string) {
  const n = cep.replace(/\D/g, '');
  if (n.length !== 8) return null;
  try {
    const r = await api.cep(n);
    return r.encontrado ? r : null;
  } catch {
    return null;
  }
}

// --- Portal do cliente e celular (backlog 94 e 15) --------------------------------------------

/** Gera o link do portal; devolve o token só esta vez (a tela monta o endereço). */
export async function gerarLinkPortal(pessoaId: string, validadeDias: number): Promise<{ token?: string; expiraEm?: string; erro?: string }> {
  try {
    const r = await api.gerarLinkPortal(pessoaId, validadeDias);
    refresh();
    return { token: r.token, expiraEm: r.expiraEm };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function revogarLinkPortal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.revogarLinkPortal(txt(fd, 'id')!);
    refresh();
    return { ok: 'Link desligado: o cliente não entra mais por ele.' };
  });
}

export async function compartilharDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const sim = fd.get('compartilhar') === 'sim';
    await api.compartilharDocumento(txt(fd, 'id')!, sim);
    refresh();
    return { ok: sim ? 'O cliente vê este documento no portal.' : 'Documento tirado do portal.' };
  });
}

export async function chavePush(): Promise<string | null> {
  return api.chavePush().then((r) => r.chave).catch(() => null);
}

export async function inscreverPush(inscricao: object, aparelho: string): Promise<Estado> {
  return tentar(async () => {
    await api.inscreverPush({ inscricao, aparelho });
    refresh();
    return { ok: 'Notificações ligadas neste aparelho.' };
  });
}

export async function desligarPush(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desinscreverPush({ id: txt(fd, 'id'), endpoint: txt(fd, 'endpoint') });
    refresh();
    return { ok: 'Notificações desligadas.' };
  });
}

export async function testarPush(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.testarPush();
    return { ok: `Notificação de teste enviada para ${r.enviados} aparelho(s).${r.removidos ? ` ${r.removidos} aparelho(s) desligado(s) foram tirados.` : ''}` };
  });
}

// --- Contatos, importação e captação (backlog 25, 29, 31) -----------------------------

const corpoContato = (fd: FormData) => ({
  nome: txt(fd, 'nome'), documento: txt(fd, 'documento') ?? '', oab: txt(fd, 'oab') ?? '', email: txt(fd, 'email') ?? '',
  telefone: txt(fd, 'telefone') ?? '', observacoes: txt(fd, 'observacoes') ?? '',
  categorias: fd.getAll('categorias').filter((v): v is string => typeof v === 'string' && v !== ''),
});

export async function salvarContato(_: Estado, fd: FormData): Promise<Estado> {
  const id = txt(fd, 'id');
  let novo = '';
  const r = await tentar(async () => {
    if (id) await api.editarContato(id, corpoContato(fd));
    else novo = (await api.criarContato(corpoContato(fd))).id;
    refresh();
    return { ok: 'Contato salvo.' };
  });
  if (novo) redirect(`/contatos/${novo}`);
  return r;
}

export async function ligarContato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.ligarContato(txt(fd, 'processoId')!, {
      papel: txt(fd, 'papel'), pessoaId: txt(fd, 'pessoaId'), nome: txt(fd, 'nome'), oab: txt(fd, 'oab') ?? '',
      telefone: txt(fd, 'telefone') ?? '', observacao: txt(fd, 'observacao'),
    });
    refresh();
    return { ok: 'Incluído.' };
  });
}

export async function desligarContato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligarContato(txt(fd, 'processoId')!, txt(fd, 'pessoaId')!, txt(fd, 'papel')!);
    refresh();
    return null;
  });
}

export async function importarClientes(arquivoNome: string, arquivoBase64: string, confirmar: boolean) {
  try {
    const r = await api.importarClientes({ arquivoNome, arquivoBase64, confirmar });
    if (confirmar) refresh();
    return r;
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível ler a planilha.' };
  }
}

export async function novaOportunidade(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarOportunidade({
      titulo: txt(fd, 'titulo'), nome: txt(fd, 'nome'), telefone: txt(fd, 'telefone'), email: txt(fd, 'email'),
      origem: txt(fd, 'origem'), area: txt(fd, 'area'), valorEstimado: txt(fd, 'valorEstimado'), proximoContato: txt(fd, 'proximoContato'),
      observacoes: txt(fd, 'observacoes'), pessoaId: txt(fd, 'pessoaId'),
    });
    refresh();
    return { ok: 'Oportunidade registrada.' };
  });
}

export async function moverOportunidade(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const etapa = txt(fd, 'etapa');
    await api.editarOportunidade(txt(fd, 'id')!, {
      ...(etapa ? { etapa } : {}),
      ...(fd.has('motivoPerda') ? { motivoPerda: txt(fd, 'motivoPerda') } : {}),
      ...(fd.has('proximoContato') ? { proximoContato: txt(fd, 'proximoContato') ?? '' } : {}),
    });
    refresh();
    return { ok: etapa === 'fechado' ? 'Fechado: a pessoa agora é cliente.' : 'Atualizado.' };
  });
}
