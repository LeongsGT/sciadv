// Motor de contagem de prazos processuais.
//
// Regras implementadas (PRD RF-M5.1 a RF-M5.5). Todas PENDENTES DE VALIDAÇÃO por Legal Ops
// com a suíte de casos antes do piloto:
//
// 1. Publicação: primeiro dia útil seguinte à disponibilização no Diário (Lei 11.419/2006, art. 4º, § 3º).
// 2. Início: a contagem começa no primeiro dia útil seguinte à publicação; o dia do começo é excluído
//    e o do vencimento incluído (CPC, art. 224; Lei 11.419/2006, art. 4º, § 4º).
// 3. Dias úteis (CPC art. 219, CLT art. 775, Lei 9.099 art. 12-A): conta só dias úteis.
//    Dias corridos: conta todos os dias, mas o vencimento em dia não útil é protraído
//    para o primeiro dia útil seguinte (CPC, art. 224, § 1º).
// 4. Suspensão (ex.: recesso de 20/12 a 20/01, CPC art. 220): nenhum dia suspenso é contado,
//    nem em dias úteis nem em corridos.
// 5. Indisponibilidade do sistema no dia do vencimento prorroga para o primeiro dia útil seguinte
//    (Lei 11.419/2006, art. 10, § 2º).
// 6. Prazo em dobro: quantidade × 2 (CPC, arts. 180, 183, 186 e 229).
//
// O motor é determinístico: mesma entrada, mesma saída. Ele não consulta banco; quem chama
// fornece os eventos do calendário aplicáveis ao tribunal e à comarca do processo.

import { type DataISO, ehFimDeSemana, paraDia, somarDias, validarData } from './datas.js';

export const VERSAO_MOTOR = '0.1.0';

export type Unidade = 'dias_uteis' | 'dias_corridos' | 'horas';

export type EfeitoCalendario = 'dia_nao_util' | 'suspensao_prazos' | 'indisponibilidade_sistema';

export interface EventoCalendario {
  id?: string | number;
  descricao: string;
  efeito: EfeitoCalendario;
  dataInicio: DataISO;
  dataFim: DataISO;
}

export interface EntradaPrazo {
  /** Data de disponibilização no Diário (DJEN/DJe). Informe esta OU dataPublicacao. */
  dataDisponibilizacao?: DataISO;
  /** Data de publicação já conhecida (ex.: intimação pessoal, ciência no sistema). */
  dataPublicacao?: DataISO;
  quantidade: number;
  unidade: Unidade;
  emDobro?: boolean;
  eventos: readonly EventoCalendario[];
}

export type MotivoExclusao = 'fim_de_semana' | 'dia_nao_util' | 'suspensao_prazos';

export interface DiaExcluido {
  data: DataISO;
  motivo: MotivoExclusao;
  descricao?: string;
  eventoId?: string | number;
}

export interface Prorrogacao {
  de: DataISO;
  para: DataISO;
  motivo: 'vencimento_em_dia_nao_util' | 'indisponibilidade_sistema';
  descricao?: string;
}

export interface ResultadoPrazo {
  dataDisponibilizacao: DataISO | null;
  dataPublicacao: DataISO;
  inicioContagem: DataISO;
  vencimento: DataISO;
  quantidadeEfetiva: number;
  unidade: Exclude<Unidade, 'horas'>;
  /** Memória de cálculo: dias pulados dentro do período e prorrogações aplicadas. */
  diasExcluidos: DiaExcluido[];
  prorrogacoes: Prorrogacao[];
  versaoMotor: string;
}

/** Limite de segurança: nenhum prazo real atravessa mais de 3 anos de calendário. */
const LIMITE_DIAS = 3 * 366;

class Calendario {
  constructor(private readonly eventos: readonly EventoCalendario[]) {}

  private eventoCom(data: DataISO, efeito: EfeitoCalendario): EventoCalendario | undefined {
    const dia = paraDia(data);
    return this.eventos.find(
      (e) => e.efeito === efeito && paraDia(e.dataInicio) <= dia && dia <= paraDia(e.dataFim),
    );
  }

  /** Dia útil forense: não é fim de semana nem dia sem expediente. */
  motivoNaoUtil(data: DataISO): { motivo: MotivoExclusao; evento?: EventoCalendario } | null {
    if (ehFimDeSemana(data)) return { motivo: 'fim_de_semana' };
    const feriado = this.eventoCom(data, 'dia_nao_util');
    return feriado ? { motivo: 'dia_nao_util', evento: feriado } : null;
  }

  suspensao(data: DataISO): EventoCalendario | undefined {
    return this.eventoCom(data, 'suspensao_prazos');
  }

  indisponibilidade(data: DataISO): EventoCalendario | undefined {
    return this.eventoCom(data, 'indisponibilidade_sistema');
  }

  ehUtil(data: DataISO): boolean {
    return this.motivoNaoUtil(data) === null;
  }

  /** Dia em que o prazo pode correr: útil e fora de suspensão. */
  ehContavel(data: DataISO): boolean {
    return this.ehUtil(data) && !this.suspensao(data);
  }

  proximo(data: DataISO, aceita: (d: DataISO) => boolean): DataISO {
    let d = somarDias(data, 1);
    for (let i = 0; i < LIMITE_DIAS; i++, d = somarDias(d, 1)) {
      if (aceita(d)) return d;
    }
    throw new RangeError(`Nenhum dia válido encontrado em ${LIMITE_DIAS} dias após ${data}`);
  }
}

export function calcularPrazo(entrada: EntradaPrazo): ResultadoPrazo {
  const { quantidade, unidade, emDobro = false, eventos } = entrada;

  if (unidade === 'horas') {
    throw new Error('Prazos em horas ainda não são suportados (fora do MVP)');
  }
  if (!Number.isInteger(quantidade) || quantidade <= 0) {
    throw new RangeError(`quantidade deve ser inteiro positivo; recebido ${quantidade}`);
  }
  if ((entrada.dataDisponibilizacao == null) === (entrada.dataPublicacao == null)) {
    throw new Error('Informe dataDisponibilizacao ou dataPublicacao (exatamente uma)');
  }
  for (const e of eventos) {
    validarData(e.dataInicio, `evento "${e.descricao}" dataInicio`);
    validarData(e.dataFim, `evento "${e.descricao}" dataFim`);
  }

  const cal = new Calendario(eventos);

  // 1. Publicação
  let dataPublicacao: DataISO;
  if (entrada.dataDisponibilizacao != null) {
    validarData(entrada.dataDisponibilizacao, 'dataDisponibilizacao');
    dataPublicacao = cal.proximo(entrada.dataDisponibilizacao, (d) => cal.ehUtil(d));
  } else {
    validarData(entrada.dataPublicacao!, 'dataPublicacao');
    dataPublicacao = entrada.dataPublicacao!;
  }

  // 2. Início da contagem
  const inicioContagem = cal.proximo(dataPublicacao, (d) => cal.ehContavel(d));

  // 3. Contagem
  const quantidadeEfetiva = emDobro ? quantidade * 2 : quantidade;
  const diasExcluidos: DiaExcluido[] = [];
  const excluir = (data: DataISO, motivo: MotivoExclusao, evento?: EventoCalendario) =>
    diasExcluidos.push({
      data,
      motivo,
      ...(evento ? { descricao: evento.descricao, ...(evento.id != null ? { eventoId: evento.id } : {}) } : {}),
    });

  let contados = 0;
  let dia = inicioContagem;
  let vencimento = inicioContagem;
  for (let i = 0; contados < quantidadeEfetiva; i++, dia = somarDias(dia, 1)) {
    if (i > LIMITE_DIAS) throw new RangeError('Prazo excede o limite de segurança do motor');

    const suspensao = cal.suspensao(dia);
    if (suspensao) {
      excluir(dia, 'suspensao_prazos', suspensao);
      continue;
    }
    if (unidade === 'dias_uteis') {
      const naoUtil = cal.motivoNaoUtil(dia);
      if (naoUtil) {
        excluir(dia, naoUtil.motivo, naoUtil.evento);
        continue;
      }
    }
    contados++;
    vencimento = dia;
  }

  // 4. Prorrogações do vencimento: dia não útil (corridos) e indisponibilidade do sistema.
  const prorrogacoes: Prorrogacao[] = [];
  for (let i = 0; i < LIMITE_DIAS; i++) {
    if (!cal.ehContavel(vencimento)) {
      const para = cal.proximo(vencimento, (d) => cal.ehContavel(d));
      prorrogacoes.push({ de: vencimento, para, motivo: 'vencimento_em_dia_nao_util' });
      vencimento = para;
      continue;
    }
    const indisponivel = cal.indisponibilidade(vencimento);
    if (indisponivel) {
      const para = cal.proximo(vencimento, (d) => cal.ehContavel(d));
      prorrogacoes.push({ de: vencimento, para, motivo: 'indisponibilidade_sistema', descricao: indisponivel.descricao });
      vencimento = para;
      continue;
    }
    break;
  }

  return {
    dataDisponibilizacao: entrada.dataDisponibilizacao ?? null,
    dataPublicacao,
    inicioContagem,
    vencimento,
    quantidadeEfetiva,
    unidade,
    diasExcluidos,
    prorrogacoes,
    versaoMotor: VERSAO_MOTOR,
  };
}

export interface MarcoInterno {
  tipo: string;
  diasUteisAntes: number;
  horaLimite?: string;
}

/**
 * Marcos internos (RF-M5.6): D-n em dias úteis antes do vencimento fatal.
 * Um marco que cairia antes do início da contagem é antecipado para o próprio início.
 */
export function calcularMarcos(
  resultado: Pick<ResultadoPrazo, 'inicioContagem' | 'vencimento'>,
  marcos: readonly MarcoInterno[],
  eventos: readonly EventoCalendario[],
): { tipo: string; data: DataISO; horaLimite?: string }[] {
  const cal = new Calendario(eventos);
  const anterior = (data: DataISO): DataISO => {
    let d = somarDias(data, -1);
    for (let i = 0; i < LIMITE_DIAS; i++, d = somarDias(d, -1)) {
      if (cal.ehContavel(d)) return d;
    }
    throw new RangeError('Nenhum dia útil anterior encontrado');
  };

  return marcos.map((m) => {
    let data = resultado.vencimento;
    for (let i = 0; i < m.diasUteisAntes; i++) data = anterior(data);
    if (paraDia(data) < paraDia(resultado.inicioContagem)) data = resultado.inicioContagem;
    return { tipo: m.tipo, data, ...(m.horaLimite ? { horaLimite: m.horaLimite } : {}) };
  });
}
