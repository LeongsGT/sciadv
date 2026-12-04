// Prazos de direito material e ciência no portal (backlog 233 e 237).
//
// Prescrição e decadência (Código Civil). Regras PENDENTES DE CONFERÊNCIA por advogado, como as do
// motor processual:
// 1. Prazo em anos e meses vence no dia de igual número do início; sem esse dia no mês, no dia
//    seguinte (CC, art. 132, § 3º). Prazo em dias: exclui o do começo, inclui o do vencimento.
// 2. Interrupção (CC, arts. 202 a 204): uma vez só; o prazo recomeça inteiro da data do ato.
// 3. Suspensão (CC, arts. 197 a 199): o período suspenso não conta; o vencimento anda o mesmo tanto.
// 4. Decadência não se interrompe nem se suspende (CC, art. 207), salvo lei especial.
// 5. Vencimento em feriado ou fim de semana prorroga para o dia útil seguinte (CC, art. 132, § 1º).
//    No recesso forense só há aviso: confira se o juízo recebe o ajuizamento.
//
// Ciência tácita no portal (Lei 11.419/2006, art. 5º): a intimação enviada ao portal é considerada
// feita na consulta ou, sem consulta, no fim de 10 dias corridos do envio. Consulta em dia não
// útil vale como feita no primeiro dia útil seguinte (§ 2º).

import { type DataISO, ehFimDeSemana, paraDia, paraTexto, somarDias, validarData } from './datas.js';
import { type EventoCalendario, VERSAO_MOTOR } from './motor.js';

export type NaturezaMaterial = 'prescricao' | 'decadencia';

export interface EntradaPrescricao {
  natureza: NaturezaMaterial;
  /** Marco inicial (ex.: a lesão, o vencimento da dívida, a ciência do fato). */
  marcoInicial: DataISO;
  anos?: number;
  meses?: number;
  dias?: number;
  /** Data do ato que interrompeu (citação, protesto, reconhecimento da dívida...). */
  interrupcao?: DataISO | null;
  suspensoes?: readonly { inicio: DataISO; fim: DataISO; motivo?: string }[];
  eventos: readonly EventoCalendario[];
}

export interface ResultadoPrescricao {
  natureza: NaturezaMaterial;
  /** De onde a contagem corre: o marco ou a interrupção. */
  inicio: DataISO;
  /** Fim do prazo antes da prorrogação por feriado. */
  termo: DataISO;
  vencimento: DataISO;
  diasSuspensos: number;
  prorrogadoDe: DataISO | null;
  avisos: string[];
  versaoMotor: string;
}

const inteiro = (v: number | undefined, campo: string) => {
  if (v === undefined) return 0;
  if (!Number.isInteger(v) || v < 0 || v > 100 * 366) throw new RangeError(`${campo} deve ser um número inteiro de 0 em diante`);
  return v;
};

/** Soma anos e meses (CC, art. 132, § 3º): sem o dia de igual número no mês, vence no dia seguinte. */
export function somarAnosMeses(data: DataISO, anos: number, meses: number): DataISO {
  const [a, m, d] = data.split('-').map(Number) as [number, number, number];
  const total = (a + anos) * 12 + (m - 1) + meses;
  const ano = Math.floor(total / 12);
  const mes = total % 12;
  const diasNoMes = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  if (d <= diasNoMes) return paraTexto(Date.UTC(ano, mes, d) / 86_400_000);
  return paraTexto(Date.UTC(ano, mes + 1, 1) / 86_400_000);
}

const naoUtil = (data: DataISO, eventos: readonly EventoCalendario[]) =>
  ehFimDeSemana(data) || eventos.some((e) => e.efeito === 'dia_nao_util' && e.dataInicio <= data && data <= e.dataFim);

function proximoUtil(data: DataISO, eventos: readonly EventoCalendario[]): DataISO {
  let d = data;
  for (let i = 0; i < 366 && naoUtil(d, eventos); i++) d = somarDias(d, 1);
  return d;
}

export function calcularPrescricao(e: EntradaPrescricao): ResultadoPrescricao {
  validarData(e.marcoInicial, 'marcoInicial');
  const anos = inteiro(e.anos, 'anos');
  const meses = inteiro(e.meses, 'meses');
  const dias = inteiro(e.dias, 'dias');
  if (!anos && !meses && !dias) throw new RangeError('Informe o prazo em anos, meses ou dias');
  for (const ev of e.eventos) { validarData(ev.dataInicio, `evento "${ev.descricao}" dataInicio`); validarData(ev.dataFim, `evento "${ev.descricao}" dataFim`); }
  const avisos: string[] = [];
  const decadencia = e.natureza === 'decadencia';
  const prazo = (de: DataISO) => somarDias(somarAnosMeses(de, anos, meses), dias);

  let inicio = e.marcoInicial;
  const semInterrupcao = prazo(e.marcoInicial);
  if (e.interrupcao) {
    validarData(e.interrupcao, 'interrupcao');
    if (decadencia) avisos.push('Decadência não se interrompe (CC, art. 207), salvo lei especial: a interrupção informada foi ignorada.');
    else if (e.interrupcao < e.marcoInicial) avisos.push('A interrupção é anterior ao marco inicial e foi ignorada. Confira as datas.');
    else if (e.interrupcao > semInterrupcao) avisos.push('A interrupção é posterior ao fim do prazo: a prescrição já estava consumada e não se reabre. Ela foi ignorada.');
    else inicio = e.interrupcao;
  }

  let termo = prazo(inicio);
  let diasSuspensos = 0;
  const suspensoes = e.suspensoes ?? [];
  if (suspensoes.length && decadencia) {
    avisos.push('Decadência não se suspende (CC, art. 207), salvo lei especial: as suspensões informadas foram ignoradas.');
  } else if (suspensoes.length) {
    for (const s of suspensoes) { validarData(s.inicio, 'inicio da suspensão'); validarData(s.fim, 'fim da suspensão'); if (s.fim < s.inicio) throw new RangeError('A suspensão termina antes de começar'); }
    // Cada dia suspenso dentro do prazo empurra o fim um dia; o fim maior pode alcançar outra suspensão.
    for (let volta = 0; volta < 20; volta++) {
      const fim = somarDias(prazo(inicio), diasSuspensos);
      let n = 0;
      for (const s of suspensoes) {
        const de = Math.max(paraDia(s.inicio), paraDia(inicio) + 1);
        const ate = Math.min(paraDia(s.fim), paraDia(fim));
        if (ate >= de) n += ate - de + 1;
      }
      if (n === diasSuspensos) break;
      diasSuspensos = n;
    }
    termo = somarDias(prazo(inicio), diasSuspensos);
  }

  const vencimento = proximoUtil(termo, e.eventos);
  if (vencimento !== termo) avisos.push('O prazo termina em dia sem expediente e foi prorrogado para o primeiro dia útil (CC, art. 132, § 1º). Confira o entendimento aplicável.');
  if (e.eventos.some((ev) => ev.efeito === 'suspensao_prazos' && ev.dataInicio <= vencimento && vencimento <= ev.dataFim)) {
    avisos.push('O vencimento cai no recesso forense. O recesso suspende prazos processuais, não a prescrição: ajuíze antes ou confira se o juízo recebe no plantão.');
  }
  return { natureza: e.natureza, inicio, termo, vencimento, diasSuspensos, prorrogadoDe: vencimento !== termo ? termo : null, avisos, versaoMotor: VERSAO_MOTOR };
}

export interface ResultadoCiencia {
  /** Data em que a intimação conta como feita (vale como a publicação, para o prazo). */
  ciencia: DataISO;
  motivo: 'consulta' | 'tacita';
  /** Último dia para consultar antes de a ciência ser automática. */
  limiteConsulta: DataISO;
  prorrogadoDe: DataISO | null;
  avisos: string[];
}

/** Ciência da intimação enviada ao portal do tribunal (Lei 11.419/2006, art. 5º, §§ 2º e 3º). */
export function cienciaNoPortal(e: { envio: DataISO; consulta?: DataISO | null; eventos: readonly EventoCalendario[] }): ResultadoCiencia {
  validarData(e.envio, 'envio');
  const limite = somarDias(e.envio, 10);
  const avisos: string[] = [];
  if (e.consulta) {
    validarData(e.consulta, 'consulta');
    if (e.consulta < e.envio) throw new RangeError('A consulta não pode ser antes do envio');
    if (e.consulta <= limite) {
      const ciencia = proximoUtil(e.consulta, e.eventos);
      return { ciencia, motivo: 'consulta', limiteConsulta: limite, prorrogadoDe: ciencia !== e.consulta ? e.consulta : null, avisos };
    }
    avisos.push('A consulta foi depois dos 10 dias: vale a ciência automática.');
  }
  const ciencia = proximoUtil(limite, e.eventos);
  if (ciencia !== limite) avisos.push('O décimo dia cai em dia sem expediente: a ciência foi para o primeiro dia útil seguinte. Confira o entendimento do tribunal.');
  return { ciencia, motivo: 'tacita', limiteConsulta: limite, prorrogadoDe: ciencia !== limite ? limite : null, avisos };
}
