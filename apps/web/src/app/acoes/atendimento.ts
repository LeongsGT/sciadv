'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, apiPublica } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Atendimento e captação (backlog 301 a 320) ------------------------------------------------

const NOMES: Record<string, string> = { portal: 'portal', email: 'e-mail', whatsapp: 'WhatsApp', telefone: 'telefone', presencial: 'atendimento' };

const resumo = (canais: { canal: string; ok: boolean; erro?: string }[]) => {
  const ok = canais.filter((c) => c.ok).map((c) => NOMES[c.canal] ?? c.canal);
  const falhas = canais.filter((c) => !c.ok).map((c) => `${NOMES[c.canal] ?? c.canal} (${c.erro})`);
  return { ok: ok.length ? `Enviado: ${ok.join(', ')}.` : undefined, erro: falhas.length ? `Não foi: ${falhas.join('; ')}.` : undefined };
};

export async function abrirConversa(_: Estado, fd: FormData): Promise<Estado> {
  let id = '';
  const r = await tentar(async () => {
    const c = await api.criarConversa({
      pessoaId: txt(fd, 'pessoaId'), canal: txt(fd, 'canal') ?? 'telefone', assunto: txt(fd, 'assunto'),
      processoId: txt(fd, 'processoId'), oportunidadeId: txt(fd, 'oportunidadeId'),
    });
    id = c.id;
    return null;
  });
  if (id) redirect(`/atendimento?aba=caixa&conversa=${id}`);
  return r;
}

export async function responderConversa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.responderConversa(txt(fd, 'id')!, txt(fd, 'texto') ?? '');
    refresh();
    return resumo(r.resultado);
  });
}

export async function anotarConversa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.anotarConversa(txt(fd, 'id')!, txt(fd, 'texto') ?? '');
    refresh();
    return { ok: 'Anotado na conversa.' };
  });
}

export async function enviarModeloConversa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarModeloConversa(txt(fd, 'id')!, {
      modeloId: txt(fd, 'modeloId')!, livres: fd.getAll('livres').map(String).filter(Boolean),
    });
    refresh();
    return { ok: `Modelo enviado: ${r.texto.slice(0, 120)}` };
  });
}

export async function mexerConversa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = {};
    if (txt(fd, 'estado')) corpo.estado = txt(fd, 'estado');
    if (fd.has('atendenteId')) corpo.atendenteId = txt(fd, 'atendenteId') ?? null;
    if (fd.has('processoId')) corpo.processoId = txt(fd, 'processoId') ?? null;
    if (fd.has('assunto')) corpo.assunto = txt(fd, 'assunto') ?? null;
    await api.mexerConversa(txt(fd, 'id')!, corpo);
    refresh();
    return { ok: 'Conversa atualizada.' };
  });
}

export async function triarConversa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.triarConversa(txt(fd, 'id')!, {
      area: txt(fd, 'area'), urgencia: txt(fd, 'urgencia'), comarca: txt(fd, 'comarca'), resumo: txt(fd, 'resumo'),
      doEscritorio: fd.get('doEscritorio') === 'sim' ? true : fd.get('doEscritorio') === 'nao' ? false : undefined,
    });
    refresh();
    return { ok: 'Triagem salva.' };
  });
}

export async function salvarConfigAtendimento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigAtendimento({
      diasSemana: fd.getAll('diasSemana').map((d) => Number(d)),
      horaInicio: txt(fd, 'horaInicio'), horaFim: txt(fd, 'horaFim'),
      foraHorarioAtivo: fd.get('foraHorarioAtivo') === 'on', foraHorarioTexto: txt(fd, 'foraHorarioTexto'),
      metaRespostaMin: Number(txt(fd, 'metaRespostaMin') ?? 60),
      triagemIa: fd.get('triagemIa') === 'on',
      distribuicao: txt(fd, 'distribuicao') ?? 'manual',
      retomadaDias: (txt(fd, 'retomadaDias') ?? '2, 7, 30').split(',').map((d) => Number(d.trim())).filter((n) => Number.isFinite(n)),
      avaliacaoAtiva: fd.get('avaliacaoAtiva') === 'on',
    });
    refresh();
    return { ok: 'Atendimento configurado.' };
  });
}

export async function salvarRodizio(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.salvarRodizio(fd.getAll('usuarios').map(String));
    refresh();
    return { ok: r.no_rodizio ? `${r.no_rodizio} pessoa(s) no rodízio.` : 'Rodízio sem ninguém: os leads ficam sem dono até alguém assumir.' };
  });
}

export async function salvarModeloWhatsapp(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarModeloWhatsapp({
      nome: txt(fd, 'nome'), rotulo: txt(fd, 'rotulo'), corpo: txt(fd, 'corpo'), idioma: txt(fd, 'idioma'),
      uso: txt(fd, 'uso'), campos: fd.getAll('campos').map(String).filter(Boolean),
    });
    refresh();
    return { ok: 'Modelo guardado.' };
  });
}

export async function ligarModeloWhatsapp(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.ligarModeloWhatsapp(txt(fd, 'id')!, txt(fd, 'ativo') === 'sim');
    refresh();
    return { ok: 'Modelo atualizado.' };
  });
}

// --- Captação ----------------------------------------------------------------------------------

export async function criarProposta(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const opcoes = [0, 1, 2].map((i) => ({
      nome: txt(fd, `nome${i}`), descricao: txt(fd, `descricao${i}`), entrada: txt(fd, `entrada${i}`),
      parcelas: Number(txt(fd, `parcelas${i}`) ?? 1), valorParcela: txt(fd, `valorParcela${i}`), exitoPct: txt(fd, `exitoPct${i}`),
    })).filter((o) => o.nome);
    await api.criarProposta({ oportunidadeId: txt(fd, 'oportunidadeId'), validade: txt(fd, 'validade'), opcoes });
    refresh();
    return { ok: 'Proposta criada. Agora envie para o cliente.' };
  });
}

export async function enviarProposta(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarProposta(txt(fd, 'id')!, txt(fd, 'canal') ?? 'whatsapp');
    refresh();
    const envio = resumo(r.resultado);
    // O link existe mesmo quando o canal falha: a pessoa copia e manda à mão, em vez de refazer.
    return envio.erro
      ? { erro: `${envio.erro} O link para mandar à mão: ${r.link}` }
      : { ok: `${envio.ok ?? ''} Link: ${r.link}`.trim() };
  });
}

export async function fecharProposta(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const opcao = txt(fd, 'opcao');
    const r = await api.fecharProposta(txt(fd, 'id')!, opcao === undefined ? undefined : Number(opcao));
    refresh();
    return { ok: `Contrato criado e ${r.lancamentos.length} lançamento(s) no financeiro${r.comissaoId ? ', com a comissão do parceiro' : ''}.` };
  });
}

export async function mexerProposta(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.mexerProposta(txt(fd, 'id')!, { estado: txt(fd, 'estado'), motivoRecusa: txt(fd, 'motivoRecusa') });
    refresh();
    return { ok: 'Proposta atualizada.' };
  });
}

export async function calcularScore(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.calcularScore(txt(fd, 'id')!);
    refresh();
    return { ok: `Score ${r.nota.toFixed(0)} de 100 (confiança ${r.confianca}): ${r.pontos.map((p) => `${p.rotulo}: ${p.valor}`).join(' · ')}` };
  });
}

export async function salvarOrigem(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarOrigem(txt(fd, 'id')!, {
      campanha: txt(fd, 'campanha'), anuncio: txt(fd, 'anuncio'), utm_source: txt(fd, 'utm_source'),
      utm_medium: txt(fd, 'utm_medium'), utm_campaign: txt(fd, 'utm_campaign'), termo: txt(fd, 'termo'), pagina: txt(fd, 'pagina'),
    });
    refresh();
    return { ok: 'Origem guardada.' };
  });
}

export async function salvarParceiro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarParceiro({ pessoaId: txt(fd, 'pessoaId'), comissaoPct: txt(fd, 'comissaoPct') ?? '0', observacao: txt(fd, 'observacao') });
    refresh();
    return { ok: 'Parceiro guardado.' };
  });
}

export async function indicarPorParceiro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.indicar({ parceiroId: txt(fd, 'parceiroId'), oportunidadeId: txt(fd, 'oportunidadeId') });
    refresh();
    return { ok: 'Indicação ligada ao lead. A comissão nasce quando a proposta for fechada.' };
  });
}

export async function mandarLinkNaConversa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.mandarLinkNaConversa(txt(fd, 'id')!, { tipo: (txt(fd, 'tipo') ?? 'cobranca') as 'cobranca', alvoId: txt(fd, 'alvoId')! });
    refresh();
    const envio = resumo(r.resultado);
    return { ok: `${envio.ok ?? 'Link registrado na conversa.'}`, erro: envio.erro };
  });
}

// --- 320: publicidade --------------------------------------------------------------------------

export async function guardarPublicidade(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.guardarPublicidade({ titulo: txt(fd, 'titulo'), onde: txt(fd, 'onde'), texto: txt(fd, 'texto') });
    refresh();
    return r.pontos.length
      ? { erro: `${r.pontos.length} ponto(s) a olhar: ${r.pontos.map((p) => p.regra).join(', ')}.` }
      : { ok: 'Nenhum ponto levantado pelo Provimento 205/2021.' };
  });
}

export async function decidirPublicidade(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.decidirPublicidade(txt(fd, 'id')!, txt(fd, 'decisao') ?? 'ajustar');
    refresh();
    return { ok: 'Decisão registrada.' };
  });
}

// --- 313 e 315: respostas do cliente, sem login ------------------------------------------------

export async function responderPropostaPublica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const aceita = fd.get('aceita') === 'sim';
    await apiPublica.responderProposta(txt(fd, 'token')!, {
      aceita, ...(aceita ? { opcao: Number(txt(fd, 'opcao') ?? 0) } : {}), motivo: txt(fd, 'motivo'),
    });
    refresh();
    return { ok: aceita ? 'Obrigado! O escritório já foi avisado e entra em contato.' : 'Obrigado por responder. O escritório foi avisado.' };
  });
}

export async function darNotaAtendimento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await apiPublica.darNotaAtendimento(txt(fd, 'token')!, { nota: Number(txt(fd, 'nota') ?? 0), comentario: txt(fd, 'comentario') });
    refresh();
    return { ok: 'Obrigado pela resposta!' };
  });
}
