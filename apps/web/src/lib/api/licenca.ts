// Cliente da API para licença, loja de integrações, telemetria, pedidos e comunidade (489-499).
import { chamar } from './nucleo';

export interface EstadoLicenca {
  plano: string;
  situacao: string;
  assentosContratados: number;
  assentosUsados: number;
  excedeuAssentos: boolean;
  podeConvidar: boolean;
  validaAte: string | null;
  diasRestantes: number | null;
  aviso: string | null;
  recursosAtivos: Record<string, boolean>;
  /** Id do escritório, que vai na chave de ativação offline. */
  escritorioId: string;
  telemetria: { ativa: boolean; enviado: string[]; nuncaEnviado: string[] };
  indicacao: { meuCodigo: string | null; indicadoPor: string | null };
}

export interface ItemIntegracaoLoja {
  id: string;
  nome: string;
  categoria: string;
  descricao: string;
  precisaContaTerceiro: boolean;
  ondeConfigurar: string;
  ligada: boolean;
}

export interface PedidoRecurso {
  id: string;
  titulo: string;
  descricao: string;
  estado: string;
  resposta: string | null;
  votos: number;
  criado_em: string;
  autor: string;
}

export interface ItemComunidade {
  id: string;
  tipo: 'modelo' | 'tese';
  area: string;
  titulo: string;
  conteudo: string;
  autor_exibicao: string;
  curado: boolean;
  criado_em: string;
}

export const apiLicenca = {
  licenca: () => chamar<EstadoLicenca>('GET', '/licenca'),
  ativarLicencaOffline: (chave: string) => chamar<EstadoLicenca>('POST', '/licenca/ativar-offline', { chave }),
  salvarRecursosLicenca: (recursos: Record<string, boolean>) => chamar<EstadoLicenca>('PUT', '/licenca/recursos', recursos),
  salvarTelemetria: (ativa: boolean) => chamar<{ ativa: boolean }>('PUT', '/licenca/telemetria', { ativa }),
  gerarCodigoIndicacao: () => chamar<{ codigo: string }>('POST', '/licenca/indicacao/gerar', {}),
  aplicarIndicacao: (codigo: string) => chamar<{ indicadoPor: string }>('POST', '/licenca/indicacao/aplicar', { codigo }),

  lojaIntegracoes: () => chamar<ItemIntegracaoLoja[]>('GET', '/integracoes/loja'),
  pedidosRecurso: () => chamar<PedidoRecurso[]>('GET', '/comunidade/pedidos'),
  criarPedidoRecurso: (titulo: string, descricao: string) =>
    chamar<{ id: string }>('POST', '/comunidade/pedidos', { titulo, descricao }),
  acervoComunidade: () => chamar<ItemComunidade[]>('GET', '/comunidade/acervo'),
  publicarAcervoComunidade: (corpo: { tipo: string; area: string; titulo: string; conteudo: string; autorExibicao?: string }) =>
    chamar<{ id: string }>('POST', '/comunidade/acervo', corpo),
};
