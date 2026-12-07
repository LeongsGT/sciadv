// Diretrizes do cliente empresa (backlog 386, 393 e 394). Funções puras.
//
// O cliente empresa manda três coisas por escrito, e elas precisam aparecer na hora em que a pessoa
// trabalha, não num PDF guardado: o que ele paga, o que a peça pode dizer e o que precisa de
// autorização antes. Nenhuma delas trava o trabalho — todas dizem o que está fora e por quê, e a
// decisão de seguir assim é de quem assina (e fica registrada).

export type Especie = 'faturamento' | 'peca' | 'aprovacao';
export type Gatilho = 'recurso' | 'acordo' | 'despesa' | 'peca' | 'outro';

export interface Diretriz {
  id: string;
  especie: Especie;
  titulo: string;
  tipoTarefaId: string | null;
  faturavel: boolean | null;
  limiteMinutos: number | null;
  limiteValor: number | null;
  gatilho: Gatilho | null;
  texto: string | null;
  proibido: string[];
}

export interface ResultadoApontamento {
  faturavel: boolean;
  diretrizId: string | null;
  motivo: string | null;
  /** Minutos que passam do teto da diretriz, quando há teto. */
  minutosAcima: number;
}

/** Tira acento e caixa, para comparar texto escrito por gente. */
export const normalizar = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * O que a diretriz de faturamento diz sobre este apontamento.
 * A regra do tipo específico vence a regra geral: o cliente pode dizer "pago tudo, menos reunião
 * interna", e aí a geral é "paga" e a do tipo é "não paga".
 */
export function conferirApontamento(diretrizes: Diretriz[], tipoTarefaId: string | null, minutos: number): ResultadoApontamento {
  const doFaturamento = diretrizes.filter((d) => d.especie === 'faturamento');
  const doTipo = tipoTarefaId ? doFaturamento.find((d) => d.tipoTarefaId === tipoTarefaId) : undefined;
  const geral = doFaturamento.find((d) => d.tipoTarefaId === null);
  const vale = doTipo ?? geral;
  if (!vale) return { faturavel: true, diretrizId: null, motivo: null, minutosAcima: 0 };

  if (vale.faturavel === false) {
    return {
      faturavel: false, diretrizId: vale.id, minutosAcima: 0,
      motivo: `O cliente não paga este trabalho: "${vale.titulo}". A hora fica lançada, mas não entra na fatura.`,
    };
  }
  if (vale.limiteMinutos !== null && minutos > vale.limiteMinutos) {
    return {
      faturavel: true, diretrizId: vale.id, minutosAcima: minutos - vale.limiteMinutos,
      motivo: `O cliente paga até ${vale.limiteMinutos} minuto(s) nesta tarefa ("${vale.titulo}"); você apontou ${minutos}. Os ${minutos - vale.limiteMinutos} minuto(s) acima provavelmente serão glosados.`,
    };
  }
  return { faturavel: true, diretrizId: vale.id, motivo: null, minutosAcima: 0 };
}

export interface PontoDiretriz { diretriz: string; situacao: 'ok' | 'atencao'; comentario: string; trecho: string | null }

/**
 * Confere a peça contra as diretrizes de redação do cliente, antes de enviar (393).
 * Procura as palavras proibidas no texto; o resto da diretriz é mostrado para a pessoa ler, porque
 * "não prometa resultado" não é uma coisa que se confere por palavra.
 */
export function conferirPecaCliente(texto: string, diretrizes: Diretriz[]): PontoDiretriz[] {
  const corpo = normalizar(texto);
  return diretrizes.filter((d) => d.especie === 'peca').map((d): PontoDiretriz => {
    const achadas = d.proibido.filter((p) => p.trim() && corpo.includes(normalizar(p)));
    if (achadas.length) {
      return {
        diretriz: d.titulo, situacao: 'atencao',
        comentario: `O cliente pediu para não usar ${achadas.map((a) => `"${a.trim()}"`).join(', ')}, e ${achadas.length > 1 ? 'aparecem' : 'aparece'} na peça.`,
        trecho: achadas[0]!.trim(),
      };
    }
    return {
      diretriz: d.titulo, situacao: 'ok',
      comentario: d.texto ? d.texto.slice(0, 500) : 'Nada proibido encontrado no texto.',
      trecho: null,
    };
  });
}

/**
 * Este ato precisa de autorização do cliente antes? (394)
 * O valor entra quando a diretriz tem teto: "despesa acima de R$ 500 precisa de autorização".
 */
export function precisaAprovacao(diretrizes: Diretriz[], gatilho: Gatilho, valor: number | null): Diretriz | null {
  for (const d of diretrizes.filter((x) => x.especie === 'aprovacao' && x.gatilho === gatilho)) {
    if (d.limiteValor === null) return d;
    if (valor !== null && valor > Number(d.limiteValor)) return d;
  }
  return null;
}
