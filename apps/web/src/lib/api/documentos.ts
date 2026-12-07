// Chamadas da API: Documentos, modelos, acervo, assinaturas e IA.
import { chamar, consulta } from './nucleo';
import type { Assinatura, BlocoModelo, CertificadoIcp, Comparacao, ConfigAssinatura, ConfigIa, DocumentoOrganizado, FichaDocumento, GrupoCampos, Modelo, ModeloGerado, ModeloResumo, PontoRevisado, RespostaAcervo, ResultadoBusca } from './tipos';

export const apiDocumentos = {
  compartilharDocumento: (id: string, compartilhar: boolean) => chamar<{ id: string }>('PATCH', `/documentos/${id}/compartilhar`, { compartilhar }),
  configAssinatura: () => chamar<ConfigAssinatura>('GET', '/assinaturas/config'),
  salvarConfigAssinatura: (corpo: object) => chamar<{ ok: true }>('PUT', '/assinaturas/config', corpo),
  testarAssinatura: () => chamar<{ mensagem: string }>('POST', '/assinaturas/testar', {}),
  assinaturas: (status?: string) => chamar<Assinatura[]>('GET', `/assinaturas${status ? `?status=${status}` : ''}`),
  enviarAssinatura: (documentoId: string, signatarios: object[]) => chamar<Assinatura>('POST', `/documentos/${documentoId}/assinatura`, { signatarios }),
  assinaturaManual: (documentoId: string, corpo: object) => chamar<Assinatura>('POST', `/documentos/${documentoId}/assinatura/manual`, corpo),
  atualizarAssinatura: (id: string) => chamar<Assinatura>('POST', `/assinaturas/${id}/atualizar`, {}),
  cancelarAssinatura: (id: string) => chamar<{ id: string }>('POST', `/assinaturas/${id}/cancelar`, {}),
  enviarDocumento: (corpo: object) => chamar<{ id: string }>('POST', '/documentos', corpo),
  excluirDocumento: (id: string) => chamar<{ id: string }>('DELETE', `/documentos/${id}`),
  fichaDocumento: (id: string) => chamar<FichaDocumento>('GET', `/documento/${id}`),
  organizarDocumento: (id: string, corpo: { pasta?: string; etiquetas?: string; descricao?: string }) => chamar<{ id: string }>('PATCH', `/documento/${id}`, corpo),
  novaVersao: (id: string, corpo: object) => chamar<{ id: string; versao: number }>('POST', `/documento/${id}/versoes`, corpo),
  compararVersoes: (id: string, de?: string, para?: string) =>
    chamar<Comparacao>('GET', `/documento/${id}/comparar?${new URLSearchParams(Object.entries({ de, para }).filter((e): e is [string, string] => !!e[1]))}`),
  documentoParaPdf: (id: string) => chamar<{ id: string; fiel: boolean }>('POST', `/documento/${id}/pdf`, {}),
  assinarIcp: (id: string, corpo: { certificadoBase64: string; senha: string; motivo?: string }) =>
    chamar<{ id: string; certificado: CertificadoIcp }>('POST', `/documento/${id}/assinar-icp`, corpo),
  verificarIcp: (id: string) => chamar<{
    assinado: boolean; integra: boolean; observacao: string;
    assinaturas: {
      titular: string; documento: string | null; emissor: string; validoDe: string; validoAte: string;
      icpBrasil: boolean; assinadoEm: string | null; integridadeOk: boolean; assinaturaOk: boolean;
      cobreTodoArquivo: boolean; possuiCarimboTempo: boolean; problemas: string[];
    }[];
  }>('GET', `/documento/${id}/verificar-icp`),
  criarAssinaturaSciadv: (documentoId: string, corpo: object) => chamar<{
    id: string; mostrarSignatarios: boolean;
    signatarios: { id: string; nome: string; ordem: number; token: string; expiraEm: string }[];
  }>('POST', `/documentos/${documentoId}/assinatura/sciadv`, corpo),
  resumirDocumento: (id: string) => chamar<{ resumo: string; em: string }>('POST', `/documento/${id}/resumo-ia`, {}),
  revisarContrato: (id: string) => chamar<{ pontos: PontoRevisado[]; resumo: string | null; em: string }>('POST', `/documento/${id}/revisao-ia`, {}),
  marcarRevisado: (id: string) => chamar<{ id: string }>('POST', `/documento/${id}/revisado`, {}),
  organizacaoAcervo: () => chamar<{ pastas: { pasta: string; documentos: number }[]; etiquetas: { etiqueta: string; documentos: number }[] }>('GET', '/acervo/organizacao'),
  listaAcervo: (f: { pasta?: string; etiqueta?: string }) =>
    chamar<DocumentoOrganizado[]>('GET', `/acervo/lista?${new URLSearchParams(Object.entries(f).filter((e): e is [string, string] => !!e[1]))}`),
  perguntarAcervo: (corpo: { pergunta: string; processoId?: string }) => chamar<RespostaAcervo>('POST', '/acervo/perguntar', corpo),
  digitalizar: (corpo: { processoId?: string; pessoaId?: string; nome?: string; descricao?: string; imagens: string[] }) =>
    chamar<{ id: string; paginas: number }>('POST', '/acervo/digitalizar', corpo),
  pontosRevisao: () => chamar<string[]>('GET', '/acervo/pontos-revisao'),
  definirPontosRevisao: (pontos: string) => chamar<{ pontos: string[] }>('PUT', '/acervo/pontos-revisao', { pontos }),
  previaModeloTexto: (corpo: { conteudo: string; processoId?: string; pessoaId?: string }) =>
    chamar<{ texto: string; faltando: string[]; desconhecidos: string[]; erros: string[] }>('POST', '/modelos/previa', corpo),
  condicoesModelo: () => chamar<[string, string][]>('GET', '/modelos/condicoes'),
  configIa: () => chamar<ConfigIa>('GET', '/ia/config'),
  salvarIa: (corpo: object) => chamar<{ ok: true }>('PUT', '/ia/config', corpo),
  removerIa: () => chamar<{ ok: true }>('DELETE', '/ia/config'),
  testarIa: () => chamar<{ mensagem: string }>('POST', '/ia/testar', {}),
  modelos: () => chamar<ModeloResumo[]>('GET', '/modelos'),
  modelo: (id: string) => chamar<Modelo>('GET', `/modelos/${id}`),
  camposModelo: () => chamar<GrupoCampos[]>('GET', '/modelos/campos'),
  blocosModelo: () => chamar<BlocoModelo[]>('GET', '/modelos/blocos'),
  criarBlocoModelo: (corpo: object) => chamar<{ id: string }>('POST', '/modelos/blocos', corpo),
  editarBlocoModelo: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/modelos/blocos/${id}`, corpo),
  excluirBlocoModelo: (id: string, forcar?: boolean) => chamar<{ id: string }>('DELETE', `/modelos/blocos/${id}${forcar ? '?forcar=sim' : ''}`),
  criarModelo: (corpo: object) => chamar<{ id: string }>('POST', '/modelos', corpo),
  editarModelo: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/modelos/${id}`, corpo),
  duplicarModelo: (id: string) => chamar<{ id: string }>('POST', `/modelos/${id}/duplicar`, {}),
  excluirModelo: (id: string) => chamar<{ id: string }>('DELETE', `/modelos/${id}`),
  gerarModelo: (id: string, corpo: object) => chamar<ModeloGerado>('POST', `/modelos/${id}/gerar`, corpo),
  salvarModelo: (id: string, corpo: object) => chamar<{ id: string; faltando: string[] }>('POST', `/modelos/${id}/salvar`, corpo),
  buscarDocumentos: (f: { q: string; processoId?: string; pessoaId?: string }) =>
    chamar<{ resultados: ResultadoBusca[]; pendentes: number }>('GET', `/documentos/busca?${consulta(f)}`),
};
