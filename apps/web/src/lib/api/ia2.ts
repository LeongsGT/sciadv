// Chamadas da API: copiloto, custo da IA, modelo por tarefa, regras do escritório e acerto
// (backlog 321 a 340).
import { chamar } from './nucleo';

export interface FonteCopiloto { tipo: string; id: string; rotulo: string }

export interface RespostaCopiloto {
  id: string; resposta: string; consulta: string | null; fontes: FonteCopiloto[]; linhas: number;
}

export interface PerguntaCopiloto {
  id: string; pergunta: string; consulta: string | null; resposta: string | null;
  fontes: FonteCopiloto[]; linhas: number; util: boolean | null; em: string;
}

export interface CustoIa {
  tetoCentavos: number | null;
  gastoCentavos: number;
  gastoReais: number;
  situacao: { pode: boolean; aviso: string | null };
  porMes: { mes: string; chamadas: number; entrada: string; saida: string; centavos: number | null; falhas: number }[];
  porModelo: { mes: string; modelo: string; chamadas: number; entrada: string; saida: string; centavos: number | null }[];
  porRecurso: { recurso: string; rotulo: string; chamadas: number; centavos: number | null; modelos: string }[];
  porPessoa: { pessoa: string; chamadas: number; centavos: number | null }[];
  semPreco: string[];
  precos: { modelo: string; entrada: string; saida: string; atualizado_em: string }[];
}

export interface ModeloIa {
  recurso: string; rotulo: string; modelo: string; esforco: string; padrao: boolean; modeloPadrao: string;
}

export interface Condicao { campo: string; operador: string; valor: string }
export type AcaoRegra =
  | { tipo: 'criar_tarefa'; titulo: string; descricao?: string; dias?: number }
  | { tipo: 'avisar'; quem: string; titulo: string; corpo?: string }
  | { tipo: 'etiquetar'; etiqueta: string }
  | { tipo: 'mudar_responsavel'; usuarioId: string };

export interface Regra {
  id: string; nome: string; gatilho: string; condicoes: Condicao[]; acoes: AcaoRegra[];
  ativa: boolean; testada_em: string | null; testada_achados: number | null; execucoes: number; ultima: string | null; frase: string;
}

export interface Gatilho { gatilho: string; rotulo: string; campos: { campo: string; rotulo: string; numero?: boolean }[] }

export interface QualidadeIa {
  janela: number;
  itens: { recurso: string; rotulo: string; amostras: number; acerto: number | null; confiavel: boolean }[];
  aviso: { recurso: string; rotulo: string; acerto: number | null } | null;
}

export const apiIa2 = {
  perguntarCopiloto: (pergunta: string) => chamar<RespostaCopiloto>('POST', '/copiloto/perguntar', { pergunta }),
  consultasCopiloto: () => chamar<{ ligado: boolean; itens: { nome: string; descricao: string }[] }>('GET', '/copiloto/consultas'),
  historicoCopiloto: () => chamar<{ itens: PerguntaCopiloto[] }>('GET', '/copiloto/historico'),
  marcarCopiloto: (id: string, util: boolean) => chamar<{ id: string; util: boolean }>('PATCH', `/copiloto/${id}`, { util }),

  custoIa: (meses = 6) => chamar<CustoIa>('GET', `/ia/custo?meses=${meses}`),
  chamadasIa: () => chamar<{ itens: { id: string; recurso: string; modelo: string; local: boolean; tokens_entrada: number; tokens_saida: number; centavos: string; ms: number; ok: boolean; erro: string | null; em: string; pessoa: string | null }[] }>('GET', '/ia/chamadas'),
  salvarPrecoIa: (corpo: { modelo: string; entrada: string; saida: string }) => chamar<{ modelo: string }>('PUT', '/ia/precos', corpo),
  apagarPrecoIa: (modelo: string) => chamar<{ ok: true }>('DELETE', `/ia/precos/${encodeURIComponent(modelo)}`),
  modelosIa: () => chamar<{ local: { base_url: string | null; modelo_local: string | null }; itens: ModeloIa[] }>('GET', '/ia/modelos'),
  salvarModeloIa: (corpo: { recurso: string; modelo?: string; esforco?: string }) => chamar<{ recurso: string }>('PUT', '/ia/modelos', corpo),
  limitesIa: () => chamar<{ itens: { o_que: string; porque: string; onde: string }[] }>('GET', '/ia/limites'),
  qualidadeIa: (dias = 90) => chamar<QualidadeIa>('GET', `/ia/qualidade?dias=${dias}`),

  regras: () => chamar<{ itens: Regra[]; gatilhos: Gatilho[] }>('GET', '/regras'),
  criarRegra: (corpo: object) => chamar<{ id: string; frase: string }>('POST', '/regras', corpo),
  mexerRegra: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/regras/${id}`, corpo),
  apagarRegra: (id: string) => chamar<{ id: string }>('DELETE', `/regras/${id}`),
  testarRegra: (id: string, dias = 30) =>
    chamar<{ achados: number; exemplos: { alvo: string; resumo: string }[]; frase: string }>('GET', `/regras/${id}/teste?dias=${dias}`),
  execucoesRegras: (dias = 30) =>
    chamar<{ itens: { id: string; regra: string; alvo_tipo: string; alvo_id: string; feito: Record<string, unknown>[]; erro: string | null; em: string }[] }>('GET', `/regras/execucoes?dias=${dias}`),

  // Ajudas de texto (330, 331, 332, 334, 335 e 337)
  linguagemSimples: (texto: string) => chamar<{ texto: string }>('POST', '/ia/linguagem-simples', { texto }),
  resumirTranscricao: (texto: string) => chamar<{ texto: string }>('POST', '/ia/resumir-transcricao', { texto }),
  conferirCalculo: (corpo: { deles: string; nosso?: string }) => chamar<{ texto: string }>('POST', '/ia/conferir-calculo', corpo),
  contraponto: (texto: string) => chamar<{ texto: string }>('POST', '/ia/contraponto', { texto }),
  perguntarDocumento: (id: string, pergunta: string) =>
    chamar<{ resposta: string; trechos: { bloco: number; texto: string }[] }>('POST', `/ia/documentos/${id}/perguntar`, { pergunta }),
  compararVersoesDocumento: (id: string, versaoA: number, versaoB: number) =>
    chamar<{ resposta: string; versoes: [number, number] }>('POST', `/ia/documentos/${id}/comparar`, { versaoA, versaoB }),
};
