// Custo e escolha do modelo (backlog 322 e 324). Sem banco, para ser fácil de testar.
//
// O SciAdv não inventa preço: a conta em reais só sai quando o escritório cadastra o preço do
// modelo (app.ia_precos), lido da página de preços de quem fornece. Sem preço cadastrado, a tela
// mostra os tokens e diz que o custo não está estimado.

/** Os usos de IA do sistema, cada um com o modelo e o esforço que fazem sentido por padrão. */
export const RECURSOS = {
  copiloto: { rotulo: 'Copiloto do escritório', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  copiloto_escolha: { rotulo: 'Copiloto: escolher a consulta', modelo: 'claude-haiku-5-5', esforco: 'low' },
  classificacao: { rotulo: 'Classificar intimação', modelo: 'claude-haiku-5-5', esforco: 'low' },
  triagem_atendimento: { rotulo: 'Triagem do atendimento', modelo: 'claude-haiku-5-5', esforco: 'low' },
  sugestao_prazo: { rotulo: 'Sugestão de prazo e tarefa', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  resumo_processo: { rotulo: 'Resumo do processo', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  resumo_semana: { rotulo: 'Resumo da semana', modelo: 'claude-haiku-5-5', esforco: 'low' },
  resumo_documento: { rotulo: 'Resumo de documento', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  pergunta_documento: { rotulo: 'Pergunta sobre um documento', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  comparar_versoes: { rotulo: 'Comparar versões de documento', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  acervo: { rotulo: 'Pergunta sobre o acervo', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  revisao_contrato: { rotulo: 'Revisão de contrato', modelo: 'claude-opus-5-5', esforco: 'high' },
  revisao_peca: { rotulo: 'Revisão da peça', modelo: 'claude-opus-5-5', esforco: 'high' },
  rascunho_peca: { rotulo: 'Rascunho de peça', modelo: 'claude-opus-5-5', esforco: 'high' },
  contraponto: { rotulo: 'Precedente contrário à tese', modelo: 'claude-opus-5-5', esforco: 'high' },
  conferir_calculo: { rotulo: 'Conferência de cálculo', modelo: 'claude-opus-5-5', esforco: 'high' },
  linguagem_simples: { rotulo: 'Reescrever em linguagem simples', modelo: 'claude-haiku-5-5', esforco: 'low' },
  resumo_transcricao: { rotulo: 'Resumo de transcrição', modelo: 'claude-sonnet-5-5', esforco: 'medium' },
  teste: { rotulo: 'Teste da chave', modelo: 'claude-haiku-5-5', esforco: 'low' },
} as const;

export type Recurso = keyof typeof RECURSOS;
export type Esforco = 'low' | 'medium' | 'high';

export const ehRecurso = (v: string): v is Recurso => Object.hasOwn(RECURSOS, v);

/**
 * Qual modelo usar: o que o escritório escolheu para aquela tarefa, o modelo de casa (quando a IA
 * local está ligada) ou o padrão do SciAdv.
 */
export function escolherModelo(
  recurso: Recurso,
  escolhas: { recurso: string; modelo: string; esforco: string }[],
  local: { base_url: string | null; modelo_local: string | null },
): { modelo: string; esforco: Esforco; local: boolean } {
  const escolha = escolhas.find((e) => e.recurso === recurso);
  if (escolha) {
    return {
      modelo: escolha.modelo,
      esforco: (['low', 'medium', 'high'] as const).includes(escolha.esforco as Esforco) ? (escolha.esforco as Esforco) : 'low',
      local: Boolean(local.base_url && escolha.modelo === local.modelo_local),
    };
  }
  if (local.base_url && local.modelo_local) return { modelo: local.modelo_local, esforco: 'medium', local: true };
  const padrao = RECURSOS[recurso];
  return { modelo: padrao.modelo, esforco: padrao.esforco as Esforco, local: false };
}

/**
 * Quanto custou, em centavos, pela tabela de preços do escritório. Devolve null quando o preço
 * daquele modelo não está cadastrado: é melhor dizer "não sei" do que mostrar um número inventado.
 */
export function custoCentavos(
  modelo: string,
  tokens: { entrada: number; saida: number },
  precos: { modelo: string; entrada_centavos_mi: string | number; saida_centavos_mi: string | number }[],
): number | null {
  const p = precos.find((x) => x.modelo === modelo);
  if (!p) return null;
  const centavos = (tokens.entrada / 1_000_000) * Number(p.entrada_centavos_mi)
    + (tokens.saida / 1_000_000) * Number(p.saida_centavos_mi);
  return Math.round(centavos * 10_000) / 10_000;
}

/** Em reais, para a tela. */
export const emReais = (centavos: number) => Math.round(centavos) / 100;

export interface Teto { teto_mes_centavos: number | null; gasto_centavos: number }

/**
 * O que fazer antes de chamar a IA: deixar passar, avisar que está perto do teto ou cortar.
 * O corte é antes da chamada, nunca depois: quem estourou não descobre pela fatura.
 */
export function conferirTeto(t: Teto): { pode: boolean; aviso: string | null } {
  if (t.teto_mes_centavos === null) return { pode: true, aviso: null };
  if (t.gasto_centavos >= t.teto_mes_centavos) {
    return {
      pode: false,
      aviso: `O escritório definiu um teto de R$ ${emReais(t.teto_mes_centavos).toFixed(2)} por mês para a IA e ele já foi atingido `
        + `(R$ ${emReais(t.gasto_centavos).toFixed(2)}). Um sócio pode alterar o teto em Configurações → Assistente de IA.`,
    };
  }
  if (t.gasto_centavos >= t.teto_mes_centavos * 0.8) {
    return { pode: true, aviso: `A IA já consumiu ${Math.round((t.gasto_centavos / t.teto_mes_centavos) * 100)}% do teto do mês.` };
  }
  return { pode: true, aviso: null };
}

/** Modelos com troca automática no servidor quando recusam (Haiku e IA de casa não têm). */
export const temFallback = (modelo: string, local: boolean) => !local && /^claude-(opus|sonnet|fable|mythos)-/.test(modelo);
