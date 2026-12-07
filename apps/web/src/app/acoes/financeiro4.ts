'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Financeiro avançado (backlog 401 a 418).

export async function criarContaBancaria(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarContaBancaria({
      apelido: txt(fd, 'apelido'), instituicao: txt(fd, 'instituicao'),
      conta: txt(fd, 'conta'), tipo: txt(fd, 'tipo') ?? 'corrente',
    });
    refresh();
    return { ok: 'Conta cadastrada. O extrato por arquivo OFX já cai nela.' };
  });
}

export async function ligarOpenFinance(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.consentimentoConta(txt(fd, 'id')!, {
      consentimentoId: txt(fd, 'consentimentoId'), token: txt(fd, 'token'),
      consentimentoAte: txt(fd, 'consentimentoAte'), participanteId: txt(fd, 'participanteId'),
    });
    refresh();
    return { ok: r.recado };
  });
}

export async function puxarExtratoAgora(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.puxarExtrato();
    refresh();
    return { ok: r.recado };
  });
}

export async function apagarContaBancaria(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarContaBancaria(txt(fd, 'id')!);
    refresh();
    return { ok: 'Conta apagada.' };
  });
}

export async function salvarConciliacaoAutomatica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigConciliacao({
      automatica: fd.get('automatica') !== 'nao',
      folgaDias: Number(txt(fd, 'folgaDias') ?? 3),
      folgaCentavos: Number(txt(fd, 'folgaCentavos') ?? 0),
    });
    refresh();
    return { ok: 'Folga guardada.' };
  });
}

export async function conciliarAutomatico(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.conciliarAutomatico();
    refresh();
    return { ok: r.recado };
  });
}

export async function desfazerConciliacoesAutomaticas(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.desfazerConciliacoesAutomaticas();
    refresh();
    return { ok: r.recado };
  });
}

export async function lancarNoCaixa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.lancarNoCaixa({
      tipo: txt(fd, 'tipo'), valor: txt(fd, 'valor'), descricao: txt(fd, 'descricao'),
      categoria: txt(fd, 'categoria'), data: txt(fd, 'data'), processoId: txt(fd, 'processoId'),
    });
    refresh();
    return { ok: 'Lançado no caixa.' };
  });
}

export async function apagarDoCaixa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarDoCaixa(txt(fd, 'id')!);
    refresh();
    return { ok: 'Movimento apagado.' };
  });
}

export async function fecharCaixa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.fecharCaixa({
      dia: txt(fd, 'dia'), saldoContado: txt(fd, 'saldoContado'), observacao: txt(fd, 'observacao'),
    });
    refresh();
    const dif = r.diferenca;
    return {
      ok: dif === 0
        ? 'Caixa fechado: o dinheiro contado bate com o sistema.'
        : `Caixa fechado com diferença de ${Math.abs(dif).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} ${dif > 0 ? 'a mais' : 'a menos'}, registrada com a sua explicação.`,
    };
  });
}

export async function reabrirCaixa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.reabrirCaixa(txt(fd, 'dia')!);
    refresh();
    return { ok: r.recado };
  });
}

export async function criarAdiantamentoEquipe(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarAdiantamentoEquipe({
      usuarioId: txt(fd, 'usuarioId'), finalidade: txt(fd, 'finalidade'), valor: txt(fd, 'valor'),
      entregueEm: txt(fd, 'entregueEm'), forma: txt(fd, 'forma'),
      prazoPrestacao: txt(fd, 'prazoPrestacao'), processoId: txt(fd, 'processoId'),
    });
    refresh();
    return { ok: 'Adiantamento registrado. Quem recebeu presta contas por aqui.' };
  });
}

export async function lancarItemPrestacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.lancarItemPrestacao(txt(fd, 'id')!, {
      descricao: txt(fd, 'descricao'), valor: txt(fd, 'valor'), data: txt(fd, 'data'),
      categoria: txt(fd, 'categoria'), documentoId: txt(fd, 'documentoId'), processoId: txt(fd, 'processoId'),
    });
    refresh();
    return { ok: 'Item lançado. Anexe o recibo para a prestação valer.' };
  });
}

export async function prestarContas(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.prestarContas(txt(fd, 'id')!);
    refresh();
    return { ok: r.recado };
  });
}

export async function decidirPrestacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.decidirPrestacao(txt(fd, 'id')!, { estado: txt(fd, 'estado'), motivo: txt(fd, 'motivo') });
    refresh();
    return { ok: r.semRecibo ? `${r.recado} Atenção: ${r.semRecibo} item(ns) sem recibo anexado.` : r.recado };
  });
}

export async function criarTabelaHora(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    // As linhas chegam uma por linha: "senioridade | tipo | valor" (vazio = vale para todos).
    const itens = (txt(fd, 'linhas') ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [senioridade, tipoTrabalho, valorHora] = l.split('|').map((x) => x.trim());
      return {
        senioridade: senioridade || undefined,
        tipoTrabalho: tipoTrabalho || undefined,
        valorHora: valorHora ?? '',
      };
    });
    const r = await api.criarTabelaHora({
      nome: txt(fd, 'nome'), pessoaId: txt(fd, 'pessoaId'),
      vigenteDe: txt(fd, 'vigenteDe'), vigenteAte: txt(fd, 'vigenteAte'), itens,
    });
    refresh();
    return { ok: `Tabela guardada com ${r.linhas} linha(s).` };
  });
}

export async function apagarTabelaHora(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarTabelaHora(txt(fd, 'id')!);
    refresh();
    return { ok: 'Tabela apagada.' };
  });
}

export async function salvarProveito(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.salvarProveito(txt(fd, 'id')!, {
      base: txt(fd, 'base'), proveitoValor: txt(fd, 'proveitoValor'),
      proveitoDescricao: txt(fd, 'proveitoDescricao'),
    });
    refresh();
    return {
      ok: r.valor === null
        ? (r.avisos[0] ?? 'Guardado, mas ainda não dá para calcular o êxito.')
        : `Êxito calculado: ${r.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`,
    };
  });
}

export async function aplicarCorte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.aplicarCorte({ pessoaId: txt(fd, 'pessoaId'), politicaId: txt(fd, 'politicaId') });
    refresh();
    return { ok: `Aplicado: ${r.oQue.replace(/_/g, ' ')} (${r.diasAtraso} dias de atraso).` };
  });
}

export async function desfazerCorte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.desfazerCorte(txt(fd, 'pessoaId')!);
    refresh();
    return { ok: r.recado };
  });
}

export async function lancarLivroCaixa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.lancarLivroCaixa({
      tipo: txt(fd, 'tipo'), data: txt(fd, 'data'), valor: txt(fd, 'valor'),
      descricao: txt(fd, 'descricao'), categoria: txt(fd, 'categoria'), pagador: txt(fd, 'pagador'),
    });
    refresh();
    return { ok: 'Lançado no seu livro-caixa.' };
  });
}

export async function apagarLivroCaixa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarLivroCaixa(txt(fd, 'id')!);
    refresh();
    return { ok: 'Lançamento apagado.' };
  });
}

export async function assinarConferenciaDoMes(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const itens = (txt(fd, 'itens') ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      // "o que conferiu | sim/nao | observação"
      const [oQue, confere, observacao] = l.split('|').map((x) => x.trim());
      return { oQue, confere: (confere ?? 'sim').toLowerCase() !== 'nao', observacao };
    });
    const r = await api.assinarConferenciaDoMes(txt(fd, 'mes')!, { itens, observacao: txt(fd, 'observacao') });
    refresh();
    return { ok: `Conferência de ${r.mes} assinada, com ${r.itens} item(ns). A assinatura cobre os números deste momento.` };
  });
}

export async function salvarTextoRegua(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarTextoRegua({
      dia: Number(txt(fd, 'dia') ?? 0), canal: txt(fd, 'canal'),
      assunto: txt(fd, 'assunto'), texto: txt(fd, 'texto'),
    });
    refresh();
    return { ok: 'Texto guardado: aquele passo passa a usar o seu.' };
  });
}

export async function apagarTextoRegua(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.apagarTextoRegua(txt(fd, 'id')!);
    refresh();
    return { ok: r.recado };
  });
}

export async function salvarConfigNfse(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigNfse({
      municipioIbge: txt(fd, 'municipioIbge'), inscricaoMunicipal: txt(fd, 'inscricaoMunicipal'),
      codigoServico: txt(fd, 'codigoServico'), aliquotaIss: txt(fd, 'aliquotaIss'),
      regime: txt(fd, 'regime'), endereco: txt(fd, 'endereco'), certificadoId: txt(fd, 'certificadoId'),
    });
    refresh();
    return { ok: 'Dados da nota fiscal guardados.' };
  });
}
