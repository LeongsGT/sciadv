'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Financeiro ----------------------------------------------------------------

export async function criarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarLancamento({
      natureza: txt(fd, 'natureza'), categoria: txt(fd, 'categoria'), descricao: txt(fd, 'descricao'), valor: txt(fd, 'valor'),
      vencimento: txt(fd, 'vencimento'), parcelas: txt(fd, 'parcelas'), pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId'),
      reembolsavel: fd.get('reembolsavel') === 'on', jaPago: fd.get('jaPago') === 'on', formaPagamento: txt(fd, 'formaPagamento'),
      observacoes: txt(fd, 'observacoes'), contratoId: txt(fd, 'contratoId'),
    });
    refresh();
    const n = r.ids.length;
    return { ok: n > 1 ? `${n} parcelas lançadas.` : fd.get('reembolsavel') === 'on' ? 'Despesa lançada e cobrança ao cliente criada.' : 'Lançado.' };
  });
}

export async function baixarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.baixarLancamento(txt(fd, 'id')!, { pagoEm: txt(fd, 'pagoEm'), valorPago: txt(fd, 'valorPago'), formaPagamento: txt(fd, 'formaPagamento') });
    refresh();
    return { ok: 'Baixa registrada.' };
  });
}

export async function estornarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.estornarLancamento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Baixa estornada.' };
  });
}

export async function cancelarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarLancamento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Lançamento cancelado.' };
  });
}

export async function criarContrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarContrato({
      pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId'), tipo: txt(fd, 'tipo'), descricao: txt(fd, 'descricao'),
      valor: txt(fd, 'valor'), percentualExito: txt(fd, 'percentualExito'), assinadoEm: txt(fd, 'assinadoEm'),
      parcelas: txt(fd, 'parcelas'), primeiroVencimento: txt(fd, 'primeiroVencimento'), observacoes: txt(fd, 'observacoes'),
    });
    refresh();
    return { ok: txt(fd, 'parcelas') ? 'Contrato cadastrado e parcelas lançadas em Contas a receber.' : 'Contrato cadastrado.' };
  });
}

export async function mudarContrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.mudarContrato(txt(fd, 'id')!, txt(fd, 'status')!);
    refresh();
    return { ok: 'Contrato atualizado.' };
  });
}

// --- Divisão de honorários, cobrança e nota fiscal (backlog 87–89) ---------------------

export async function salvarRateio(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    let participantes: object[];
    try {
      participantes = JSON.parse(txt(fd, 'participantes') ?? '[]') as object[];
    } catch {
      return { erro: 'Divisão inválida.' };
    }
    const r = await api.salvarRateio(txt(fd, 'id')!, participantes);
    refresh();
    return { ok: participantes.length ? `Divisão salva. Ficam com o escritório ${r.escritorio.toLocaleString('pt-BR')}% de cada recebimento.` : 'Divisão removida: tudo fica com o escritório.' };
  });
}

export async function pagarRepasse(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.pagarRepasse(txt(fd, 'id')!, { pagoEm: txt(fd, 'pagoEm'), formaPagamento: txt(fd, 'formaPagamento') });
    refresh();
    return { ok: 'Repasse pago e lançado no caixa.' };
  });
}

export async function desfazerRepasse(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desfazerRepasse(txt(fd, 'id')!);
    refresh();
    return { ok: 'Pagamento do repasse desfeito.' };
  });
}

export async function salvarConfigCobranca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigCobranca({
      asaasChave: txt(fd, 'asaasChave'), ambiente: txt(fd, 'ambiente'), removerAsaas: fd.get('removerAsaas') === 'on',
      pixChave: txt(fd, 'pixChave'), pixNome: txt(fd, 'pixNome'), pixCidade: txt(fd, 'pixCidade'),
      nfseServicoCodigo: txt(fd, 'nfseServicoCodigo'), nfseServicoNome: txt(fd, 'nfseServicoNome'), nfseIss: txt(fd, 'nfseIss'),
      nfseObservacoes: txt(fd, 'nfseObservacoes'),
    });
    refresh();
    return { ok: 'Configuração de cobrança salva.' };
  });
}

export async function testarCobranca(): Promise<Estado> {
  return tentar(async () => ({ ok: (await api.testarCobranca()).mensagem }));
}

export async function emitirCobranca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.emitirCobranca(txt(fd, 'id')!, txt(fd, 'forma')!);
    refresh();
    return { ok: 'Cobrança emitida no Asaas. Abra "Ver cobrança" para enviar ao cliente.' };
  });
}

export async function cancelarCobranca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarCobranca(txt(fd, 'id')!);
    refresh();
    return { ok: 'Cobrança cancelada.' };
  });
}

export async function atualizarCobrancas(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.atualizarCobrancas();
    refresh();
    const partes = [r.pagas ? `${r.pagas} pagamento(s) recebido(s) e baixado(s)` : null, r.notas ? `${r.notas} nota(s) emitida(s)` : null].filter(Boolean);
    return { ok: partes.length ? `${partes.join(' e ')}.` : 'Nenhuma novidade no Asaas.' };
  });
}

export async function emitirNota(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.emitirNota(txt(fd, 'id')!, txt(fd, 'descricao'));
    refresh();
    return { ok: r.status === 'emitida' ? 'Nota fiscal emitida.' : 'Nota enviada à prefeitura. O número aparece aqui quando ela for autorizada.' };
  });
}

export async function registrarNotaManual(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.notaManual(txt(fd, 'id')!, { numero: txt(fd, 'numero'), emitidaEm: txt(fd, 'emitidaEm'), link: txt(fd, 'link') });
    refresh();
    return { ok: 'Nota registrada.' };
  });
}

export async function cancelarNota(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.cancelarNota(txt(fd, 'id')!);
    refresh();
    return { ok: r.status === 'cancelada' ? 'Nota cancelada.' : 'Cancelamento pedido à prefeitura.' };
  });
}

export async function salvarLoginExterno(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigLoginExterno({
      googleClientId: txt(fd, 'googleClientId'), googleSegredo: txt(fd, 'googleSegredo'),
      microsoftClientId: txt(fd, 'microsoftClientId'), microsoftSegredo: txt(fd, 'microsoftSegredo'), microsoftTenant: txt(fd, 'microsoftTenant'),
    });
    refresh();
    return { ok: 'Login com Google e Microsoft salvo. Os botões aparecem na tela de entrada.' };
  });
}

export async function limparErrosInterface(): Promise<Estado> {
  return tentar(async () => {
    await api.limparErrosInterface();
    refresh();
    return { ok: 'Lista de erros limpa.' };
  });
}
