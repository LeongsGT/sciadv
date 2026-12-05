// Chamadas da API: celular e acesso, terceira rodada (backlog 291 a 300).
import { chamar } from './nucleo';

export type Rota = { google: string; waze: string; apple: string };
export type ModoAudiencia = {
  evento: { id: string; tipo: string; titulo: string; inicio: string; fim: string; modalidade: string | null; endereco: string | null; link_sala: string | null; observacoes: string | null; processo_id: string | null; resultado: string | null; realizado_em: string | null; resultado_por: string | null };
  rota: Rota | null;
  processo: { id: string; numero: string; classe: string | null; assunto: string | null; vara: string | null; juiz: string | null; fase: string | null; valor_causa: string | null; risco: string | null; chance_exito: number | null; responsavel: string | null } | null;
  partes?: { nome: string; polo: string; eh_cliente: boolean; telefone: string | null; whatsapp: string | null }[];
  andamentos?: { data_hora: string; descricao: string }[];
  prazos?: { id: string; descricao: string; vencimento: string }[];
  notas?: { corpo: string; criado_em: string; autor: string }[];
  documentos?: { id: string; nome_arquivo: string; tipo: string; criado_em: string }[];
};

export const apiCelular = {
  acaoAlerta: (id: string, acao: string) => chamar<{ feito: boolean; mensagem?: string; abrir?: string }>('POST', `/alertas/${id}/acao`, { acao }),
  modoAudiencia: (eventoId: string) => chamar<ModoAudiencia>('GET', `/eventos/${eventoId}/audiencia`),
  resultadoAudiencia: (eventoId: string, resultado: string) => chamar<{ ok: true }>('POST', `/eventos/${eventoId}/resultado`, { resultado }),
  assinarNaTela: (documentoId: string, dados: object) => chamar<{ id: string }>('POST', `/documentos/${documentoId}/assinar-na-tela`, dados),
};
