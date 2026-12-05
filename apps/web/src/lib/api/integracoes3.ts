// Chamadas da API: integrações, terceira rodada (backlog 281 a 290).
import { chamar } from './nucleo';

export type Webhook = { id: string; nome: string; url: string; eventos: string[]; origem: 'tela' | 'api'; ativo: boolean; falhas_seguidas: number; criado_em: string; criado_por: string; entregues: number; falhas: number };
export type ObjetoPostal = { id: string; codigo: string; descricao: string; situacao: string | null; entregue_em: string | null; eventos: { descricao: string; em: string; local: string | null }[]; consultado_em: string | null; erro: string | null; criado_por: string };
export type EspecificacaoApi = {
  info: { title: string; description: string };
  paths: Record<string, Record<string, { summary: string; parameters?: { name: string; in: string; required?: boolean; schema?: Record<string, unknown> }[]; requestBody?: { content: Record<string, { example?: unknown }> }; responses: Record<string, { description: string; content?: Record<string, { example?: unknown }> }> }>>;
};

export const apiIntegracoes3 = {
  webhooks: () => chamar<{ eventos: Record<string, string>; webhooks: Webhook[] }>('GET', '/integracoes/webhooks'),
  novoWebhook: (dados: object) => chamar<{ id: string; segredo: string }>('POST', '/integracoes/webhooks', dados),
  apagarWebhook: (id: string) => chamar<object>('DELETE', `/integracoes/webhooks/${id}`),
  ativarWebhook: (id: string, ativo: boolean) => chamar<object>('POST', `/integracoes/webhooks/${id}/ativo`, { ativo }),
  testarWebhook: (id: string) => chamar<{ situacao: string; resposta_status: number | null; erro: string | null }>('POST', `/integracoes/webhooks/${id}/testar`, {}),
  emailDoProcesso: (id: string) => chamar<{ codigo: string; endereco: string | null; assunto: string }>('GET', `/processos/${id}/email`),
  correios: () => chamar<{ configurado: boolean; usuario?: string; cartao?: string }>('GET', '/integracoes/correios'),
  configurarCorreios: (dados: object) => chamar<object>('PUT', '/integracoes/correios', dados),
  objetosPostais: (processoId: string) => chamar<ObjetoPostal[]>('GET', `/processos/${processoId}/objetos`),
  novoObjetoPostal: (processoId: string, dados: object) => chamar<{ id: string; configurado: boolean }>('POST', `/processos/${processoId}/objetos`, dados),
  atualizarObjetoPostal: (id: string) => chamar<object>('POST', `/objetos/${id}/atualizar`, {}),
  apagarObjetoPostal: (id: string) => chamar<object>('DELETE', `/objetos/${id}`),
  consentimentoBoletim: (pessoaId: string, consentido: boolean) => chamar<object>('PUT', `/clientes/${pessoaId}/boletim`, { consentido }),
  boletins: () => chamar<{ inscritos: number; boletins: { id: string; assunto: string; enviado_em: string | null; destinatarios: number | null; falhas: number | null; criado_por: string }[] }>('GET', '/boletins'),
  enviarBoletim: (dados: object) => chamar<{ enviados: number; falhas: number }>('POST', '/boletins', dados),
};
