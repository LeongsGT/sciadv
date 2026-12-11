'use server';

import { refresh } from 'next/cache';
import { api, apiPublica } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Cliente empresa e departamento jurídico (backlog 386 a 400).

export async function criarOrcamentoCaso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarOrcamentoCaso({
      pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId'), titulo: txt(fd, 'titulo'),
      escopo: txt(fd, 'escopo'), horasPrevistas: txt(fd, 'horasPrevistas'),
      valorPrevisto: txt(fd, 'valorPrevisto'), avisoPct: txt(fd, 'avisoPct'),
    });
    refresh();
    return { ok: 'Orçamento guardado em rascunho. Mande ao cliente quando estiver pronto.' };
  });
}

export async function moverOrcamentoCaso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.moverOrcamentoCaso(txt(fd, 'id')!, {
      estado: txt(fd, 'estado'), aprovadoPor: txt(fd, 'aprovadoPor'), motivo: txt(fd, 'motivo'),
    });
    refresh();
    return {
      ok: r.estado === 'aprovado'
        ? 'Orçamento aprovado. A partir daqui o sistema avisa quando o trabalho chegar no limite.'
        : `Orçamento marcado como ${r.estado}.`,
    };
  });
}

export async function pedirAprovacaoCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.pedirAprovacao({
      pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId'), demandaId: txt(fd, 'demandaId'),
      tipo: txt(fd, 'tipo'), titulo: txt(fd, 'titulo'), justificativa: txt(fd, 'justificativa'),
      valor: txt(fd, 'valor'), prazo: txt(fd, 'prazo'),
    });
    refresh();
    return { ok: r.recado };
  });
}

export async function registrarDecisaoCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.decidirAprovacaoAqui(txt(fd, 'id')!, {
      estado: txt(fd, 'estado'), decididaPor: txt(fd, 'decididaPor'), resposta: txt(fd, 'resposta'),
    });
    refresh();
    return { ok: r.estado === 'aprovada' ? 'Autorização registrada.' : 'Recusa registrada.' };
  });
}

export async function criarDemanda(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarDemanda({
      pessoaId: txt(fd, 'pessoaId'), tipo: txt(fd, 'tipo'), titulo: txt(fd, 'titulo'),
      descricao: txt(fd, 'descricao'), solicitante: txt(fd, 'solicitante'),
      responsavelId: txt(fd, 'responsavelId'), orcamentoId: txt(fd, 'orcamentoId'), prazo: txt(fd, 'prazo'),
    });
    refresh();
    const quando = r.prazoCombinado
      ? ` O prazo combinado de resposta vence em ${new Date(r.prazoCombinado.resposta).toLocaleString('pt-BR')}.`
      : ' Este tipo não tem prazo combinado com o cliente.';
    return { ok: `Demanda na fila.${quando}` };
  });
}

export async function alterarDemanda(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = {};
    for (const campo of ['estado', 'responsavelId', 'prazo', 'titulo', 'descricao', 'entrega', 'orcamentoId'] as const) {
      const v = fd.get(campo);
      if (typeof v === 'string') corpo[campo] = v;
    }
    const r = await api.alterarDemanda(txt(fd, 'id')!, corpo);
    refresh();
    return {
      ok: r.estado === 'entregue' ? 'Demanda entregue.'
        : r.primeira_resposta_em ? 'Demanda atualizada. A primeira resposta já está registrada.' : 'Demanda atualizada.',
    };
  });
}

export async function apagarDemanda(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarDemanda(txt(fd, 'id')!);
    refresh();
    return { ok: 'Demanda apagada.' };
  });
}

export async function salvarConfigFatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigFatura({
      lawFirmId: txt(fd, 'lawFirmId'), lawFirmCnpj: txt(fd, 'lawFirmCnpj'), moeda: txt(fd, 'moeda') ?? 'BRL',
    });
    refresh();
    return { ok: 'Dados do faturamento guardados.' };
  });
}

export async function criarCanalDenuncia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarCanalDenuncia({
      nome: txt(fd, 'nome'), pessoaId: txt(fd, 'pessoaId'),
      aceitaAnonima: fd.get('aceitaAnonima') !== 'nao', textoAbertura: txt(fd, 'textoAbertura'),
    });
    refresh();
    return { ok: `Canal aberto. O endereço é /denuncia/${r.token} — copie agora: ele não aparece de novo.` };
  });
}

export async function mexerCanalDenuncia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.mexerCanalDenuncia(txt(fd, 'id')!, fd.get('ativo') === 'sim');
    refresh();
    return { ok: r.ativo ? 'Canal religado.' : 'Canal desligado: não recebe mais denúncia.' };
  });
}

export async function mexerDenuncia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = {};
    for (const campo of ['estado', 'apuradorId', 'categoria', 'conclusao', 'retorno'] as const) {
      const v = fd.get(campo);
      if (typeof v === 'string') corpo[campo] = v;
    }
    await api.mexerDenuncia(txt(fd, 'id')!, corpo);
    refresh();
    return { ok: 'Denúncia atualizada.' };
  });
}

export async function registrarPassoDenuncia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.passoDenuncia(txt(fd, 'id')!, txt(fd, 'oQue')!);
    refresh();
    return { ok: 'Passo registrado.' };
  });
}

export async function marcarReuniaoCarteira(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarReuniaoCarteira(txt(fd, 'pessoaId')!, {
      dataHora: txt(fd, 'dataHora'), participantes: txt(fd, 'participantes'),
    });
    refresh();
    return { ok: 'Reunião marcada com a pauta do sistema. Ela fica congelada como está agora.' };
  });
}

export async function fecharReuniaoCarteira(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    // Os compromissos chegam em linhas: "o que | de quem | prazo".
    const compromissos = (txt(fd, 'compromissos') ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [oQue, deQuem, prazo] = l.split('|').map((x) => x.trim());
      return {
        oQue, deQuem: deQuem === 'cliente' ? 'cliente' : 'nosso',
        prazo: prazo && /^\d{4}-\d{2}-\d{2}$/.test(prazo) ? prazo : undefined,
        responsavelId: txt(fd, 'responsavelId'),
      };
    });
    const r = await api.fecharReuniaoCarteira(txt(fd, 'id')!, { ata: txt(fd, 'ata'), compromissos });
    refresh();
    return { ok: r.recado };
  });
}

export async function ligarModoJuridicoInterno(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.modoJuridicoInterno(fd.get('ligado') === 'sim');
    refresh();
    return { ok: r.recado };
  });
}

// --- Páginas abertas: canal de denúncia e portal da empresa (398, 394) -------------------------

export async function enviarDenuncia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await apiPublica.denunciar(txt(fd, 'token')!, {
      anonima: fd.get('anonima') !== 'nao',
      nome: txt(fd, 'nome'), contato: txt(fd, 'contato'),
      categoria: txt(fd, 'categoria') ?? 'outro', relato: txt(fd, 'relato'),
    });
    refresh();
    return { ok: `Recebido. O seu protocolo é ${r.protocolo}. ${r.recado}` };
  });
}

export async function consultarDenuncia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await apiPublica.acompanharDenuncia(txt(fd, 'token')!, txt(fd, 'protocolo')!);
    const estado: Record<string, string> = {
      recebida: 'recebida, ainda não começou a apuração',
      em_apuracao: 'em apuração',
      procedente: 'concluída: os fatos foram confirmados',
      improcedente: 'concluída: os fatos não foram confirmados',
      arquivada: 'arquivada',
    };
    return { ok: `Situação: ${estado[r.estado] ?? r.estado}.${r.retorno ? ` ${r.retorno}` : ''}` };
  });
}

export async function decidirAprovacaoNoPortal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await apiPublica.decidirAprovacaoPortal(txt(fd, 'token')!, txt(fd, 'id')!, {
      aprovar: fd.get('aprovar') === 'sim',
      quem: txt(fd, 'quem'), resposta: txt(fd, 'resposta'),
    });
    refresh();
    return { ok: r.recado };
  });
}

/** Satisfação do cliente empresa (399): manda agora ao sócio responsável o resumo do mês anterior. */
export async function enviarSatisfacaoAgora(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const reenviar = fd.get('reenviar') === 'sim';
    const r = await api.enviarSatisfacao(txt(fd, 'id')!, txt(fd, 'mes') ?? undefined, reenviar);
    // O resumo deste mês já tinha saído: dizer isso é mais útil que inventar um "enviado" falso.
    if (r.jaEnviado) return { ok: r.aviso ?? `O resumo de ${r.mes} já foi enviado ao sócio responsável.` };
    if (r.destinatarios === 0) return { ok: `Nenhum sócio ativo para receber o resumo de ${r.mes}.` };
    return {
      ok: `Resumo de ${r.mes} enviado a ${r.destinatarios} sócio(s)`
        + (r.emails === 0
          ? ' pelo SciAdv. O e-mail não saiu (não configurado ou fora do ar) e o SciAdv vai tentar de novo.'
          : r.emails < r.destinatarios
            ? `, no SciAdv; o e-mail saiu para ${r.emails} deles e o SciAdv vai tentar o resto.`
            : ', no SciAdv e por e-mail.'),
    };
  });
}

/** Contrato do cliente (392): manda o PDF para assinar pelo SciAdv; quem tem e-mail recebe o link. */
export async function enviarContratoParaAssinar(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const contratoId = txt(fd, 'contratoId');
    const documentoId = txt(fd, 'documentoId');
    if (!contratoId || !documentoId) return { erro: 'Escolha o contrato e o PDF.' };
    const nome = txt(fd, 'nome');
    const email = txt(fd, 'email');
    const r = await api.enviarContratoAssinatura(contratoId, { documentoId, ...(nome ? { signatarios: [{ nome, email: email ?? undefined }] } : {}) });
    refresh();
    const s = r.signatarios[0];
    return { ok: s?.enviado ? `Enviado: ${s.nome} recebeu o link por e-mail.` : `Pronto para assinar. Mande este link a ${s?.nome ?? 'quem assina'}: ${s?.link ?? ''}` };
  });
}
