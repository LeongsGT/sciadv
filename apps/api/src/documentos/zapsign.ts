// Cliente mínimo da API da ZapSign (assinatura eletrônica), backlog 79. Documentação: docs.zapsign.com.br.
// Autenticação: "Authorization: Bearer <token da API>". SCIADV_ZAPSIGN_URL troca o endereço (testes).

export class ErroZapSign extends Error {}

export type SignatarioZap = { token: string; name: string; email?: string | null; phone_number?: string | null; status: string; sign_url?: string | null; signed_at?: string | null };
export type DocZap = { token: string; status: string; name?: string; signed_file?: string | null; signers: SignatarioZap[] };

const ENDERECOS = { producao: 'https://api.zapsign.com.br/api/v1', sandbox: 'https://sandbox.api.zapsign.com.br/api/v1' } as const;

export class ZapSign {
  private readonly base: string;
  constructor(private readonly token: string, ambiente: 'producao' | 'sandbox') {
    this.base = (process.env.SCIADV_ZAPSIGN_URL ?? ENDERECOS[ambiente]).replace(/\/$/, '');
  }

  private async pedir<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`${this.base}${caminho}`, {
        method: metodo,
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ErroZapSign('Não foi possível falar com a ZapSign. Confira a internet e tente de novo.');
    }
    const texto = await r.text();
    let json: Record<string, unknown> = {};
    try { json = texto ? JSON.parse(texto) as Record<string, unknown> : {}; } catch { /* sem JSON */ }
    if (r.status === 401 || r.status === 403) throw new ErroZapSign('A ZapSign recusou o token da API. Confira o token e o ambiente (sandbox ou produção).');
    if (!r.ok) throw new ErroZapSign(`A ZapSign recusou o pedido: ${String(json.detail ?? json.message ?? json.error ?? `erro ${r.status}`)}`);
    return json as T;
  }

  /** Lista um documento qualquer, só para conferir o token. */
  testar() {
    return this.pedir('GET', '/docs/?page=1');
  }

  criar(d: { nome: string; pdf: Buffer; referencia: string; signatarios: { nome: string; email: string | null; telefone: string | null }[] }) {
    return this.pedir<DocZap>('POST', '/docs/', {
      name: d.nome.slice(0, 250), base64_pdf: d.pdf.toString('base64'), lang: 'pt-br', external_id: d.referencia,
      signers: d.signatarios.map((s) => ({
        name: s.nome, email: s.email ?? '', send_automatic_email: !!s.email,
        ...(s.telefone ? { phone_country: '55', phone_number: s.telefone } : {}),
        auth_mode: 'assinaturaTela',
      })),
    });
  }

  documento(token: string) {
    return this.pedir<DocZap>('GET', `/docs/${encodeURIComponent(token)}/`);
  }

  excluir(token: string) {
    return this.pedir('DELETE', `/docs/${encodeURIComponent(token)}/`);
  }
}

/** Situação no SciAdv a partir do status da ZapSign. */
export function statusAssinatura(s: string): 'pendente' | 'assinado' | 'recusado' | 'cancelado' {
  if (s === 'signed') return 'assinado';
  if (s === 'refused' || s === 'rejected') return 'recusado';
  if (s === 'deleted' || s === 'canceled' || s === 'cancelled') return 'cancelado';
  return 'pendente';
}
