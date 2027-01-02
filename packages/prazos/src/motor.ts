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
// 7. Rito (backlog 55): Juizados Especiais (Lei 9.099/95, art. 12-A; Lei 10.259/01, art. 9º;
//    Lei 12.153/09, art. 7º) contam em dias úteis e não têm prazo em dobro, nem para a Fazenda;
//    trabalhista (CLT, art. 775) conta em dias úteis; penal (CPP, art. 798) conta dias corridos,
//    sem suspensão pelo recesso, começando no primeiro dia útil após a intimação (Súmula 310/STF)
//    e prorrogando o vencimento em dia sem expediente para o primeiro dia útil.
// 8. Prazo em horas (backlog 59): contado minuto a minuto (CC, art. 132, § 4º) a partir da intimação.
//
// O motor é determinístico: mesma entrada, mesma saída. Ele não consulta banco; quem chama
// fornece os eventos do calendário aplicáveis ao tribunal e à comarca do processo.

import { type DataISO, ehFimDeSemana, paraDia, somarDias, validarData } from './datas.js';

export const VERSAO_MOTOR = '0.2.0';

export type Rito = 'comum' | 'juizado_especial' | 'juizado_fazenda' | 'trabalhista' | 'penal';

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
  /** Regras próprias do rito; padrão: comum (CPC). */
  rito?: Rito;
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
  rito: Rito;
  /** Ajustes que o rito impôs ao pedido (ex.: dobro recusado no Juizado). */
  avisos: string[];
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
  const { quantidade, eventos } = entrada;
  const rito: Rito = entrada.rito ?? 'comum';
  const avisos: string[] = [];
  let unidade = entrada.unidade;
  let emDobro = entrada.emDobro ?? false;

  if (unidade === 'horas') {
    throw new Error('Prazo em horas: use calcularPrazoHoras, com a data e a hora da intimação.');
  }
  if ((rito === 'juizado_especial' || rito === 'juizado_fazenda') && emDobro) {
    emDobro = false;
    avisos.push(rito === 'juizado_fazenda'
      ? 'Nos Juizados da Fazenda Pública e Federais não há prazo diferenciado, nem para a Fazenda (Lei 12.153/09, art. 7º; Lei 10.259/01, art. 9º): contado sem dobro.'
      : 'No Juizado Especial não há prazo em dobro (Lei 9.099/95): contado sem dobro.');
  }
  if ((rito === 'juizado_especial' || rito === 'juizado_fazenda' || rito === 'trabalhista') && unidade === 'dias_corridos') {
    avisos.push(rito === 'trabalhista'
      ? 'Na Justiça do Trabalho os prazos são em dias úteis (CLT, art. 775). Confira se este prazo é mesmo em dias corridos.'
      : 'Nos Juizados os prazos processuais são em dias úteis (Lei 9.099/95, art. 12-A). Confira se este prazo é mesmo em dias corridos.');
  }
  if (rito === 'penal') {
    if (unidade === 'dias_uteis') avisos.push('Processo penal: prazos contínuos (CPP, art. 798), contados em dias corridos.');
    unidade = 'dias_corridos';
    avisos.push('Processo penal: o recesso forense não suspende o prazo (CPP, art. 798); vencimento em dia sem expediente vai para o primeiro dia útil (art. 798, § 3º).');
  }
  const penal = rito === 'penal';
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

  // No penal, o recesso ("suspensão") não suspende nem adia o início: o prazo corre por ele.
  // Só o vencimento que cair no recesso vai para o primeiro dia útil (calVencimento).
  const cal = new Calendario(penal ? eventos.filter((e) => e.efeito !== 'suspensao_prazos') : eventos);
  const calVencimento = penal
    ? new Calendario(eventos.map((e) => (e.efeito === 'suspensao_prazos' ? { ...e, efeito: 'dia_nao_util' as const } : e)))
    : cal;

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
  // Penal: começa no primeiro dia útil após a intimação (Súmula 310/STF) e corre sem parar.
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
    if (!calVencimento.ehContavel(vencimento)) {
      const para = calVencimento.proximo(vencimento, (d) => calVencimento.ehContavel(d));
      prorrogacoes.push({ de: vencimento, para, motivo: 'vencimento_em_dia_nao_util' });
      vencimento = para;
      continue;
    }
    const indisponivel = calVencimento.indisponibilidade(vencimento);
    if (indisponivel) {
      const para = calVencimento.proximo(vencimento, (d) => calVencimento.ehContavel(d));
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
    rito,
    avisos,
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
  resultado: Pick<ResultadoPrazo, 'inicioContagem' | 'vencimento'> & { rito?: Rito },
  marcos: readonly MarcoInterno[],
  eventos: readonly EventoCalendario[],
): { tipo: string; data: DataISO; horaLimite?: string }[] {
  const cal = new Calendario(eventos);
  // No penal o recesso não suspende o prazo (CPP, art. 798), e calcularPrazo já conta
  // por ele. Um marco D-n não pode saltar por cima do que o prazo atravessou: bastava
  // usar ehContavel para um vencimento de 21/01 render o marco em 18/12, 34 dias antes
  // e fora do prazo. No penal, portanto, só se exige que o dia seja útil.
  const penal = resultado.rito === 'penal';
  const serve = (d: DataISO): boolean => (penal ? cal.ehUtil(d) : cal.ehContavel(d));
  const anterior = (data: DataISO): DataISO => {
    let d = somarDias(data, -1);
    for (let i = 0; i < LIMITE_DIAS; i++, d = somarDias(d, -1)) {
      if (serve(d)) return d;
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


export interface EntradaPrazoHoras {
  /** Momento da intimação no fuso do processo: AAAA-MM-DDTHH:MM. */
  inicio: string;
  horas: number;
  eventos: readonly EventoCalendario[];
}

export interface ResultadoPrazoHoras {
  inicio: string;
  vencimentoData: DataISO;
  vencimentoHora: string;
  horas: number;
  avisos: string[];
  versaoMotor: string;
}

/** Prazo em horas, minuto a minuto (CC, art. 132, § 4º). */
export function calcularPrazoHoras(entrada: EntradaPrazoHoras): ResultadoPrazoHoras {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(entrada.inicio);
  if (!m) throw new Error('Informe a data e a hora da intimação (AAAA-MM-DDTHH:MM).');
  validarData(m[1]!, 'data da intimação');
  // A expressão acima confere o formato, não a faixa: sem isto, "T25:99" passava e o
  // vencimento saía deslocado em silêncio, que é o pior jeito de errar um prazo.
  const hora = Number(m[2]);
  const minuto = Number(m[3]);
  if (hora > 23 || minuto > 59) {
    throw new RangeError(
      `Hora da intimação inválida: ${m[2]}:${m[3]}. Use hora de 00 a 23 e minuto de 00 a 59.`,
    );
  }
  if (!Number.isInteger(entrada.horas) || entrada.horas <= 0 || entrada.horas > 720) {
    throw new RangeError('As horas devem ser um número inteiro entre 1 e 720.');
  }
  const minutos = Number(m[2]) * 60 + Number(m[3]) + entrada.horas * 60;
  const vencimentoData = somarDias(m[1]!, Math.floor(minutos / 1440));
  const resto = minutos % 1440;
  const vencimentoHora = `${String(Math.floor(resto / 60)).padStart(2, '0')}:${String(resto % 60).padStart(2, '0')}`;
  const avisos: string[] = [];
  const cal = new Calendario(entrada.eventos);
  if (!cal.ehUtil(vencimentoData)) {
    avisos.push('O vencimento cai em dia sem expediente forense. Confira se o juízo prorroga para o primeiro dia útil.');
  }
  return { inicio: entrada.inicio, vencimentoData, vencimentoHora, horas: entrada.horas, avisos, versaoMotor: VERSAO_MOTOR };
}
