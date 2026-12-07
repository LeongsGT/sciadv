// Prazo de resposta combinado com o cliente (backlog 390) e orçamento por caso (387). Puras.
//
// O prazo combinado só vale se for medido do mesmo jeito dos dois lados. Aqui há uma escolha
// escrita: por padrão o relógio conta **só o expediente do escritório**, porque é o que o cliente
// empresa entende por "retorno em 4 horas" — um pedido das 17h com prazo de 4 horas vence no meio da
// manhã seguinte, não às 21h. Quem combinar relógio corrido marca `soExpediente` como falso.

export interface Expediente {
  /** Hora de início e fim, em minutos desde a meia-noite (ex.: 9h = 540). */
  inicio: number;
  fim: number;
  /** Dias da semana que contam (0 = domingo). */
  dias: number[];
}

export const EXPEDIENTE_PADRAO: Expediente = { inicio: 9 * 60, fim: 18 * 60, dias: [1, 2, 3, 4, 5] };

const MIN = 60_000;
const minutosDoDia = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();

/**
 * Minutos de expediente entre dois instantes. Caminha dia a dia, somando a interseção de cada dia
 * com a janela do expediente; fora do expediente o relógio simplesmente não anda.
 */
export function minutosDeExpediente(de: Date, ate: Date, e: Expediente = EXPEDIENTE_PADRAO): number {
  if (ate <= de) return 0;
  let total = 0;
  const dia = new Date(Date.UTC(de.getUTCFullYear(), de.getUTCMonth(), de.getUTCDate()));
  const limite = new Date(Date.UTC(ate.getUTCFullYear(), ate.getUTCMonth(), ate.getUTCDate()));
  // Mais de dois anos entre os dois instantes é erro de dado, não prazo: para e devolve o que somou.
  for (let i = 0; dia <= limite && i < 800; i++) {
    if (e.dias.includes(dia.getUTCDay())) {
      const abre = dia.getTime() + e.inicio * MIN;
      const fecha = dia.getTime() + e.fim * MIN;
      const comeca = Math.max(abre, de.getTime());
      const termina = Math.min(fecha, ate.getTime());
      if (termina > comeca) total += Math.round((termina - comeca) / MIN);
    }
    dia.setUTCDate(dia.getUTCDate() + 1);
  }
  return total;
}

/** Quando o prazo vence, a partir do pedido: anda pelo expediente até gastar as horas combinadas. */
export function vencimentoDoPrazo(de: Date, horas: number, e: Expediente = EXPEDIENTE_PADRAO): Date {
  let faltam = Math.round(horas * 60);
  const agora = new Date(de.getTime());
  for (let i = 0; faltam > 0 && i < 800 * 24; i++) {
    const dia = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate()));
    if (!e.dias.includes(dia.getUTCDay())) {
      agora.setTime(dia.getTime() + 24 * 60 * MIN + e.inicio * MIN);
      continue;
    }
    const abre = dia.getTime() + e.inicio * MIN;
    const fecha = dia.getTime() + e.fim * MIN;
    if (agora.getTime() < abre) agora.setTime(abre);
    if (agora.getTime() >= fecha) {
      agora.setTime(dia.getTime() + 24 * 60 * MIN + e.inicio * MIN);
      continue;
    }
    const sobra = Math.round((fecha - agora.getTime()) / MIN);
    if (sobra >= faltam) { agora.setTime(agora.getTime() + faltam * MIN); faltam = 0; }
    else { faltam -= sobra; agora.setTime(dia.getTime() + 24 * 60 * MIN + e.inicio * MIN); }
  }
  return agora;
}

export interface Demanda {
  id: string;
  tipo: string;
  titulo: string;
  criadoEm: string;
  primeiraRespostaEm: string | null;
  entregueEm: string | null;
}
export interface Combinado { tipo: string; horasResposta: number; horasEntrega: number | null; soExpediente: boolean }

export interface Apuracao {
  tipo: string;
  horasResposta: number;
  horasEntrega: number | null;
  respondidas: number;
  respondidasNoPrazo: number;
  entregues: number;
  entreguesNoPrazo: number;
  semResposta: number;
  acertoResposta: number | null;   // %
  acertoEntrega: number | null;    // %
  /** As que estouraram, para a conversa com o cliente ser sobre casos e não sobre média. */
  fora: { id: string; titulo: string; o_que: 'resposta' | 'entrega'; horasGastas: number }[];
}

const horasEntre = (de: string, ate: string, soExpediente: boolean, e: Expediente) => {
  const d = new Date(de);
  const a = new Date(ate);
  const minutos = soExpediente ? minutosDeExpediente(d, a, e) : Math.max(0, Math.round((a.getTime() - d.getTime()) / MIN));
  return Math.round((minutos / 60) * 100) / 100;
};

/** O prazo combinado, medido contra as demandas. Uma linha por tipo, com os casos que estouraram. */
export function apurar(demandas: Demanda[], combinados: Combinado[], e: Expediente = EXPEDIENTE_PADRAO): Apuracao[] {
  return combinados.map((c): Apuracao => {
    const minhas = demandas.filter((d) => d.tipo === c.tipo);
    const fora: Apuracao['fora'] = [];
    let respondidas = 0;
    let respondidasNoPrazo = 0;
    let entregues = 0;
    let entreguesNoPrazo = 0;
    for (const d of minhas) {
      if (d.primeiraRespostaEm) {
        respondidas++;
        const h = horasEntre(d.criadoEm, d.primeiraRespostaEm, c.soExpediente, e);
        if (h <= c.horasResposta) respondidasNoPrazo++;
        else fora.push({ id: d.id, titulo: d.titulo, o_que: 'resposta', horasGastas: h });
      }
      if (d.entregueEm && c.horasEntrega !== null) {
        entregues++;
        const h = horasEntre(d.criadoEm, d.entregueEm, c.soExpediente, e);
        if (h <= c.horasEntrega) entreguesNoPrazo++;
        else fora.push({ id: d.id, titulo: d.titulo, o_que: 'entrega', horasGastas: h });
      }
    }
    const pct = (parte: number, todo: number) => (todo ? Math.round((parte / todo) * 100) : null);
    return {
      tipo: c.tipo, horasResposta: c.horasResposta, horasEntrega: c.horasEntrega,
      respondidas, respondidasNoPrazo, entregues, entreguesNoPrazo,
      semResposta: minhas.filter((d) => !d.primeiraRespostaEm).length,
      acertoResposta: pct(respondidasNoPrazo, respondidas),
      acertoEntrega: c.horasEntrega === null ? null : pct(entreguesNoPrazo, entregues),
      fora: fora.sort((a, b) => b.horasGastas - a.horasGastas).slice(0, 10),
    };
  });
}

// --- Orçamento por caso (387) -------------------------------------------------------------------

export interface SituacaoOrcamento {
  pctHoras: number | null;
  pctValor: number | null;
  passou: boolean;
  avisar: boolean;
  recado: string;
}

const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const horas = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');

/**
 * Como está o aprovado contra o feito. `avisar` é o que o vigia usa: dispara ao passar do
 * percentual combinado, e de novo quando passa de 100%, porque são duas conversas diferentes.
 */
export function situacaoOrcamento(
  previstoHoras: number | null, previstoValor: number | null,
  feitasHoras: number, gastoValor: number, avisoPct: number,
): SituacaoOrcamento {
  const pctHoras = previstoHoras ? Math.round((feitasHoras / previstoHoras) * 100) : null;
  const pctValor = previstoValor ? Math.round((gastoValor / previstoValor) * 100) : null;
  const pico = Math.max(pctHoras ?? 0, pctValor ?? 0);
  const passou = pico > 100;
  const partes: string[] = [];
  if (previstoHoras !== null) partes.push(`${horas(feitasHoras)}h de ${horas(previstoHoras)}h aprovadas (${pctHoras}%)`);
  if (previstoValor !== null) partes.push(`${dinheiro(gastoValor)} de ${dinheiro(previstoValor)} aprovados (${pctValor}%)`);
  return {
    pctHoras, pctValor, passou, avisar: pico >= avisoPct,
    recado: passou
      ? `Passou do aprovado: ${partes.join(' e ')}. Fale com o cliente antes de seguir — trabalho fora do orçamento costuma ser trabalho não pago.`
      : pico >= avisoPct
        ? `Chegando no limite: ${partes.join(' e ')}. O combinado era avisar em ${avisoPct}%.`
        : `Dentro do aprovado: ${partes.join(' e ')}.`,
  };
}
