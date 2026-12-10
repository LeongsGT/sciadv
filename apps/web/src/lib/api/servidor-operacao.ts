// Cliente da API para servidor, TI e operação corporativa (backlog 480 a 488).
import { chamar } from './nucleo';

export interface CopiaSecundaria {
  ativa: boolean;
  provedor: string;
  destino: string;
  retencaoDias: number;
  rodizioComPrimaria: boolean;
  temCredencial?: boolean;
  ultimaExecucaoEm?: string | null;
  ultimoOk?: boolean | null;
  ultimoErro?: string | null;
}

export interface TrocaServidor {
  concluidos: number;
  total: number;
  contagens: { processos: number; documentos: number; clientes: number };
  passos: {
    passo: number;
    titulo: string;
    descricao: string;
    concluido: boolean;
    observacao: string | null;
    atualizado_por: string | null;
    atualizado_em: string | null;
  }[];
}

export interface AutorizacaoSuporte {
  id: string;
  motivo: string;
  duracao_min: number;
  expira_em: string;
  revogado_em: string | null;
  criado_em: string;
  autorizado_por: string;
  revogado_por: string | null;
  ativa: boolean;
}

export interface JanelaAtualizacaoResp {
  ativa: boolean;
  diasSemana: number[];
  horaInicio: string;
  horaFim: string;
  avisarEquipeAntesMin: number;
  agoraDentroDaJanela: boolean;
}

export interface Situacao24h {
  geradoEm: string;
  resumo: { funcionando: number; lento: number; falhou: number };
  itens: {
    nome: string;
    rotulo: string;
    estado: 'funcionando' | 'lento' | 'falhou';
    ultimaDuracaoMs: number;
    falhas24h: number;
    ultimoErro: string | null;
  }[];
}

export interface GuiaTi {
  portas: { porta: number; protocolo: string; uso: string }[];
  exclusoesAntivirus: string[];
  comandoFirewallWindows: string;
  terminalRemoto: string;
  macLinux: string;
}

export const apiServidorOperacao = {
  copiaSecundaria: () => chamar<CopiaSecundaria>('GET', '/servidor/copia-secundaria'),
  salvarCopiaSecundaria: (corpo: object) => chamar<CopiaSecundaria>('PUT', '/servidor/copia-secundaria', corpo),

  trocaServidor: () => chamar<TrocaServidor>('GET', '/servidor/troca'),
  marcarPassoTroca: (passo: number, concluido: boolean, observacao?: string | null) =>
    chamar<{ passo: number; concluido: boolean }>('POST', `/servidor/troca/${passo}`, { concluido, observacao: observacao ?? null }),

  autorizacoesSuporte: () => chamar<AutorizacaoSuporte[]>('GET', '/servidor/suporte'),
  autorizarSuporte: (motivo: string, duracaoMin: number) =>
    chamar<{ id: string; codigo: string; expiraEm: string; duracaoMin: number }>('POST', '/servidor/suporte/autorizar', { motivo, duracaoMin }),
  revogarSuporte: (id: string) =>
    chamar<{ id: string; revogada: boolean }>('POST', `/servidor/suporte/${id}/revogar`, {}),

  janelaAtualizacao: () => chamar<JanelaAtualizacaoResp>('GET', '/servidor/janela-atualizacao'),
  salvarJanelaAtualizacao: (corpo: object) => chamar<JanelaAtualizacaoResp>('PUT', '/servidor/janela-atualizacao', corpo),

  guiaTi: () => chamar<GuiaTi>('GET', '/servidor/guia-ti'),
  situacao24h: () => chamar<Situacao24h>('GET', '/servidor/situacao-24h'),
  diagnosticoPacote: () => chamar<Record<string, unknown>>('GET', '/servidor/diagnostico-pacote'),
};
