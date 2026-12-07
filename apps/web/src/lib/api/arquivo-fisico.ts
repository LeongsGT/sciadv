// Chamadas da API: arquivo físico e malote (backlog 422 e 425).
import { chamar, consulta } from './nucleo';

export interface LocalArquivo {
  id: string; nome: string; caminho: string[]; endereco: string | null; guardiao: string | null;
  capacidade: number | null; observacao: string | null; ativo: boolean;
  /** Quantas pastas estão neste local (sem contar as descartadas) e quantas delas estão emprestadas. */
  pastas: number; emprestadas: number;
}

export interface PastaFisica {
  id: string; codigo: string; descricao: string | null; volumes: number; estado: string;
  local_id: string | null; local: string | null; local_caminho: string[] | null;
  processo_id: string | null; numero_cnj: string | null; pessoa_id: string | null; cliente: string | null;
  descartada_em: string | null; descarte_motivo: string | null;
  /** Do empréstimo em aberto: até quando devolver, e com quem a pasta está agora. */
  devolver_ate: string | null; com_quem: string | null;
}

export interface EmprestimoPasta {
  id: string; com_quem: string | null; usuario_id: string | null; quem_externo: string | null;
  retirada_em: string; devolver_ate: string | null; devolvida_em: string | null;
  recebida_por: string | null; motivo: string | null;
}

export interface PastaDetalhe extends PastaFisica {
  local_endereco: string | null; local_guardiao: string | null; criado_em: string;
  emprestimos: EmprestimoPasta[];
}

export interface EtiquetaPasta {
  codigo: string; titulo: string; detalhe: string | null; cliente: string | null;
  numeroCnj: string | null; volumes: number; local: string | null; localCaminho: string[];
  ondeFica: string | null; escritorio: string;
}

export interface ItemADevolver {
  id: string; pasta_id: string; codigo: string; descricao: string | null; numero_cnj: string | null;
  cliente: string | null; local: string | null; com_quem: string | null;
  retirada_em: string; devolver_ate: string; dias_de_atraso: number; situacao: 'atrasada' | 'a vencer';
}

export interface Malote {
  id: string; numero: number; destino: string; especie: string; estado: string;
  rastreio: string | null; saiu_em: string; previsto_para: string | null; voltou_em: string | null;
  observacao: string | null; portador: string | null; recebido_por: string | null;
  itens: number; pendentes: number; protocolados: number;
}

export interface ItemMalote {
  id: string; descricao: string; estado: string; processo_id: string | null; numero_cnj: string | null;
  pasta_id: string | null; pasta: string | null; documento_id: string | null;
  prazo_id: string | null; prazo: string | null; comprovante_id: string | null;
  protocolado_em: string | null; numero_protocolo: string | null; motivo_recusa: string | null;
  criado_em: string;
}

export interface MaloteDetalhe {
  id: string; numero: number; destino: string; especie: string; estado: string;
  rastreio: string | null; saiu_em: string; previsto_para: string | null; voltou_em: string | null;
  observacao: string | null; portador_id: string | null; portador_externo: string | null;
  portador: string | null; recebido_por: string | null; itens: ItemMalote[];
}

export const apiArquivoFisico = {
  locaisArquivo: (incluirInativos = false) =>
    chamar<LocalArquivo[]>('GET', `/arquivo-fisico/locais${incluirInativos ? '?incluirInativos=1' : ''}`),
  criarLocalArquivo: (corpo: object) =>
    chamar<{ id: string; nome: string; caminho: string[]; ativo: boolean }>('POST', '/arquivo-fisico/locais', corpo),
  alterarLocalArquivo: (id: string, corpo: object) =>
    chamar<{ id: string; nome: string; caminho: string[]; ativo: boolean }>('PATCH', `/arquivo-fisico/locais/${id}`, corpo),
  apagarLocalArquivo: (id: string) => chamar<{ ok: true }>('DELETE', `/arquivo-fisico/locais/${id}`),

  pastasFisicas: (filtros: { localId?: string; estado?: string; busca?: string } = {}) =>
    chamar<PastaFisica[]>('GET', `/arquivo-fisico/pastas?${consulta(filtros)}`),
  criarPastaFisica: (corpo: object) =>
    chamar<{ id: string; codigo: string; estado: string; volumes: number }>('POST', '/arquivo-fisico/pastas', corpo),
  pastaFisica: (id: string) => chamar<PastaDetalhe>('GET', `/arquivo-fisico/pastas/${id}`),
  alterarPastaFisica: (id: string, corpo: object) =>
    chamar<{ id: string; codigo: string; estado: string; volumes: number; local_id: string | null }>('PATCH', `/arquivo-fisico/pastas/${id}`, corpo),
  etiquetaPasta: (id: string) => chamar<EtiquetaPasta>('GET', `/arquivo-fisico/pastas/${id}/etiqueta`),
  descartarPastaFisica: (id: string, corpo: object) =>
    chamar<{ id: string; codigo: string; estado: string; descartada_em: string }>('POST', `/arquivo-fisico/pastas/${id}/descartar`, corpo),
  emprestarPastaFisica: (id: string, corpo: object) =>
    chamar<{ id: string; codigo: string; estado: string; devolverAte: string | null }>('POST', `/arquivo-fisico/pastas/${id}/emprestar`, corpo),
  devolverPastaFisica: (id: string, corpo: object) =>
    chamar<{ id: string; codigo: string; estado: string; devolvidaPor: string | null }>('POST', `/arquivo-fisico/pastas/${id}/devolver`, corpo),

  pastasADevolver: (dias = 7) =>
    chamar<{ dias: number; atrasadas: number; itens: ItemADevolver[] }>('GET', `/arquivo-fisico/a-devolver?dias=${dias}`),

  malotes: (filtros: { estado?: string; abertos?: string } = {}) =>
    chamar<Malote[]>('GET', `/arquivo-fisico/malotes?${consulta(filtros)}`),
  criarMalote: (corpo: object) =>
    chamar<{ id: string; numero: number; destino: string; especie: string; estado: string; saiu_em: string }>('POST', '/arquivo-fisico/malotes', corpo),
  malote: (id: string) => chamar<MaloteDetalhe>('GET', `/arquivo-fisico/malotes/${id}`),
  alterarMalote: (id: string, corpo: object) =>
    chamar<{ id: string; numero: number; estado: string; voltou_em: string | null; observacao: string | null }>('PATCH', `/arquivo-fisico/malotes/${id}`, corpo),
  criarItemMalote: (id: string, corpo: object) =>
    chamar<{ id: string; descricao: string; estado: string }>('POST', `/arquivo-fisico/malotes/${id}/itens`, corpo),
  alterarItemMalote: (id: string, itemId: string, corpo: object) =>
    chamar<{ id: string; descricao: string; estado: string; numero_protocolo: string | null; protocolado_em: string | null; motivo_recusa: string | null }>(
      'PATCH', `/arquivo-fisico/malotes/${id}/itens/${itemId}`, corpo),
};
