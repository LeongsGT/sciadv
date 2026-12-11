// Chamadas da API: cliente empresa e departamento jurídico (backlog 386 a 400).
import { chamar } from './nucleo';

export interface ClienteEmpresa {
  id: string; nome: string; documento: string | null;
  demandas_abertas: number; aprovacoes_pendentes: number; diretrizes: number;
  prazos_combinados: number; processos: number;
}

export interface SituacaoOrcamento { pctHoras: number | null; pctValor: number | null; passou: boolean; avisar: boolean; recado: string }
export interface OrcamentoCaso {
  id: string; titulo: string; estado: string; horas_previstas: string | null; valor_previsto: string | null;
  aviso_pct: number; horas_feitas: number; gasto: number; pessoa: string; numero_cnj: string | null;
  aprovado_em: string | null; aprovado_por: string | null; situacao: SituacaoOrcamento;
}

export interface Aprovacao {
  id: string; tipo: string; titulo: string; justificativa: string | null; valor: number | null;
  prazo: string | null; estado: string; pedida_em: string; decidida_em: string | null;
  decidida_por: string | null; resposta: string | null; pessoa: string; numero_cnj: string | null; pedida_por: string;
}

export interface Apuracao {
  tipo: string; horasResposta: number; horasEntrega: number | null;
  respondidas: number; respondidasNoPrazo: number; entregues: number; entreguesNoPrazo: number;
  semResposta: number; acertoResposta: number | null; acertoEntrega: number | null;
  fora: { id: string; titulo: string; o_que: 'resposta' | 'entrega'; horasGastas: number }[];
}

export interface Demanda {
  id: string; tipo: string; titulo: string; estado: string; prazo: string | null; solicitante: string | null;
  criado_em: string; primeira_resposta_em: string | null; entregue_em: string | null;
  pessoa: string; responsavel: string | null; responsavel_id: string | null; orcamento: string | null;
  minutos: number; horas_resposta: number | null; horas_entrega: number | null; so_expediente: boolean | null;
}

export interface Contingencia {
  dataCorte: string; padraoDoCliente: boolean; observacao: string | null;
  linhas: { risco: string; rotulo: string; provisiona: boolean; processos: number; valor: number }[];
  totalProvisionado: number; totalInformado: number;
}

export interface PreviaFatura {
  cliente: string; de: string; ate: string;
  linhas: { data: string; descricao: string; timekeeperNome: string; timekeeperClasse: string; utbmsTarefa: string | null; utbmsAtividade: string | null; horas: number; valorHora: number; total: number }[];
  total: number; faltando: string[];
  foraPorDiretriz: { apontamentos: number; horas: number };
  semValorHora: number;
}

export interface Denuncia {
  id: string; protocolo: string; anonima: boolean; categoria: string; estado: string;
  recebida_em: string; concluida_em: string | null; canal: string; apurador: string | null; passos: number;
}

export interface Pauta {
  decididos: Record<string, unknown>[];
  audiencias: Record<string, unknown>[];
  aprovacoesPendentes: Record<string, unknown>[];
  demandasAbertas: Record<string, unknown>[];
  orcamentosNoLimite: Record<string, unknown>[];
  compromissosAnteriores: Record<string, unknown>[];
}

export const apiEmpresa = {
  clientesEmpresa: () => chamar<ClienteEmpresa[]>('GET', '/empresa/clientes'),
  conferirPecaCliente: (pessoaId: string, texto: string) =>
    chamar<{ pontos: { diretriz: string; situacao: 'ok' | 'atencao'; comentario: string; trecho: string | null }[]; aviso: string }>(
      'POST', `/empresa/clientes/${pessoaId}/conferir-peca`, { texto }),

  orcamentosCaso: (pessoaId?: string) =>
    chamar<OrcamentoCaso[]>('GET', `/empresa/orcamentos${pessoaId ? `?pessoaId=${pessoaId}` : ''}`),
  criarOrcamentoCaso: (corpo: object) => chamar<{ id: string; titulo: string; estado: string }>('POST', '/empresa/orcamentos', corpo),
  moverOrcamentoCaso: (id: string, corpo: object) => chamar<{ id: string; estado: string }>('PATCH', `/empresa/orcamentos/${id}`, corpo),

  aprovacoesCliente: (filtros: Record<string, string> = {}) =>
    chamar<Aprovacao[]>('GET', `/empresa/aprovacoes?${new URLSearchParams(filtros)}`),
  pedirAprovacao: (corpo: object) =>
    chamar<{ id: string; exigidoPelaDiretriz: string | null; recado: string }>('POST', '/empresa/aprovacoes', corpo),
  decidirAprovacaoAqui: (id: string, corpo: object) => chamar<{ id: string; estado: string }>('PATCH', `/empresa/aprovacoes/${id}`, corpo),

  prazoCombinado: (pessoaId: string, dias = 90) =>
    chamar<{ dias?: number; combinados: unknown[]; apuracao: Apuracao[]; aviso: string | null }>('GET', `/empresa/clientes/${pessoaId}/prazo-combinado?dias=${dias}`),
  contingenciaCliente: (pessoaId: string) => chamar<Contingencia>('GET', `/empresa/clientes/${pessoaId}/contingencia`),
  satisfacaoEmpresa: (pessoaId: string, meses = 12) =>
    chamar<{ meses: number; porCaso: Record<string, unknown>[]; porPeriodo: Record<string, unknown>[]; enviadas: number; respondidas: number; aviso: string | null }>(
      'GET', `/empresa/clientes/${pessoaId}/satisfacao?meses=${meses}`),

  enviarSatisfacao: (pessoaId: string, mes?: string, reenviar = false) =>
    chamar<{ mes: string; destinatarios: number; emails: number; jaEnviado: boolean; aviso?: string; respostas: number; media: number | null; nps: number | null }>(
      'POST', `/empresa/clientes/${pessoaId}/satisfacao/enviar`, { ...(mes ? { mes } : {}), ...(reenviar ? { reenviar: true } : {}) }),
  enviarContratoAssinatura: (contratoId: string, corpo: { documentoId: string; signatarios?: { nome: string; email?: string }[] }) =>
    chamar<{ contratoId: string; assinaturaId: string; estado: string; signatarios: { nome: string; link: string; email: string | null; enviado: boolean; expiraEm: string }[] }>(
      'POST', `/contratos-cliente/${contratoId}/assinatura`, corpo),
  pautaCarteira: (pessoaId: string) => chamar<Pauta>('GET', `/empresa/clientes/${pessoaId}/pauta`),
  reunioesCarteira: (pessoaId: string) =>
    chamar<{ id: string; data_hora: string; participantes: string | null; pauta: Pauta; ata: string | null; realizada_em: string | null; compromissos: number; abertos: number }[]>(
      'GET', `/empresa/clientes/${pessoaId}/reunioes`),
  criarReuniaoCarteira: (pessoaId: string, corpo: object) => chamar<{ id: string; pauta: Pauta }>('POST', `/empresa/clientes/${pessoaId}/reunioes`, corpo),
  fecharReuniaoCarteira: (id: string, corpo: object) =>
    chamar<{ ok: true; compromissos: number; tarefas: number; tarefaIds: string[]; recado: string }>('PATCH', `/empresa/reunioes/${id}`, corpo),
  modoJuridicoInterno: (ligado: boolean) => chamar<{ ligado: boolean; recado: string }>('PATCH', '/empresa/modo-juridico-interno', { ligado }),

  demandas: (filtros: Record<string, string> = {}) => chamar<Demanda[]>('GET', `/demandas?${new URLSearchParams(filtros)}`),
  demanda: (id: string) =>
    chamar<{ demanda: Record<string, unknown> & { id: string; titulo: string; estado: string }; horas: { id: string; data: string; minutos: number; descricao: string | null; faturavel: boolean; diretriz_motivo: string | null; quem: string }[]; parceiros: { id: string; nome: string; papel: string; o_que_faz: string | null }[] }>(
      'GET', `/demandas/${id}`),
  criarDemanda: (corpo: object) =>
    chamar<{ id: string; prazoCombinado: { resposta: string; entrega: string | null; soExpediente: boolean } | null }>('POST', '/demandas', corpo),
  alterarDemanda: (id: string, corpo: object) =>
    chamar<{ id: string; estado: string; primeira_resposta_em: string | null; entregue_em: string | null }>('PATCH', `/demandas/${id}`, corpo),
  apagarDemanda: (id: string) => chamar<{ ok: true }>('DELETE', `/demandas/${id}`),

  configFatura: () => chamar<{ config: { law_firm_id: string | null; law_firm_cnpj: string | null; moeda: string }; semUtbms: string }>('GET', '/faturas/config'),
  salvarConfigFatura: (corpo: object) => chamar<{ ok: true }>('POST', '/faturas/config', corpo),
  previaFatura: (pessoaId: string, de: string, ate: string) =>
    chamar<PreviaFatura>('GET', `/faturas/previa?${new URLSearchParams({ pessoaId, de, ate })}`),

  canaisDenuncia: () =>
    chamar<{ id: string; nome: string; aceita_anonima: boolean; ativo: boolean; criado_em: string; cliente: string | null; denuncias: number; abertas: number }[]>('GET', '/denuncias/canais'),
  criarCanalDenuncia: (corpo: object) => chamar<{ id: string; token: string; recado: string }>('POST', '/denuncias/canais', corpo),
  mexerCanalDenuncia: (id: string, ativo: boolean) => chamar<{ id: string; ativo: boolean }>('PATCH', `/denuncias/canais/${id}`, { ativo }),
  denuncias: () => chamar<Denuncia[]>('GET', '/denuncias'),
  denuncia: (id: string) =>
    chamar<{ denuncia: Record<string, unknown> & { id: string; protocolo: string; relato: string; estado: string }; passos: { id: string; o_que: string; quando: string; por: string }[] }>(
      'GET', `/denuncias/${id}`),
  mexerDenuncia: (id: string, corpo: object) => chamar<{ id: string; estado: string; protocolo: string }>('PATCH', `/denuncias/${id}`, corpo),
  passoDenuncia: (id: string, oQue: string) => chamar<{ ok: true }>('POST', `/denuncias/${id}/passos`, { oQue }),
  relatorioDenuncias: (canalId: string) =>
    chamar<{ porCategoria: { categoria: string; total: number; procedentes: number; improcedentes: number; em_aberto: number }[]; diasMediosParaConcluir: number | null; aviso: string }>(
      'GET', `/denuncias/relatorio/${canalId}`),
};
