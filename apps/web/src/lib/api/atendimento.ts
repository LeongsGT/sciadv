// Chamadas da API: caixa de atendimento, captação e publicidade (backlog 301 a 320).
import { chamar } from './nucleo';

export interface ConversaResumo {
  id: string;
  canal: 'whatsapp' | 'email' | 'portal' | 'telefone' | 'presencial';
  estado: 'aberta' | 'aguardando' | 'resolvida';
  assunto: string | null;
  triagem: Triagem | null;
  pessoa_id: string;
  pessoa: string;
  eh_cliente: boolean;
  telefone: string | null;
  whatsapp: string | null;
  email: string | null;
  processo_id: string | null;
  oportunidade_id: string | null;
  oportunidade: string | null;
  etapa: string | null;
  score: string | null;
  atendente_id: string | null;
  atendente: string | null;
  resposta_atrasada: boolean;
  primeira_em: string | null;
  primeira_resposta_em: string | null;
  ultima_entrada_em: string | null;
  ultima_saida_em: string | null;
  criado_em: string;
  mensagens: number;
  nao_lidas: number;
  ultima: string | null;
  esperando_min: number | null;
}

export interface Triagem {
  area?: string | null;
  urgencia?: 'alta' | 'media' | 'baixa' | null;
  comarca?: string | null;
  resumo?: string | null;
  juridico?: boolean;
  do_escritorio?: boolean | null;
  por?: 'ia' | 'pessoa';
  erro?: string;
}

export interface ConfigAtendimento {
  dias_semana: number[];
  hora_inicio: string;
  hora_fim: string;
  fora_horario_texto: string | null;
  fora_horario_ativo: boolean;
  meta_resposta_min: number;
  triagem_ia: boolean;
  distribuicao: 'manual' | 'rodizio' | 'area';
  retomada_dias: number[];
  avaliacao_ativa: boolean;
}

export interface ModeloWhatsapp {
  id: string;
  nome?: string;
  idioma?: string;
  rotulo: string;
  corpo: string;
  campos: string[];
  uso: string;
  ativo?: boolean;
}

export interface MensagemConversa {
  id: string;
  direcao: 'entrada' | 'saida';
  canal: string;
  texto: string;
  erro: string | null;
  anexo: { tipo: string; nome: string } | null;
  criado_em: string;
  lida_em: string | null;
  autor: string | null;
}

export interface Candidato { id: string; nome: string; areas: string[] | null; ausente: boolean; abertos: number }

export interface PontoPublicidade { regra: string; trecho: string; gravidade: 'impedimento' | 'atencao'; explicacao: string }

export interface TextoPublicidade {
  id: string; titulo: string; onde: string; texto: string; pontos: PontoPublicidade[];
  decisao: 'rascunho' | 'ajustar' | 'aprovado'; decidido_em: string | null; decidido_por: string | null; criado_em: string;
}

export interface OpcaoProposta { nome: string; descricao: string | null; entrada: number; parcelas: number; valorParcela: number; exitoPct: number | null }

export interface Proposta {
  id: string; oportunidade_id: string; titulo: string; pessoa: string; opcoes: OpcaoProposta[]; validade: string;
  estado: 'rascunho' | 'enviada' | 'aceita' | 'recusada' | 'vencida'; opcao_aceita: number | null;
  enviada_em: string | null; respondida_em: string | null; motivo_recusa: string | null; criado_por: string | null; criado_em: string;
}

export interface Parceiro {
  id: string; pessoa_id: string; nome: string; telefone: string | null; email: string | null;
  comissao_pct: string; observacao: string | null; ativo: boolean; indicacoes: number; fechadas: number;
}

export interface Indicacao {
  id: string; parceiro: string; titulo: string; etapa: string; comissao_pct: string; comissao_valor: string | null;
  lancamento_id: string | null; pago_em: string | null; criado_em: string;
}

export interface RelatorioCaptacao {
  janela: number;
  perdas: { motivo: string; total: number; valor: string }[];
  origens: { origem: string; campanha: string; total: number; fechados: number; valor_fechado: string }[];
  propostas: { enviadas: number; aceitas: number; recusadas: number; vencidas: number };
  avaliacoes: { respostas: number; media: string | null };
}

export const apiAtendimento = {
  caixa: (estado?: string, minhas = false) =>
    chamar<{ itens: ConversaResumo[]; resumo: { abertas: number; minhas: number; atrasadas: number; sem_atendente: number }; config: ConfigAtendimento }>(
      'GET', `/atendimento?${new URLSearchParams({ ...(estado ? { estado } : {}), ...(minhas ? { minhas: '1' } : {}) })}`),
  conversa: (id: string) =>
    chamar<{ conversa: ConversaResumo & { area: string | null; score_detalhe: { confianca: string; pontos: { rotulo: string; valor: string }[] } | null; na_janela: boolean | null }; mensagens: MensagemConversa[]; modelos: ModeloWhatsapp[] }>(
      'GET', `/atendimento/${id}`),
  criarConversa: (corpo: object) => chamar<{ id: string; nova: boolean }>('POST', '/atendimento', corpo),
  mexerConversa: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/atendimento/${id}`, corpo),
  responderConversa: (id: string, texto: string) =>
    chamar<{ resultado: { canal: string; ok: boolean; erro?: string }[] }>('POST', `/atendimento/${id}/responder`, { texto }),
  anotarConversa: (id: string, texto: string) => chamar<{ ok: true }>('POST', `/atendimento/${id}/anotar`, { texto }),
  enviarModeloConversa: (id: string, corpo: { modeloId: string; livres?: string[] }) =>
    chamar<{ enviado: true; texto: string }>('POST', `/atendimento/${id}/modelo`, corpo),
  triarConversa: (id: string, corpo: object) => chamar<{ id: string }>('PUT', `/atendimento/${id}/triagem`, corpo),
  relatorioResposta: (dias = 30) =>
    chamar<{ janela: number; meta: number; porCanal: { canal: string; conversas: number; respondidas: number; mediana_min: number | null; pior_min: number | null }[]; porPessoa: { id: string; nome: string; conversas: number; atrasadas: number }[] }>(
      'GET', `/atendimento/relatorio/resposta?dias=${dias}`),
  configAtendimento: () => chamar<{ config: ConfigAtendimento; candidatos: Candidato[]; modelos: ModeloWhatsapp[] }>('GET', '/atendimento/config/tudo'),
  salvarConfigAtendimento: (corpo: object) => chamar<{ ok: true }>('PUT', '/atendimento/config', corpo),
  salvarRodizio: (usuarios: string[]) => chamar<{ no_rodizio: number }>('PUT', '/atendimento/config/rodizio', { usuarios }),
  proximoDoRodizio: (area?: string) =>
    chamar<{ candidatos: Candidato[]; proximo: Candidato | null }>('GET', `/atendimento/config/proximo${area ? `?area=${area}` : ''}`),
  salvarModeloWhatsapp: (corpo: object) => chamar<{ id: string }>('POST', '/atendimento/modelos', corpo),
  ligarModeloWhatsapp: (id: string, ativo: boolean) => chamar<{ id: string }>('PATCH', `/atendimento/modelos/${id}`, { ativo }),
  previaModeloWhatsapp: (id: string, parametros: string[]) => chamar<{ texto: string }>('POST', `/atendimento/modelos/${id}/previa`, { parametros }),
  conferirPublicidade: (texto: string, exigeOab = true) =>
    chamar<{ pontos: PontoPublicidade[] }>('POST', '/atendimento/publicidade/conferir', { texto, exigeOab }),
  publicidade: () => chamar<{ itens: TextoPublicidade[] }>('GET', '/atendimento/publicidade'),
  guardarPublicidade: (corpo: object) => chamar<{ id: string; pontos: PontoPublicidade[] }>('POST', '/atendimento/publicidade', corpo),
  decidirPublicidade: (id: string, decisao: string) => chamar<{ id: string }>('PATCH', `/atendimento/publicidade/${id}`, { decisao }),

  // Captação
  propostas: () => chamar<{ itens: Proposta[] }>('GET', '/captacao/propostas'),
  criarProposta: (corpo: object) => chamar<{ id: string }>('POST', '/captacao/propostas', corpo),
  enviarProposta: (id: string, canal: string) =>
    chamar<{ link: string; resultado: { canal: string; ok: boolean; erro?: string }[] }>('POST', `/captacao/propostas/${id}/enviar`, { canal }),
  fecharProposta: (id: string, opcao?: number) =>
    chamar<{ contratoId: string; lancamentos: string[]; comissaoId: string | null }>('POST', `/captacao/propostas/${id}/fechar`, opcao === undefined ? {} : { opcao }),
  mexerProposta: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/captacao/propostas/${id}`, corpo),
  mandarLinkNaConversa: (id: string, corpo: { tipo: 'assinatura' | 'cobranca'; alvoId: string }) =>
    chamar<{ link: string; resultado: { canal: string; ok: boolean; erro?: string }[] }>('POST', `/captacao/conversas/${id}/link`, corpo),
  calcularScore: (id: string) =>
    chamar<{ nota: number; confianca: string; pontos: { rotulo: string; valor: string }[] }>('POST', `/captacao/oportunidades/${id}/score`, {}),
  salvarOrigem: (id: string, corpo: object) => chamar<{ id: string; origem: Record<string, string> }>('PATCH', `/captacao/oportunidades/${id}/origem`, corpo),
  relatorioCaptacao: (dias = 180) => chamar<RelatorioCaptacao>('GET', `/captacao/relatorio?dias=${dias}`),
  parceiros: () => chamar<{ itens: Parceiro[] }>('GET', '/captacao/parceiros'),
  salvarParceiro: (corpo: object) => chamar<{ id: string }>('POST', '/captacao/parceiros', corpo),
  indicar: (corpo: object) => chamar<{ id: string }>('POST', '/captacao/indicacoes', corpo),
  indicacoes: () => chamar<{ itens: Indicacao[] }>('GET', '/captacao/indicacoes'),
};
