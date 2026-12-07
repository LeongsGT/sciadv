// Extrato puxado por Open Finance (backlog 401).
//
// O que isto é, com honestidade: o caminho inteiro do Open Finance brasileiro — consentimento,
// token, contas, transações — falando com o endereço que o escritório cadastrar. O que isto **não**
// é: uma integração homologada. Participar do Open Finance exige certificado de transporte emitido
// no diretório de participantes, cadastro da aplicação em cada instituição e homologação no Banco
// Central. Nada disso dá para fazer de dentro do SciAdv instalado no escritório.
//
// Então o desenho é: o escritório (ou quem o atende) aponta o endereço de um agregador que já é
// participante, e o SciAdv fala o dialeto do Open Finance com ele. O OFX (item 177) continua ali,
// e é o caminho que funciona hoje em qualquer banco.
//
// Referência do dialeto: Open Finance Brasil, API de Dados — Contas (accounts) v2, com os campos
// transactionId, transactionDate, transactionAmount e creditDebitType.

const BASE = () => process.env.SCIADV_OPENFINANCE_URL ?? '';

export const openFinanceConfigurado = () => BASE() !== '';

export interface TransacaoOf {
  id: string;
  data: string;            // AAAA-MM-DD
  valor: number;           // positivo entra, negativo sai
  descricao: string;
}

export interface ExtratoOf {
  conta: string;
  saldo: number | null;
  transacoes: TransacaoOf[];
}

export class ErroOpenFinance extends Error {}

const numero = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  // O padrão manda o valor como texto com ponto decimal; algumas implementações mandam com vírgula.
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/**
 * Lê a resposta de transações no formato do Open Finance. Fica separado da chamada de rede para o
 * teste poder exercitar o formato sem subir servidor — é onde os erros de leitura moram.
 */
export function lerTransacoes(corpo: unknown): TransacaoOf[] {
  const dados = (corpo as { data?: unknown })?.data;
  if (!Array.isArray(dados)) throw new ErroOpenFinance('A resposta do Open Finance não trouxe a lista de transações.');
  const saida: TransacaoOf[] = [];
  for (const bruto of dados) {
    const t = bruto as Record<string, unknown>;
    const id = typeof t.transactionId === 'string' ? t.transactionId : null;
    const data = typeof t.transactionDate === 'string' ? t.transactionDate.slice(0, 10) : null;
    // O valor vem como texto, como número, ou dentro de um objeto { amount, currency }.
    const bruto2 = t.transactionAmount;
    const valor = numero(typeof bruto2 === 'object' && bruto2 !== null ? (bruto2 as { amount?: unknown }).amount : bruto2);
    if (!id || !data || valor === null || !/^\d{4}-\d{2}-\d{2}$/.test(data)) continue;
    // creditDebitType diz o sinal: DEBITO sai, CREDITO entra. O valor vem sempre positivo.
    const tipo = typeof t.creditDebitType === 'string' ? t.creditDebitType.toUpperCase() : '';
    const sinal = tipo.startsWith('DEB') ? -1 : 1;
    saida.push({
      id,
      data,
      valor: Math.round(Math.abs(valor) * sinal * 100) / 100,
      descricao: [t.transactionName, t.transactionType].filter((x) => typeof x === 'string' && x).join(' · ').slice(0, 300) || 'Sem descrição',
    });
  }
  if (!saida.length && dados.length) {
    throw new ErroOpenFinance(`A resposta trouxe ${dados.length} transação(ões), mas nenhuma no formato esperado (transactionId, transactionDate, transactionAmount).`);
  }
  return saida;
}

export function lerSaldo(corpo: unknown): number | null {
  const d = (corpo as { data?: Record<string, unknown> })?.data;
  if (!d) return null;
  const bruto = d.availableAmount;
  if (typeof bruto === 'object' && bruto !== null) return numero((bruto as { amount?: unknown }).amount);
  return numero(bruto);
}

async function pedir(caminho: string, token: string, consentimento: string): Promise<unknown> {
  const base = BASE();
  if (!base) throw new ErroOpenFinance('O endereço do Open Finance não está configurado nesta instalação.');
  let r: Response;
  try {
    r = await fetch(`${base}${caminho}`, {
      headers: {
        authorization: `Bearer ${token}`,
        'x-fapi-interaction-id': consentimento,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(25_000),
    });
  } catch (erro) {
    throw new ErroOpenFinance(`A instituição não respondeu: ${(erro as Error).message}`);
  }
  if (r.status === 401 || r.status === 403) {
    throw new ErroOpenFinance('O consentimento não vale mais. Ele tem prazo e o cliente pode revogar no banco: renove para voltar a puxar o extrato.');
  }
  if (!r.ok) throw new ErroOpenFinance(`A instituição respondeu ${r.status}.`);
  return r.json();
}

/** Puxa o extrato de uma conta a partir de uma data. */
export async function puxarExtrato(o: {
  contaExterna: string;
  token: string;
  consentimento: string;
  de: string;
}): Promise<ExtratoOf> {
  const conta = encodeURIComponent(o.contaExterna);
  const transacoes = lerTransacoes(await pedir(
    `/accounts/v2/accounts/${conta}/transactions?fromBookingDate=${o.de}`, o.token, o.consentimento));
  let saldo: number | null = null;
  try {
    saldo = lerSaldo(await pedir(`/accounts/v2/accounts/${conta}/balances`, o.token, o.consentimento));
  } catch {
    // O saldo é um conforto, não o dado: se a instituição não der, o extrato ainda serve.
  }
  return { conta: o.contaExterna, saldo, transacoes };
}
