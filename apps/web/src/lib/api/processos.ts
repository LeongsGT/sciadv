// Chamadas da API: Processos, cálculos, filtros e importação.
import { chamar } from './nucleo';
import type { ConsultaNumero, ItemLinhaDoTempo, Julgado, NoArvore, ProcessoFicha, ProcessoResumo, ResultadoCalculo, ResultadoImportacao } from './tipos';

export const apiProcessos = {
  consultaNumero: (numero: string) => chamar<ConsultaNumero>('GET', `/processos/consulta-numero?numero=${encodeURIComponent(numero)}`),
  linhaDoTempo: (id: string, tipos?: string) => chamar<ItemLinhaDoTempo[]>('GET', `/processos/${id}/linha-do-tempo${tipos ? `?tipos=${tipos}` : ''}`),
  arvoreProcesso: (id: string) => chamar<NoArvore[]>('GET', `/processos/${id}/arvore`),
  provisoes: (id: string) => chamar<{ registrado_em: string; risco: string | null; valor: string | null; chance_exito: number | null; registrado_por: string | null }[]>('GET', `/processos/${id}/provisoes`),
  jurisprudencia: (id: string, termos?: string) => chamar<{ termos: string; pesquisar: { base: string; url: string }[]; julgados: Julgado[] }>('GET', `/processos/${id}/jurisprudencia${termos ? `?termos=${encodeURIComponent(termos)}` : ''}`),
  guardarJulgado: (id: string, dados: object) => chamar<{ id: string }>('POST', `/processos/${id}/jurisprudencia`, dados),
  apagarJulgado: (id: string, julgado: string) => chamar<{ ok: true }>('DELETE', `/processos/${id}/jurisprudencia/${julgado}`),
  perfisProtocolo: () => chamar<Record<string, { nome: string; limiteMb: number }>>('GET', '/processos/protocolo/perfis'),
  definirPerfisProtocolo: (dados: object) => chamar<Record<string, { nome: string; limiteMb: number }>>('PUT', '/processos/protocolo/perfis', dados),
  simularCalculo: (dados: object) => chamar<{ parametros: object; resultado: ResultadoCalculo }>('POST', '/calculos/simular', dados),
  guardarCalculo: (dados: object) => chamar<{ id: string }>('POST', '/calculos', dados),
  calculos: (processoId?: string) => chamar<{ id: string; titulo: string; processo_id: string | null; total: string; criado_em: string; criado_por: string }[]>('GET', `/calculos${processoId ? `?processoId=${processoId}` : ''}`),
  calculo: (id: string) => chamar<{ id: string; titulo: string; parametros: Record<string, unknown>; resultado: ResultadoCalculo; criado_em: string; criado_por_nome: string; numero_cnj: string | null; processo_id: string | null }>('GET', `/calculos/${id}`),
  apagarCalculo: (id: string) => chamar<{ ok: true }>('DELETE', `/calculos/${id}`),
  processos: (busca?: string) => chamar<ProcessoResumo[]>('GET', `/processos${busca ? `?busca=${encodeURIComponent(busca)}` : ''}`),
  /** Lista com filtros (busca, status, etiqueta, area, responsavelId, risco); status=todos traz encerrados. */
  processosFiltrados: (filtro: Record<string, string | undefined>) =>
    chamar<ProcessoResumo[]>('GET', `/processos?${new URLSearchParams(Object.entries(filtro).filter((e): e is [string, string] => !!e[1]))}`),
  processo: (id: string) => chamar<ProcessoFicha>('GET', `/processos/${id}`),
  criarProcesso: (corpo: object) => chamar<{ id: string }>('POST', '/processos', corpo),
  editarProcesso: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/processos/${id}`, corpo),
  atualizarAndamentos: (id: string) => chamar<{ novos: number; decisoes: number; mensagem: string }>('POST', `/processos/${id}/andamentos`, {}),
  importarProcessos: (linhas: object[], simular: boolean, origem: 'oab' | 'csv') =>
    chamar<ResultadoImportacao>('POST', '/processos/importar', { linhas, simular, origem }),
  notaProcesso: (id: string, corpo: string) => chamar<{ id: string; mencoes: number }>('POST', `/processos/${id}/notas`, { corpo }),
  novaParte: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${id}/partes`, corpo),
  editarParte: (id: string, parteId: string, corpo: object) => chamar<{ id: string }>('PATCH', `/processos/${id}/partes/${parteId}`, corpo),
  removerParte: (id: string, parteId: string) => chamar<{ id: string }>('DELETE', `/processos/${id}/partes/${parteId}`),
  relacionar: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${id}/relacionados`, corpo),
  desrelacionar: (id: string, outroId: string) => chamar<{ id: string }>('DELETE', `/processos/${id}/relacionados/${outroId}`),
  sigilo: (id: string, sigiloso: boolean, acessos: string[]) => chamar<{ id: string }>('POST', `/processos/${id}/sigilo`, { sigiloso, acessos }),
  encerrarProcesso: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${id}/encerrar`, corpo),
  reativarProcesso: (id: string) => chamar<{ id: string }>('POST', `/processos/${id}/reativar`, {}),
  filtrosSalvos: (tela = 'processos') =>
    chamar<{ id: string; tela: string; nome: string; consulta: string; favorito: boolean }[]>('GET', `/filtros?tela=${encodeURIComponent(tela)}`),
  salvarFiltro: (nome: string, consulta: string, tela = 'processos', favorito = false) =>
    chamar<{ id: string }>('POST', '/filtros', { nome, consulta, tela, favorito }),
  excluirFiltro: (id: string) => chamar<{ id: string }>('DELETE', `/filtros/${id}`),
  tribunais: () => chamar<{ id: number; sigla: string; nome: string }[]>('GET', '/tribunais'),
  cep: (cep: string) => chamar<{ encontrado: boolean; logradouro?: string; bairro?: string; cidade?: string; uf?: string }>('GET', `/cep/${cep}`),
  prever: (processoId: string, corpo: object) => chamar<{ id: string; valor: number }>('POST', `/processos/${processoId}/honorarios-previstos`, corpo),
  novoAvisoCliente: (processoId: string, texto: string) => chamar<{ id: string }>('POST', `/processos/${processoId}/avisos-cliente`, { texto }),
  importarOutros: (corpo: { tipo: string; sistemaOrigem?: string; coexistencia?: boolean; arquivoNome: string; arquivoBase64: string; confirmar: boolean }) => chamar<ResultadoImportacao>('POST', '/importar/outros', corpo),
  resumirProcesso: (id: string) => chamar<{ resumo: string; em: string }>('POST', `/processos/${id}/resumo-ia`, {}),
  ligarContato: (processoId: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${processoId}/contatos`, corpo),
  desligarContato: (processoId: string, pessoaId: string, papel: string) => chamar<{ id: string }>('DELETE', `/processos/${processoId}/contatos/${pessoaId}/${papel}`),
};
