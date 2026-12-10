// Cliente da API usado pelas telas e ações (só no servidor do Next). Dividido por área em
// lib/api/*.ts; importe sempre de "@/lib/api".
export * from './nucleo';
export * from './tipos';
export type { Alvara, ItemBiblioteca, PontoPeca, TipoPeca } from './producao';
export type { Contingencias } from './indicadores';
export type { ConversaResumo, MensagemConversa, OpcaoProposta, Triagem } from './atendimento';
export type { FonteCopiloto } from './ia2';
export type { EtiquetaPasta, LocalArquivo, PastaFisica } from './arquivo-fisico';
export type { Poder, Procuracao } from './procuracoes';
export type { AnotacaoLeitura, BlocoInicioId, ConfigBlocoInicio, FiltroSalvo, ItemDesfazerMassa, ItemHistoricoPessoal, PreviaEdicaoMassa } from './interface-uso';
export type { AcompanhamentoImplantacao } from './migracao';
import { apiAcesso } from './acesso';
import { apiProcessos } from './processos';
import { apiIntimacoes } from './intimacoes';
import { apiDocumentos } from './documentos';
import { apiFinanceiro } from './financeiro';
import { apiClientes } from './clientes';
import { apiAgenda } from './agenda';
import { apiEquipe } from './equipe';
import { apiServidor } from './servidor';
import { apiProducao } from './producao';
import { apiGestaoFinanceira } from './gestao-financeira';
import { apiIndicadores } from './indicadores';
import { apiSeguranca3 } from './seguranca3';
import { apiIntegracoes3 } from './integracoes3';
import { apiCelular } from './celular';
import { apiAtendimento } from './atendimento';
import { apiIa2 } from './ia2';
import { apiEquipe2 } from './equipe2';
import { apiAreas } from './areas';
import { apiEmpresa } from './empresa';
import { apiFinanceiro4 } from './financeiro4';
import { apiTimbre } from './timbre';
import { apiArquivoFisico } from './arquivo-fisico';
import { apiProcuracoes } from './procuracoes';
import { apiInterfaceUso } from './interface-uso';
import { apiMigracao } from './migracao';
import { apiServidorOperacao } from './servidor-operacao';
import { apiLicenca } from './licenca';

export const api = {
  ...apiAcesso,
  ...apiProcessos,
  ...apiIntimacoes,
  ...apiDocumentos,
  ...apiFinanceiro,
  ...apiClientes,
  ...apiAgenda,
  ...apiEquipe,
  ...apiServidor,
  ...apiProducao,
  ...apiGestaoFinanceira,
  ...apiIndicadores,
  ...apiSeguranca3,
  ...apiIntegracoes3,
  ...apiCelular,
  ...apiAtendimento,
  ...apiIa2,
  ...apiEquipe2,
  ...apiAreas,
  ...apiEmpresa,
  ...apiFinanceiro4,
  ...apiTimbre,
  ...apiArquivoFisico,
  ...apiProcuracoes,
  ...apiInterfaceUso,
  ...apiMigracao,
  ...apiServidorOperacao,
  ...apiLicenca,
};
