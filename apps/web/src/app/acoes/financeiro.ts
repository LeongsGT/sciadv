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

// --- Financeiro, segunda rodada (backlog 171 a 180) -------------------------------------------

export async function importarExtrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('arquivo');
    if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Escolha o arquivo OFX do extrato.' };
    const r = await api.importarExtrato(Buffer.from(await arquivo.arrayBuffer()).toString('base64'));
    refresh();
    return { ok: `${r.novos} movimento(s) novo(s)${r.repetidos ? `, ${r.repetidos} já importado(s)` : ''}${r.automaticos ? `, ${r.automaticos} conciliado(s) sozinho(s)` : ''}.` };
  });
}

export async function conciliarExtrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.conciliar(txt(fd, 'id')!, txt(fd, 'lancamentoId')!);
    refresh();
    return { ok: r.baixado ? 'Conciliado e baixado com a data do banco.' : 'Conciliado.' };
  });
}

export async function lancarDoExtrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.lancarDoExtrato(txt(fd, 'id')!, { categoria: txt(fd, 'categoria')!, descricao: txt(fd, 'descricao') });
    refresh();
    return { ok: 'Lançado e conciliado.' };
  });
}

export async function ignorarExtrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.ignorarExtrato(txt(fd, 'id')!, fd.get('desfazer') === 'sim');
    refresh();
    return { ok: fd.get('desfazer') === 'sim' ? 'Voltou para os pendentes.' : 'Ignorado.' };
  });
}

export async function preverHonorarios(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.prever(txt(fd, 'processoId')!, {
      tipo: txt(fd, 'tipo'), base: txt(fd, 'base'), percentual: txt(fd, 'percentual'), valor: txt(fd, 'valor'), previstoPara: txt(fd, 'previstoPara'), observacoes: txt(fd, 'observacoes'),
    });
    refresh();
    return { ok: `Previsão de ${r.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} registrada.` };
  });
}

export async function lancarPrevisto(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.lancarPrevisto(txt(fd, 'id')!, { vencimento: txt(fd, 'vencimento'), valor: txt(fd, 'valor') });
    refresh();
    return { ok: 'Lançado em contas a receber.' };
  });
}

export async function previstoPerdido(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.previstoPerdido(txt(fd, 'id')!);
    refresh();
    return { ok: 'Marcado como perdido.' };
  });
}

export async function salvarRegua(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirRegua({ ativa: fd.get('ativa') === 'on', dias: txt(fd, 'dias') ?? '', email: fd.get('email') === 'on', whatsapp: fd.get('whatsapp') === 'on' });
    refresh();
    return { ok: 'Régua salva.' };
  });
}

export async function executarRegua(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.executarRegua();
    refresh();
    return { ok: r.enviados ? `${r.enviados} lembrete(s) enviado(s).` : 'Nenhum lembrete para enviar agora.' };
  });
}

export async function salvarValoresHora(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const valores = [...fd.entries()].filter(([k]) => k.startsWith('hora-')).map(([k, v]) => ({ usuarioId: k.slice(5), valor: String(v).trim() }));
    await api.definirValoresHora(valores);
    refresh();
    return { ok: 'Valores da hora salvos.' };
  });
}

export async function faturarHoras(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.faturarHoras({ mes: txt(fd, 'mes')!, pessoaId: txt(fd, 'pessoaId')!, vencimento: txt(fd, 'vencimento')! });
    refresh();
    return { ok: `Fatura de ${r.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} lançada em contas a receber.` };
  });
}

export async function criarCentro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarCentro({ nome: txt(fd, 'nome')!, usuarioId: txt(fd, 'usuarioId') });
    refresh();
    return { ok: 'Centro de custo criado.' };
  });
}

export async function ratearLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const partes = [...fd.entries()].filter(([k, v]) => k.startsWith('centro-') && String(v).trim()).map(([k, v]) => ({ centroId: k.slice(7), percentual: String(v).trim() }));
    await api.ratearLancamento(txt(fd, 'id')!, partes);
    refresh();
    return { ok: partes.length ? 'Rateio salvo.' : 'Rateio removido.' };
  });
}

export async function salvarMeta(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const alvo = txt(fd, 'alvo')!;
    await api.definirMeta({ ano: Number(txt(fd, 'ano')), alvo, usuarioId: alvo === 'socio' ? txt(fd, 'usuarioId') : undefined, area: alvo === 'area' ? txt(fd, 'area') : undefined, valor: txt(fd, 'valor') });
    refresh();
    return { ok: 'Meta salva.' };
  });
}

export async function apagarMeta(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarMeta(txt(fd, 'id')!);
    refresh();
    return { ok: 'Meta removida.' };
  });
}

export async function salvarPlanoContas(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const plano = Object.fromEntries([...fd.entries()].filter(([k]) => k.startsWith('conta-')).map(([k, v]) => [k.slice(6), String(v).trim()]));
    await api.definirPlanoContas(plano);
    refresh();
    return { ok: 'Plano de contas salvo.' };
  });
}

export async function criarAssinaturaAsaas(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarAssinaturaAsaas(txt(fd, 'id')!, { forma: txt(fd, 'forma') ?? 'pix', primeiroVencimento: txt(fd, 'primeiroVencimento')! });
    refresh();
    return { ok: `Mensalidade criada no Asaas${r.cobrancas ? ': a primeira cobrança já está em contas a receber' : ''}.` };
  });
}

export async function cancelarAssinaturaAsaas(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarAssinaturaAsaas(txt(fd, 'id')!);
    refresh();
    return { ok: 'Mensalidade recorrente cancelada no Asaas.' };
  });
}

export async function movimentarAdiantamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.movimentarAdiantamento({
      pessoaId: txt(fd, 'pessoaId'), tipo: txt(fd, 'tipo'), valor: txt(fd, 'valor'), data: txt(fd, 'data'), forma: txt(fd, 'forma'), descricao: txt(fd, 'descricao'),
    });
    refresh();
    return { ok: `Saldo do cliente: ${r.saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.` };
  });
}

export async function usarAdiantamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.usarAdiantamento(txt(fd, 'lancamentoId')!);
    refresh();
    return { ok: `Quitado com o adiantamento. Saldo: ${r.saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.` };
  });
}

export async function cancelarAdiantamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarAdiantamento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Movimento desfeito.' };
  });
}
