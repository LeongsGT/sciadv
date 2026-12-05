// Chamadas da API: segurança e privacidade, terceira rodada (backlog 271 a 280).
import { chamar } from './nucleo';

export type ItemCofre = {
  id: string; tipo: 'tribunal' | 'certificado' | 'outro'; nome: string; usuario_login: string | null; endereco: string | null; tem_senha: boolean;
  arquivo_nome: string | null; validade: string | null; vencendo: boolean; autorizados: string[]; observacao: string | null; criado_por: string; ultimo_uso: string | null;
};
export type Incidente = {
  id: string; titulo: string; descricao: string; ocorrido_em: string | null; conhecido_em: string; dados_afetados: string[]; titulares_estimados: number | null;
  risco: 'baixo' | 'relevante'; medidas: string | null; anpd_comunicada_em: string | null; titulares_comunicados_em: string | null; encerrado_em: string | null;
  criado_por_nome: string; prazo: string;
};

export const apiSeguranca3 = {
  painelSeguranca: () => chamar<{
    documentos: { total: number; cifrados: number }; alertas: { titulo: string; corpo: string; criado_em: string; tipo: string }[];
    emergencias: { numero: string; nome: string; justificativa: string; concedido_em: string; expira_em: string; ativa: boolean }[];
    limites: { documentos: number; processos: number; janelaMinutos: number; madrugadaInicio: number; madrugadaFim: number };
  }>('GET', '/seguranca/painel'),
  limitesComportamento: (dados: object) => chamar<object>('PUT', '/seguranca/comportamento', dados),
  cadeiaAuditoria: () => chamar<{ registros: string; integra: boolean; primeiro_erro: string | null; ultimo_hash: string | null }>('GET', '/auditoria/cadeia'),
  quebrarVidro: (numero: string, justificativa: string) => chamar<{ processoId: string; expiraEm: string }>('POST', '/processos/emergencia', { numero, justificativa }),
  cofre: () => chamar<ItemCofre[]>('GET', '/cofre'),
  guardarNoCofre: (dados: object) => chamar<{ id: string }>('POST', '/cofre', dados),
  apagarDoCofre: (id: string) => chamar<{ id: string }>('DELETE', `/cofre/${id}`),
  usarCofre: (id: string, acao: string, motivo: string) => chamar<{ senha?: string; arquivoNome?: string; arquivoBase64?: string }>('POST', `/cofre/${id}/usar`, { acao, motivo }),
  usosCofre: (id: string) => chamar<{ acao: string; motivo: string; em: string; nome: string }[]>('GET', `/cofre/${id}/usos`),
  retencao: () => chamar<{
    tipos: string[]; regras: { tipo: string; anos: number; contar_de: string }[];
    vencidos: { id: string; nome_arquivo: string; tipo: string; numero: string | null; vence_em: string }[];
    descartes: { nome_arquivo: string; tipo: string; regra: string; descartado_em: string; descartado_por: string }[];
  }>('GET', '/retencao'),
  definirRetencao: (tipo: string, dados: object) => chamar<object>('PUT', `/retencao/${tipo}`, dados),
  descartarDocumentos: (documentos: string[], confirmacao: string) => chamar<{ descartados: number; pendencias: string[] }>('POST', '/retencao/descartar', { documentos, confirmacao }),
  codigosRecuperacao: () => chamar<{ restantes: number }>('GET', '/seguranca/2fa/codigos'),
  gerarCodigosRecuperacao: () => chamar<{ codigos: string[] }>('POST', '/seguranca/2fa/codigos', {}),
  politicasPapel: () => chamar<{ papel: string; senha_minima: number | null; senha_validade_dias: number | null; exigir_2fa: boolean | null; inatividade_minutos: number | null }[]>('GET', '/seguranca/politica/papeis'),
  definirPoliticaPapel: (papel: string, dados: object) => chamar<object>('PUT', `/seguranca/politica/papeis/${papel}`, dados),
  incidentes: () => chamar<{ encarregado: { encarregado_nome: string | null; encarregado_email: string | null }; incidentes: Incidente[] }>('GET', '/incidentes'),
  definirEncarregado: (dados: object) => chamar<object>('PUT', '/incidentes/encarregado', dados),
  registrarIncidente: (dados: object) => chamar<{ id: string; prazo: string }>('POST', '/incidentes', dados),
  atualizarIncidente: (id: string, dados: object) => chamar<object>('PATCH', `/incidentes/${id}`, dados),
  comunicadosIncidente: (id: string) => chamar<{ prazo: string; anpd: string; titulares: string }>('GET', `/incidentes/${id}/comunicados`),
};
