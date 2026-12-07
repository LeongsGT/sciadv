// Acordo como objeto próprio (backlog 366) e a audiência una do trabalhista (364). Funções puras.
//
// O acordo não é "um lançamento no financeiro": ele tem parcelas, garantia, o que acontece se
// descumprir e uma baixa própria quando quita. O que o sistema faz é avisar antes de virar problema.

export interface Parcela { numero: number; valor: number; vencimento: string; pagoEm: string | null; valorPago: number | null }

/** Divide o total em parcelas iguais, jogando a sobra dos centavos na primeira. */
export function gerarParcelas(total: number, quantidade: number, primeiroVencimento: string, entrada = 0): { numero: number; valor: number; vencimento: string }[] {
  const centavosTotal = Math.round((total - entrada) * 100);
  const base = Math.floor(centavosTotal / quantidade);
  const sobra = centavosTotal - base * quantidade;
  const saida: { numero: number; valor: number; vencimento: string }[] = [];
  if (entrada > 0) saida.push({ numero: 1, valor: Math.round(entrada * 100) / 100, vencimento: primeiroVencimento });
  const deslocamento = entrada > 0 ? 1 : 0;
  for (let i = 0; i < quantidade; i++) {
    saida.push({
      numero: i + 1 + deslocamento,
      valor: (base + (i === 0 ? sobra : 0)) / 100,
      vencimento: somarMeses(primeiroVencimento, i + deslocamento),
    });
  }
  return saida;
}

/** Mesmo dia no mês seguinte; quando o mês é mais curto, o último dia dele. */
export function somarMeses(iso: string, n: number): string {
  const a = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + n;
  const ano = a + Math.floor(m / 12);
  const mes = ((m % 12) + 12) % 12;
  const dias = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return `${ano}-${String(mes + 1).padStart(2, '0')}-${String(Math.min(Number(iso.slice(8, 10)), dias)).padStart(2, '0')}`;
}

export interface Situacao {
  pago: number;
  aberto: number;
  atrasadas: Parcela[];
  diasDeAtraso: number;
  proximoVencimento: string | null;
  quitado: boolean;
  descumprido: boolean;
  recado: string;
}

const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (iso: string) => iso.split('-').reverse().join('/');

/**
 * Como está o acordo hoje. `toleranciaDias` é a carência que o próprio acordo dá antes de considerar
 * descumprido (muitos acordos têm 5 ou 10 dias); zero quando não tem.
 */
export function situacao(parcelas: Parcela[], hoje: string, toleranciaDias = 0): Situacao {
  const pago = centavos(parcelas.reduce((s, p) => s + (p.valorPago ?? 0), 0));
  const aberto = centavos(parcelas.filter((p) => !p.pagoEm).reduce((s, p) => s + p.valor, 0));
  const limite = new Date(Date.parse(`${hoje}T12:00:00Z`) - toleranciaDias * 86_400_000).toISOString().slice(0, 10);
  const atrasadas = parcelas.filter((p) => !p.pagoEm && p.vencimento < limite).sort((a, b) => (a.vencimento < b.vencimento ? -1 : 1));
  const abertas = parcelas.filter((p) => !p.pagoEm).sort((a, b) => (a.vencimento < b.vencimento ? -1 : 1));
  const quitado = parcelas.length > 0 && abertas.length === 0;
  const diasDeAtraso = atrasadas.length
    ? Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${atrasadas[0]!.vencimento}T12:00:00Z`)) / 86_400_000)
    : 0;
  const recado = quitado
    ? `Acordo quitado: ${parcelas.length} parcela(s), ${dinheiro(pago)} pago(s).`
    : atrasadas.length
      ? `${atrasadas.length} parcela(s) em atraso, somando ${dinheiro(centavos(atrasadas.reduce((s, p) => s + p.valor, 0)))}. A mais antiga venceu em ${br(atrasadas[0]!.vencimento)}, ${diasDeAtraso} dia(s) atrás.`
      : abertas.length
        ? `Em dia. Próxima parcela em ${br(abertas[0]!.vencimento)}: ${dinheiro(abertas[0]!.valor)}.`
        : 'Acordo sem parcelas lançadas.';
  return {
    pago, aberto, atrasadas, diasDeAtraso,
    proximoVencimento: abertas[0]?.vencimento ?? null,
    quitado, descumprido: atrasadas.length > 0, recado,
  };
}

/**
 * Multa e juros do atraso, pelo que o acordo combinou. Entra no cálculo de execução do acordo como
 * uma parcela só, para a memória mostrar de onde veio.
 */
export function encargosDoAtraso(valorEmAtraso: number, multaPercentual: number, jurosMensal: number, dias: number): { multa: number; juros: number; total: number; memoria: string[] } {
  const multa = centavos(valorEmAtraso * (multaPercentual / 100));
  const juros = centavos(valorEmAtraso * (jurosMensal / 100) * (dias / 30));
  return {
    multa, juros, total: centavos(valorEmAtraso + multa + juros),
    memoria: [
      `Em atraso: ${dinheiro(centavos(valorEmAtraso))}, há ${dias} dia(s).`,
      multaPercentual ? `Multa de ${String(multaPercentual).replace('.', ',')}% combinada no acordo = ${dinheiro(multa)}.` : 'Sem multa combinada no acordo.',
      jurosMensal ? `Juros de ${String(jurosMensal).replace('.', ',')}% ao mês por ${dias} dia(s) = ${dinheiro(juros)}.` : 'Sem juros combinados no acordo.',
    ],
  };
}
