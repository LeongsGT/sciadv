// Régua de cobrança (backlog 174): quais lembretes saem hoje e o texto de cada um. Sem banco:
// testado em financeiro2.test.ts.

export interface Regua { ativa: boolean; dias: number[]; email: boolean; whatsapp: boolean }

export function lerRegua(v: unknown): Regua {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const dias = Array.isArray(o.dias) ? [...new Set(o.dias.map(Number).filter((d) => Number.isInteger(d) && d >= -30 && d <= 90))].sort((a, b) => a - b) : [];
  return { ativa: o.ativa === true, dias, email: o.email !== false, whatsapp: o.whatsapp === true };
}

const somarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * O passo da régua que vale hoje para uma conta em aberto: o mais recente cuja data já chegou, desde
 * que tenha chegado há no máximo 2 dias (o servidor pode ter ficado desligado no fim de semana).
 * Passos antigos que ficaram para trás não saem atrasados: só o último conta.
 */
export function passoDeHoje(hoje: string, vencimento: string, dias: number[]): number | null {
  const chegaram = dias.filter((d) => somarDias(vencimento, d) <= hoje);
  if (!chegaram.length) return null;
  const ultimo = chegaram[chegaram.length - 1]!;
  return somarDias(vencimento, ultimo + 2) >= hoje ? ultimo : null;
}

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export interface DadosLembrete {
  escritorio: string; cliente: string; descricao: string; valor: number; vencimento: string; dia: number;
  link: string | null; pix: string | null; linhaDigitavel: string | null;
}

export function textoLembrete(d: DadosLembrete): { assunto: string; titulo: string; texto: string } {
  const primeiro = d.cliente.split(/\s+/)[0] ?? d.cliente;
  const quando = d.dia < 0 ? `vence em ${-d.dia} dia${d.dia === -1 ? '' : 's'}, no dia ${br(d.vencimento)}`
    : d.dia === 0 ? `vence hoje (${br(d.vencimento)})`
      : `venceu em ${br(d.vencimento)} e ainda não consta como paga`;
  const titulo = d.dia > 0 ? 'Pagamento em aberto' : 'Lembrete de vencimento';
  const pagar = [
    d.link ? `Para pagar: ${d.link}` : null,
    d.linhaDigitavel ? `Linha digitável do boleto: ${d.linhaDigitavel}` : null,
    d.pix ? `PIX copia e cola: ${d.pix}` : null,
  ].filter(Boolean);
  const texto = [
    `Olá, ${primeiro}.`,
    `A cobrança "${d.descricao}", de ${brl(d.valor)}, ${quando}.`,
    ...pagar,
    d.dia > 0 ? 'Se já pagou, desconsidere esta mensagem.' : '',
    `${d.escritorio}`,
  ].filter(Boolean).join('\n');
  return { assunto: `${titulo}: ${d.descricao} (${brl(d.valor)})`, titulo, texto };
}
