// Cliente da API para migração e implantação (backlog 467 a 476).
import { chamar } from './nucleo';

export interface LoteImportacao {
  id: string;
  tipo: string;
  sistema_origem: string;
  coexistencia: boolean;
  arquivo: string;
  resumo: { total?: number; importadas?: number; duplicadas?: number; rejeitadas?: number };
  criado_em: string;
  criado_por: string;
  assinada_em: string | null;
  assinada_por: string | null;
  assinatura_obs: string | null;
  desfeita_em: string | null;
  desfeita_por: string | null;
}

export interface AcompanhamentoImplantacao {
  concluidos: number;
  problemas: number;
  total: number;
  dias: {
    dia: number;
    titulo: string;
    descricao: string;
    situacao: 'pendente' | 'ok' | 'problema';
    observacao: string | null;
    atualizado_por: string | null;
    atualizado_em: string | null;
  }[];
}

export interface ProvaTreinamento {
  papel: string;
  perguntas: { indice: number; enunciado: string; opcoes: string[] }[];
  registros: {
    id: string;
    usuario_id: string;
    usuario_nome: string;
    papel: string;
    acertos: number;
    total: number;
    aprovado: boolean;
    concluido_em: string;
  }[];
}

export const apiMigracao = {
  lotesImportacao: () => chamar<LoteImportacao[]>('GET', '/importar/lotes'),
  assinarLoteImportacao: (id: string, observacao?: string | null) =>
    chamar<{ id: string; assinada_em: string }>('POST', `/importar/lotes/${id}/assinar`, { observacao: observacao ?? null }),
  desfazerLoteImportacao: (id: string) =>
    chamar<{ id: string; desfeita: boolean; removidos: Record<string, number> }>('POST', `/importar/lotes/${id}/desfazer`, {}),

  acompanhamentoImplantacao: () => chamar<AcompanhamentoImplantacao>('GET', '/implantacao/acompanhamento'),
  marcarDiaAcompanhamento: (dia: number, situacao: string, observacao?: string | null) =>
    chamar<{ dia: number; situacao: string }>('POST', `/implantacao/acompanhamento/${dia}`, { situacao, observacao: observacao ?? null }),

  provaTreinamento: (papel?: string) =>
    chamar<ProvaTreinamento>('GET', `/treinamento-prova${papel ? `?papel=${encodeURIComponent(papel)}` : ''}`),
  responderProvaTreinamento: (papel: string, respostas: number[]) =>
    chamar<{ id: string; acertos: number; total: number; aprovado: boolean; gabarito: { indice: number; acertou: boolean; correta: number; explicacao: string }[] }>(
      'POST',
      '/treinamento-prova',
      { papel, respostas },
    ),
};
