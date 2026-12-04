'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, apiPublica, ErroApi } from '@/lib/api';
import { origemNavegador, tentar, txt, type Estado } from './_apoio';

// --- Clientes, atendimento e comunicação (backlog 181 a 190) ----------------------------------------

const resumoCanais = (canais: { canal: string; ok: boolean; erro?: string }[]) => {
  const nomes: Record<string, string> = { portal: 'portal', email: 'e-mail', whatsapp: 'WhatsApp' };
  const ok = canais.filter((c) => c.ok).map((c) => nomes[c.canal] ?? c.canal);
  const falhas = canais.filter((c) => !c.ok).map((c) => `${nomes[c.canal] ?? c.canal} (${c.erro})`);
  return { ok: ok.length ? `Enviado: ${ok.join(', ')}.` : undefined, erro: falhas.length ? `Não foi: ${falhas.join('; ')}.` : undefined };
};
const canaisDe = (fd: FormData) => fd.getAll('canais').map(String).join(',') || 'portal';

export async function gerarPreCadastro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.gerarPreCadastro({ nome: txt(fd, 'nome'), pessoaId: txt(fd, 'pessoaId'), validadeDias: Number(txt(fd, 'validadeDias') ?? 15) });
    refresh();
    return { ok: `${await origemNavegador()}/cadastro/${r.token}` };
  });
}

export async function aprovarPreCadastro(_: Estado, fd: FormData): Promise<Estado> {
  let pessoa = '';
  const r = await tentar(async () => {
    const a = await api.aprovarPreCadastro(txt(fd, 'id')!);
    pessoa = a.pessoaId;
    return { ok: 'Cliente cadastrado.' };
  });
  if (pessoa) redirect(`/clientes/${pessoa}`);
  return r;
}

export async function cancelarPreCadastro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarPreCadastro(txt(fd, 'id')!);
    refresh();
    return { ok: 'Link cancelado.' };
  });
}

export async function enviarMensagemCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarMensagemCliente(txt(fd, 'pessoaId')!, { texto: txt(fd, 'texto') ?? '', canais: canaisDe(fd), processoId: txt(fd, 'processoId') });
    refresh();
    return resumoCanais(r.canais);
  });
}

export async function salvarRecebimentoWhatsapp(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.definirRecebimentoWhatsapp({ appSecret: txt(fd, 'appSecret') ?? '', verifyToken: txt(fd, 'verifyToken') });
    refresh();
    return { ok: `Salvo. Na Meta, use o token de verificação "${r.verifyToken}".` };
  });
}

export async function verificarAvisos(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.verificarAvisos();
    refresh();
    return { ok: r.novos ? `${r.novos} aviso(s) novo(s) para aprovar.` : 'Nenhum andamento novo que mereça aviso.' };
  });
}

export async function enviarAvisoCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarAvisoCliente(txt(fd, 'id')!, { texto: txt(fd, 'texto'), canais: canaisDe(fd), pedirAvaliacao: fd.get('pedirAvaliacao') === 'on' });
    refresh();
    return resumoCanais(r.canais);
  });
}

export async function descartarAvisoCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.descartarAvisoCliente(txt(fd, 'id')!);
    refresh();
    return { ok: 'Descartado.' };
  });
}

export async function novoAvisoCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novoAvisoCliente(txt(fd, 'processoId')!, txt(fd, 'texto') ?? '');
    refresh();
    return { ok: 'Aviso guardado para revisar e enviar em Atendimento.' };
  });
}

export async function pedirAvaliacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.pedirAvaliacao(txt(fd, 'pessoaId')!, canaisDe(fd));
    refresh();
    const c = resumoCanais(r.canais);
    return { ok: `${c.ok ?? ''} Link: ${r.link}`.trim(), erro: c.erro };
  });
}

export async function novaDataCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novaDataCliente(txt(fd, 'pessoaId')!, { titulo: txt(fd, 'titulo') ?? '', data: txt(fd, 'data') ?? '', anual: fd.get('anual') === 'on' });
    refresh();
    return { ok: 'Data guardada.' };
  });
}

export async function apagarDataCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarDataCliente(txt(fd, 'id')!);
    refresh();
    return { ok: 'Removida.' };
  });
}

export async function salvarAgendaPublica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirAgendaPublica({
      ativa: fd.get('ativa') === 'on', titulo: txt(fd, 'titulo'), duracaoMin: Number(txt(fd, 'duracaoMin')), diasSemana: fd.getAll('diasSemana').map(String).join(','),
      horaInicio: txt(fd, 'horaInicio'), horaFim: txt(fd, 'horaFim'), antecedenciaHoras: Number(txt(fd, 'antecedenciaHoras')), janelaDias: Number(txt(fd, 'janelaDias')), modalidade: txt(fd, 'modalidade'),
    });
    refresh();
    return { ok: 'Sua agenda aberta foi salva.' };
  });
}

export async function salvarPaginaPublica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirPaginaPublica({ ativa: fd.get('ativa') === 'on', slug: txt(fd, 'slug'), endereco: txt(fd, 'endereco'), apresentacao: txt(fd, 'apresentacao'), areas: txt(fd, 'areas') });
    refresh();
    return { ok: 'Página do escritório salva.' };
  });
}

export async function gravarAtendimento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const audio = fd.get('audio');
    const temAudio = audio instanceof File && audio.size > 0;
    await api.gravarAtendimento(txt(fd, 'pessoaId')!, {
      consentimento: fd.get('consentimento') === 'on', comoConsentiu: txt(fd, 'comoConsentiu'), canal: txt(fd, 'canal'), resumo: txt(fd, 'resumo'),
      transcricao: txt(fd, 'transcricao'), processoId: txt(fd, 'processoId'),
      ...(temAudio ? { arquivoBase64: Buffer.from(await audio.arrayBuffer()).toString('base64'), mime: audio.type || 'audio/webm', arquivoNome: audio.name || 'gravacao.webm' } : {}),
    });
    refresh();
    return { ok: 'Atendimento registrado.' };
  });
}

// --- Páginas públicas (sem login) ------------------------------------------------------------------

const publicoTentar = async (fn: () => Promise<Estado>): Promise<Estado> => {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    return { erro: 'Não foi possível enviar. Tente de novo em instantes.' };
  }
};

async function arquivosDe(fd: FormData, campo: string) {
  return Promise.all(fd.getAll(campo).filter((a): a is File => a instanceof File && a.size > 0)
    .map(async (a) => ({ arquivoNome: a.name, mime: a.type, arquivoBase64: Buffer.from(await a.arrayBuffer()).toString('base64') })));
}

export async function enviarPreCadastroPublico(_: Estado, fd: FormData): Promise<Estado> {
  return publicoTentar(async () => {
    const campos = ['nome', 'documento', 'email', 'whatsapp', 'telefone', 'nascimento', 'rg', 'nacionalidade', 'estadoCivil', 'profissao', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf'];
    const dados = Object.fromEntries(campos.map((c) => [c, txt(fd, c)]).filter(([, v]) => v !== undefined));
    await apiPublica.enviarPreCadastro(txt(fd, 'token')!, { ...dados, aceite: fd.get('aceite') === 'on', arquivos: await arquivosDe(fd, 'arquivos') });
    return { ok: 'Recebemos seu cadastro. Obrigado! O escritório vai conferir e entrar em contato.' };
  });
}

export async function mensagemPortal(_: Estado, fd: FormData): Promise<Estado> {
  return publicoTentar(async () => {
    await apiPublica.mensagemPortal(txt(fd, 'token')!, { texto: txt(fd, 'texto') ?? '', processoId: txt(fd, 'processoId') });
    refresh();
    return { ok: 'Mensagem enviada ao escritório.' };
  });
}

export async function documentoPortal(_: Estado, fd: FormData): Promise<Estado> {
  return publicoTentar(async () => {
    const [a] = await arquivosDe(fd, 'arquivo');
    if (!a) return { erro: 'Escolha o arquivo.' };
    const r = await apiPublica.documentoPortal(txt(fd, 'token')!, { ...a, descricao: txt(fd, 'descricao'), processoId: txt(fd, 'processoId'), itemId: txt(fd, 'itemId') });
    refresh();
    return { ok: r.pedidoConcluido ? 'Recebemos tudo o que pedimos. Obrigado!' : 'Documento enviado ao escritório.' };
  });
}

export async function avaliarAtendimento(_: Estado, fd: FormData): Promise<Estado> {
  return publicoTentar(async () => {
    await apiPublica.avaliar(txt(fd, 'token')!, { nota: Number(txt(fd, 'nota')), comentario: txt(fd, 'comentario') });
    return { ok: 'Obrigado pela avaliação!' };
  });
}

export async function contatoEscritorio(_: Estado, fd: FormData): Promise<Estado> {
  return publicoTentar(async () => {
    await apiPublica.contatoEscritorio(txt(fd, 'slug')!, {
      nome: txt(fd, 'nome'), email: txt(fd, 'email'), telefone: txt(fd, 'telefone'), area: txt(fd, 'area'), mensagem: txt(fd, 'mensagem'),
      aceite: fd.get('aceite') === 'on', site: txt(fd, 'site'),
    });
    return { ok: 'Mensagem enviada. O escritório vai responder em breve.' };
  });
}

export async function agendarAtendimento(_: Estado, fd: FormData): Promise<Estado> {
  return publicoTentar(async () => {
    const r = await apiPublica.agendarEscritorio(txt(fd, 'slug')!, {
      usuarioId: txt(fd, 'usuarioId'), horario: txt(fd, 'horario'), nome: txt(fd, 'nome'), email: txt(fd, 'email'), telefone: txt(fd, 'telefone'),
      assunto: txt(fd, 'assunto'), aceite: fd.get('aceite') === 'on', site: txt(fd, 'site'),
    });
    const [d, h] = r.horario.split('T');
    return { ok: `Marcado com ${r.advogado} em ${d!.slice(8, 10)}/${d!.slice(5, 7)} às ${h}. O escritório vai confirmar por e-mail ou telefone.` };
  });
}
