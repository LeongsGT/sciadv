// Cliente mínimo da API do Asaas (boleto, PIX e nota fiscal de serviço), backlog 87 e 89.
// Documentação: https://docs.asaas.com. Autenticação pelo cabeçalho "access_token".
// SCIADV_ASAAS_URL troca o endereço (testes e homologação).

export class ErroAsaas extends Error {}

export type CobrancaAsaas = {
  id: string; status: string; value: number; billingType: string; dueDate: string;
  paymentDate?: string | null; clientPaymentDate?: string | null; invoiceUrl?: string | null; bankSlipUrl?: string | null;
};
export type NotaAsaas = {
  id: string; status: string; number?: string | null; pdfUrl?: string | null; xmlUrl?: string | null;
  statusDescription?: string | null; effectiveDate?: string | null;
};

const ENDERECOS = { producao: 'https://api.asaas.com/v3', sandbox: 'https://api-sandbox.asaas.com/v3' } as const;

export class Asaas {
  private readonly base: string;
  constructor(private readonly chave: string, ambiente: 'producao' | 'sandbox') {
    this.base = (process.env.SCIADV_ASAAS_URL ?? ENDERECOS[ambiente]).replace(/\/$/, '');
  }

  private async pedir<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`${this.base}${caminho}`, {
        method: metodo,
        headers: { access_token: this.chave, 'content-type': 'application/json', 'user-agent': 'SciAdv' },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new ErroAsaas('Não foi possível falar com o Asaas. Confira a internet e tente de novo.');
    }
    const texto = await r.text();
    let json: Record<string, unknown> = {};
    try { json = texto ? JSON.parse(texto) as Record<string, unknown> : {}; } catch { /* resposta sem JSON */ }
    if (r.status === 401) throw new ErroAsaas('O Asaas recusou a chave da API. Confira a chave e o ambiente (sandbox ou produção).');
    if (!r.ok) {
      const erros = (json.errors as { description?: string }[] | undefined)?.map((e) => e.description).filter(Boolean).join(' ');
      throw new ErroAsaas(`O Asaas recusou o pedido: ${erros || `erro ${r.status}`}`);
    }
    return json as T;
  }

  /** Confere a chave (lista um cliente qualquer). */
  async testar() {
    await this.pedir('GET', '/customers?limit=1');
  }

  /** Cliente no Asaas pelo CPF/CNPJ; cria se ainda não existir. */
  async cliente(p: { nome: string; documento: string; email?: string | null; referencia: string }): Promise<string> {
    const achados = await this.pedir<{ data: { id: string }[] }>('GET', `/customers?cpfCnpj=${p.documento}`);
    if (achados.data?.[0]) return achados.data[0].id;
    const novo = await this.pedir<{ id: string }>('POST', '/customers', {
      name: p.nome, cpfCnpj: p.documento, email: p.email ?? undefined, externalReference: p.referencia, notificationDisabled: false,
    });
    return novo.id;
  }

  criarCobranca(c: { cliente: string; forma: 'BOLETO' | 'PIX' | 'UNDEFINED'; valor: number; vencimento: string; descricao: string; referencia: string }) {
    return this.pedir<CobrancaAsaas>('POST', '/payments', {
      customer: c.cliente, billingType: c.forma, value: c.valor, dueDate: c.vencimento,
      description: c.descricao.slice(0, 500), externalReference: c.referencia,
    });
  }

  cobranca(id: string) {
    return this.pedir<CobrancaAsaas>('GET', `/payments/${encodeURIComponent(id)}`);
  }

  linhaDigitavel(id: string) {
    return this.pedir<{ identificationField?: string }>('GET', `/payments/${encodeURIComponent(id)}/identificationField`);
  }

  pix(id: string) {
    return this.pedir<{ payload?: string }>('GET', `/payments/${encodeURIComponent(id)}/pixQrCode`);
  }

  cancelarCobranca(id: string) {
    return this.pedir<{ deleted: boolean }>('DELETE', `/payments/${encodeURIComponent(id)}`);
  }

  /** Mensalidade recorrente (backlog 179): o Asaas gera uma cobrança por mês, por PIX ou boleto. */
  criarAssinatura(a: { cliente: string; forma: 'BOLETO' | 'PIX' | 'UNDEFINED'; valor: number; proximoVencimento: string; descricao: string; referencia: string }) {
    return this.pedir<{ id: string; status: string; nextDueDate: string }>('POST', '/subscriptions', {
      customer: a.cliente, billingType: a.forma, value: a.valor, nextDueDate: a.proximoVencimento, cycle: 'MONTHLY',
      description: a.descricao.slice(0, 500), externalReference: a.referencia,
    });
  }

  cobrancasDaAssinatura(id: string) {
    return this.pedir<{ data: CobrancaAsaas[] }>('GET', `/subscriptions/${encodeURIComponent(id)}/payments`);
  }

  cancelarAssinatura(id: string) {
    return this.pedir<{ deleted: boolean }>('DELETE', `/subscriptions/${encodeURIComponent(id)}`);
  }

  /** Agenda a NFS-e e pede a emissão imediata na prefeitura. */
  async emitirNota(n: {
    cobranca?: string | null; cliente?: string | null; valor: number; descricao: string; observacoes?: string | null;
    servicoCodigo: string; servicoNome: string; iss: number; data: string; referencia: string;
  }): Promise<NotaAsaas> {
    const nota = await this.pedir<NotaAsaas>('POST', '/invoices', {
      payment: n.cobranca ?? undefined, customer: n.cobranca ? undefined : n.cliente ?? undefined,
      serviceDescription: n.descricao.slice(0, 2000), observations: n.observacoes ?? '', value: n.valor, deductions: 0,
      effectiveDate: n.data, externalReference: n.referencia,
      municipalServiceCode: n.servicoCodigo, municipalServiceName: n.servicoNome,
      taxes: { retainIss: false, iss: n.iss, cofins: 0, csll: 0, inss: 0, ir: 0, pis: 0 },
    });
    return this.pedir<NotaAsaas>('POST', `/invoices/${encodeURIComponent(nota.id)}/authorize`);
  }

  nota(id: string) {
    return this.pedir<NotaAsaas>('GET', `/invoices/${encodeURIComponent(id)}`);
  }

  cancelarNota(id: string) {
    return this.pedir<NotaAsaas>('POST', `/invoices/${encodeURIComponent(id)}/cancel`);
  }
}

/** Situação da cobrança no SciAdv a partir do status do Asaas. */
export function statusCobranca(s: string): 'pendente' | 'vencida' | 'paga' | 'cancelada' | 'estornada' {
  if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED'].includes(s)) return 'paga';
  if (s === 'OVERDUE' || s === 'DUNNING_REQUESTED') return 'vencida';
  if (['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'].includes(s)) return 'estornada';
  if (s === 'DELETED') return 'cancelada';
  return 'pendente';
}

/** Situação da nota no SciAdv a partir do status do Asaas. */
export function statusNota(s: string): 'processando' | 'emitida' | 'erro' | 'cancelada' {
  // Cancelamento negado pela prefeitura: a nota continua valendo.
  if (s === 'AUTHORIZED' || s === 'CANCELLATION_DENIED') return 'emitida';
  if (s === 'CANCELED') return 'cancelada';
  if (s === 'ERROR') return 'erro';
  return 'processando';
}
