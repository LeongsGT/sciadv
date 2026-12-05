'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Financeiro, terceira rodada (backlog 251 a 260) ----------------------------------------------

const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const arquivo = async (fd: FormData, campo: string) => {
  const a = fd.get(campo);
  return a instanceof File && a.size > 0 ? { arquivoNome: a.name, mime: a.type, arquivoBase64: Buffer.from(await a.arrayBuffer()).toString('base64') } : null;
};

export async function anexarBoleto(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const a = await arquivo(fd, 'arquivo');
    await api.anexarBoleto(txt(fd, 'id')!, { ...(a ?? {}), codigoBarras: txt(fd, 'codigoBarras') });
    refresh();
    return { ok: 'Boleto guardado.' };
  });
}

export async function definirLimiteAprovacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.limiteAprovacao(txt(fd, 'limite') ?? null);
    refresh();
    return { ok: r.limite === null ? 'Aprovação desligada.' : `Despesas a partir de ${reais(r.limite)} esperam a aprovação do sócio.` };
  });
}

export async function decidirAprovacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.decidirAprovacao(txt(fd, 'id')!, txt(fd, 'decisao')!, txt(fd, 'motivo'));
    refresh();
    return { ok: r.aprovacao === 'aprovada' ? 'Aprovada: já pode ser paga.' : 'Recusada.' };
  });
}

export async function salvarConfigImpostos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.configImpostos({ regime: txt(fd, 'regime'), aliquotaSimples: txt(fd, 'aliquotaSimples'), issAliquota: txt(fd, 'issAliquota'), issFixoMensal: txt(fd, 'issFixoMensal'), issDia: txt(fd, 'issDia') });
    refresh();
    return { ok: 'Regime salvo. As provisões foram recalculadas.' };
  });
}

export async function lancarImpostos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.lancarImpostos(txt(fd, 'competencia')!);
    refresh();
    return { ok: r.lancados ? `${r.lancados} guia(s) lançada(s) em A pagar.` : 'Nada novo a lançar nesta competência.' };
  });
}

export async function fecharMes(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.fecharMes(txt(fd, 'mes')!);
    refresh();
    return { ok: `Mês fechado.${r.aviso ? ` Atenção: ${r.aviso}` : ''}` };
  });
}

export async function reabrirMes(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.reabrirMes(txt(fd, 'mes')!, txt(fd, 'motivo') ?? '');
    refresh();
    return { ok: 'Mês reaberto. Feche de novo depois do ajuste.' };
  });
}

export async function ligarRelatorioMensal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.ligarRelatorioMensal(fd.get('ligado') === 'on');
    refresh();
    return { ok: r.ligado ? 'Os sócios recebem o relatório todo começo de mês.' : 'Relatório mensal desligado.' };
  });
}

export async function enviarRelatorioMensal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarRelatorioMensal(txt(fd, 'mes')!);
    refresh();
    return r.enviados ? { ok: `Enviado a ${r.enviados} sócio(s).` } : { erro: 'Não foi enviado: confira o e-mail do escritório em Configurações.' };
  });
}

export async function definirOrcamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const meses = Array.from({ length: 12 }, (_x, i) => String(fd.get(`m${i + 1}`) ?? '').trim());
    const r = await api.definirOrcamento(meses.some(Boolean)
      ? { ano: txt(fd, 'ano'), centroId: txt(fd, 'centroId'), natureza: txt(fd, 'natureza'), valores: meses }
      : { ano: txt(fd, 'ano'), centroId: txt(fd, 'centroId'), natureza: txt(fd, 'natureza'), anual: txt(fd, 'anual') });
    refresh();
    return { ok: `Orçamento salvo: ${reais(r.total)} no ano.` };
  });
}

export async function criarHonorarioFase(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarHonorarioFase(txt(fd, 'processoId')!, { fase: txt(fd, 'fase'), descricao: txt(fd, 'descricao'), valor: txt(fd, 'valor'), prazoDias: txt(fd, 'prazoDias') });
    refresh();
    return { ok: 'Parcela cadastrada: é lançada quando o processo entrar na fase.' };
  });
}

export async function faturarHonorarioFase(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.faturarHonorarioFase(txt(fd, 'id')!);
    refresh();
    return { ok: 'Lançada em A receber.' };
  });
}

export async function apagarHonorarioFase(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarHonorarioFase(txt(fd, 'id')!);
    refresh();
    return { ok: 'Parcela removida.' };
  });
}

export async function definirQuotas(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const quotas = fd.getAll('usuarioId').map((u, i) => ({ usuarioId: String(u), percentual: String(fd.getAll('percentual')[i] ?? '') })).filter((q) => q.percentual.trim());
    await api.definirQuotas(quotas);
    refresh();
    return { ok: 'Quotas salvas.' };
  });
}

export async function registrarDistribuicao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.registrarDistribuicao({ de: txt(fd, 'de'), ate: txt(fd, 'ate'), reservaPercentual: txt(fd, 'reservaPercentual'), observacao: txt(fd, 'observacao') });
    refresh();
    return { ok: `Distribuição de ${reais(r.distribuido)} registrada.` };
  });
}

export async function criarCartao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarCartao({ nome: txt(fd, 'nome'), final: txt(fd, 'final'), diaVencimento: txt(fd, 'diaVencimento') });
    refresh();
    return { ok: 'Cartão cadastrado.' };
  });
}

export async function importarFatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const a = await arquivo(fd, 'arquivo');
    if (!a) return { erro: 'Escolha o arquivo da fatura (OFX ou CSV).' };
    const r = await api.importarFatura(txt(fd, 'cartaoId')!, a);
    refresh();
    return { ok: `${r.novos} item(ns) novo(s)${r.repetidos ? `, ${r.repetidos} já importado(s)` : ''}${r.ignorados ? `, ${r.ignorados} pagamento(s) ou estorno(s) ignorado(s)` : ''}.` };
  });
}

export async function acaoItemFatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const acao = txt(fd, 'acao') as 'conciliar' | 'lancar' | 'ignorar';
    await api.itemFatura(txt(fd, 'id')!, acao, { lancamentoId: txt(fd, 'lancamentoId'), categoria: txt(fd, 'categoria') });
    refresh();
    return { ok: { conciliar: 'Conciliado.', lancar: 'Despesa lançada como paga no cartão.', ignorar: 'Ignorado.' }[acao] };
  });
}
