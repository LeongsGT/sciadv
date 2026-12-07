// Financeiro avançado: as regras menores do bloco (backlog 402, 411, 412, 415 e 418). Puras.

import { createHash } from 'node:crypto';

const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// --- Conciliação automática com a folga do escritório (402) -------------------------------------

export interface ItemParaCasar { data: string; valor: number; descricao: string }
export interface CandidatoParaCasar { id: string; vencimento: string; valor: number; pago: boolean; pessoa: string | null }

export interface Casamento {
  lancamentoId: string | null;
  motivo: string;
  /** Falso quando há mais de um candidato possível: aí é a pessoa quem decide. */
  semDuvida: boolean;
  candidatos: number;
}

const dias = (de: string, ate: string) =>
  Math.abs(Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000));

/**
 * Casa o item do extrato com o lançamento quando não há dúvida, respeitando a folga que o
 * escritório aceitou: dias de diferença entre o extrato e o vencimento, e centavos de diferença no
 * valor (tarifa de boleto, arredondamento do Pix).
 *
 * "Sem dúvida" é um só candidato dentro da folga. Dois candidatos iguais param aqui de propósito:
 * escolher um deles por sorteio é pior do que perguntar.
 */
export function casarComFolga(
  item: ItemParaCasar,
  candidatos: CandidatoParaCasar[],
  folga: { dias: number; centavos: number },
): Casamento {
  const alvo = Math.abs(item.valor);
  const cabem = candidatos.filter((c) =>
    Math.abs(Math.round((Math.abs(c.valor) - alvo) * 100)) <= folga.centavos
    && dias(c.vencimento, item.data) <= folga.dias);

  if (cabem.length === 0) {
    const porValor = candidatos.filter((c) => Math.abs(Math.round((Math.abs(c.valor) - alvo) * 100)) <= folga.centavos);
    return {
      lancamentoId: null, semDuvida: false, candidatos: 0,
      motivo: porValor.length
        ? `${porValor.length} lançamento(s) com o mesmo valor, mas fora da folga de ${folga.dias} dia(s).`
        : 'Nenhum lançamento com este valor dentro da folga.',
    };
  }
  if (cabem.length > 1) {
    return {
      lancamentoId: null, semDuvida: false, candidatos: cabem.length,
      motivo: `${cabem.length} lançamentos cabem neste item (mesmo valor, datas próximas). Escolher por conta própria seria chute: a decisão é de quem confere.`,
    };
  }
  const unico = cabem[0]!;
  const diferenca = Math.round((Math.abs(unico.valor) - alvo) * 100);
  return {
    lancamentoId: unico.id, semDuvida: true, candidatos: 1,
    motivo: `Um só lançamento cabe: ${unico.pessoa ?? 'sem cliente'}, vencimento ${unico.vencimento.split('-').reverse().join('/')}`
      + `${dias(unico.vencimento, item.data) ? `, ${dias(unico.vencimento, item.data)} dia(s) de diferença` : ', na data exata'}`
      + `${diferenca ? `, ${Math.abs(diferenca)} centavo(s) de diferença` : ''}.`,
  };
}

// --- Tabela de hora por cliente, senioridade e tipo (411) ---------------------------------------

export type Senioridade = 'socio' | 'coordenador' | 'advogado' | 'estagiario' | 'administrativo';
export type TipoTrabalho = 'contencioso' | 'consultivo' | 'audiencia' | 'diligencia' | 'reuniao';

export interface ItemTabela {
  senioridade: Senioridade | null;
  tipoTrabalho: TipoTrabalho | null;
  valorHora: number;
}

export interface EscolhaDeHora {
  valorHora: number | null;
  /** Como a linha foi escolhida, para a fatura poder explicar o valor. */
  motivo: string;
}

/**
 * Escolhe a linha da tabela: a mais específica vence. Senioridade e tipo preenchidos ganham de só
 * um deles, que ganha da linha geral — é o que o contrato quer dizer com "sócio em audiência".
 */
export function escolherValorHora(itens: ItemTabela[], senioridade: Senioridade, tipo: TipoTrabalho | null): EscolhaDeHora {
  // A linha com senioridade ou tipo preenchidos e diferentes dos pedidos não serve: ela é excluída,
  // e não apenas vale menos. (Valendo menos, "sócio em audiência" ganharia da linha geral quando o
  // pedido fosse sócio no consultivo, que é exatamente o erro que isto evita.)
  const serve = (i: ItemTabela) =>
    (i.senioridade === null || i.senioridade === senioridade)
    && (i.tipoTrabalho === null || i.tipoTrabalho === tipo);
  const pontos = (i: ItemTabela) => (i.senioridade === null ? 0 : 2) + (i.tipoTrabalho === null ? 0 : 1);
  const cabem = itens.filter(serve).sort((a, b) => pontos(b) - pontos(a));
  const escolhida = cabem[0];
  if (!escolhida) return { valorHora: null, motivo: 'Nenhuma linha da tabela serve para esta senioridade e tipo de trabalho.' };
  const comoFoi = [
    escolhida.senioridade ? `senioridade ${escolhida.senioridade}` : 'qualquer senioridade',
    escolhida.tipoTrabalho ? `trabalho ${escolhida.tipoTrabalho}` : 'qualquer tipo de trabalho',
  ].join(', ');
  return { valorHora: centavos(escolhida.valorHora), motivo: `Linha da tabela para ${comoFoi}: ${dinheiro(centavos(escolhida.valorHora))} a hora.` };
}

// --- Êxito pelo proveito real (412) -------------------------------------------------------------

export type BaseExito = 'valor_causa' | 'proveito_real' | 'valor_fixo_exito';

export interface Exito {
  base: BaseExito;
  percentual: number | null;
  valorCausa: number | null;
  proveitoValor: number | null;
  valorFixo: number | null;
}

export interface ResultadoExito { valor: number | null; base: number | null; memoria: string[]; avisos: string[] }

/**
 * O honorário de êxito. A diferença entre as bases não é detalhe: 20% do valor da causa de um
 * processo que terminou em acordo de metade é quase o dobro do que 20% do que o cliente recebeu.
 */
export function calcularExito(e: Exito): ResultadoExito {
  const avisos: string[] = [];
  if (e.base === 'valor_fixo_exito') {
    if (e.valorFixo === null) return { valor: null, base: null, memoria: [], avisos: ['O contrato é de valor fixo de êxito, mas o valor não está preenchido.'] };
    return { valor: centavos(e.valorFixo), base: null, memoria: [`Êxito de valor fixo combinado: ${dinheiro(centavos(e.valorFixo))}.`], avisos };
  }
  if (e.percentual === null) {
    return { valor: null, base: null, memoria: [], avisos: ['O contrato é de êxito por percentual, mas o percentual não está preenchido.'] };
  }
  const base = e.base === 'proveito_real' ? e.proveitoValor : e.valorCausa;
  if (base === null) {
    return {
      valor: null, base: null, memoria: [],
      avisos: [e.base === 'proveito_real'
        ? 'O contrato é pelo proveito real, e o proveito do cliente ainda não foi apurado. Lance o que ele efetivamente recebeu ou deixou de pagar.'
        : 'O contrato é pelo valor da causa, e o processo não tem valor da causa preenchido.'],
    };
  }
  if (e.base === 'valor_causa' && e.proveitoValor !== null && Math.abs(e.proveitoValor - base) > base * 0.2) {
    avisos.push(`O proveito apurado (${dinheiro(e.proveitoValor)}) está longe do valor da causa (${dinheiro(base)}). O contrato manda cobrar pelo valor da causa, mas vale conferir se é isso que o cliente entendeu.`);
  }
  return {
    valor: centavos(base * (e.percentual / 100)),
    base: centavos(base),
    memoria: [
      e.base === 'proveito_real'
        ? `Base: o proveito real do cliente, ${dinheiro(centavos(base))}.`
        : `Base: o valor da causa, ${dinheiro(centavos(base))}.`,
      `${String(e.percentual).replace('.', ',')}% sobre a base = ${dinheiro(centavos(base * (e.percentual / 100)))}.`,
    ],
    avisos,
  };
}

// --- Inadimplência com corte combinado (415) ----------------------------------------------------

export type Consequencia = 'avisar' | 'avisar_socio' | 'suspender_novos' | 'suspender_tudo' | 'protestar' | 'encerrar';

export interface Politica { id: string; diasAtraso: number; oQue: Consequencia; texto: string | null }
export interface Devedor { pessoaId: string; nome: string; diasAtraso: number; valorEmAtraso: number }

export interface AplicarPolitica {
  pessoaId: string;
  nome: string;
  politicaId: string;
  oQue: Consequencia;
  diasAtraso: number;
  valorEmAtraso: number;
  recado: string;
}

const EXPLICA: Record<Consequencia, string> = {
  avisar: 'avisar o cliente',
  avisar_socio: 'avisar o sócio responsável',
  suspender_novos: 'não aceitar serviço novo deste cliente',
  suspender_tudo: 'suspender o atendimento',
  protestar: 'protestar o título',
  encerrar: 'encerrar o contrato',
};

/**
 * O que a política manda fazer agora, por devedor. Aplica só o passo mais grave que o atraso já
 * alcançou e que ainda não foi aplicado: aplicar os quatro de uma vez transformaria um atraso de
 * 90 dias em quatro mensagens no mesmo minuto.
 */
export function oQueAplicar(devedores: Devedor[], politicas: Politica[], jaAplicadas: Set<string>): AplicarPolitica[] {
  const ordenadas = [...politicas].sort((a, b) => b.diasAtraso - a.diasAtraso);
  const saida: AplicarPolitica[] = [];
  for (const d of devedores) {
    const cabe = ordenadas.filter((p) => d.diasAtraso >= p.diasAtraso && !jaAplicadas.has(`${d.pessoaId}:${p.id}`));
    const p = cabe[0];
    if (!p) continue;
    saida.push({
      pessoaId: d.pessoaId, nome: d.nome, politicaId: p.id, oQue: p.oQue,
      diasAtraso: d.diasAtraso, valorEmAtraso: centavos(d.valorEmAtraso),
      recado: `${d.nome} está ${d.diasAtraso} dia(s) em atraso, com ${dinheiro(centavos(d.valorEmAtraso))}. `
        + `O combinado a partir de ${p.diasAtraso} dia(s) é ${EXPLICA[p.oQue]}.`
        + (p.texto ? ` Texto combinado: ${p.texto}` : ''),
    });
  }
  return saida;
}

// --- Conferência mensal assinada (418) ----------------------------------------------------------

/**
 * A assinatura da conferência: sha-256 do mês, dos números conferidos e de quem conferiu. Se alguém
 * mexer num lançamento daquele mês depois, os números mudam e a assinatura deixa de fechar — que é
 * exatamente o que a conferência deve provar.
 */
export function assinarConferencia(mes: string, numeros: Record<string, unknown>, itens: unknown, usuarioId: string): string {
  // Chaves em ordem: o mesmo conteúdo precisa dar sempre o mesmo hash.
  const ordenado = JSON.stringify(numeros, Object.keys(numeros).sort());
  return createHash('sha256').update([mes, ordenado, JSON.stringify(itens), usuarioId].join('|')).digest('hex');
}

export function conferirAssinatura(
  mes: string, numeros: Record<string, unknown>, itens: unknown, usuarioId: string, assinatura: string,
): boolean {
  return assinarConferencia(mes, numeros, itens, usuarioId) === assinatura;
}
