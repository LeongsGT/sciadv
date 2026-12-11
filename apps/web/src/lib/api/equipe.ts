// Chamadas da API: Equipe, Meu dia, alertas, notificações, relatórios e sugestões.
import { chamar, consulta } from './nucleo';
import type { Alerta, AparelhoPush, Apresentacao, Ausencia, Cockpit, ConfigEmail, ConversaEquipe, FioConversa, OnboardingPessoa, Exito, PaginaAuditoria, Painel, PessoaEquipe, PreferenciasNotificacao, Produtividade, RelatorioProcessos, SugestaoEnviada, SugestaoItem, Treinamento } from './tipos';

export const apiEquipe = {
  cockpit: () => chamar<Cockpit>('GET', '/cockpit'),
  notificacoesNovas: (desde?: string) => chamar<{ agora: string; som: boolean; alertas: { id: string; nivel: string; titulo: string; corpo: string; link: string }[] }>(
    'GET', `/notificacoes/novas${desde ? `?desde=${encodeURIComponent(desde)}` : ''}`),
  preferencias: () => chamar<PreferenciasNotificacao>('GET', '/notificacoes/preferencias'),
  salvarPreferencias: (corpo: object) => chamar<PreferenciasNotificacao>('PUT', '/notificacoes/preferencias', corpo),
  configEmail: () => chamar<ConfigEmail | null>('GET', '/notificacoes/email'),
  salvarConfigEmail: (corpo: object) => chamar<{ ok: true }>('PUT', '/notificacoes/email', corpo),
  testarEmail: (resumo: boolean) => chamar<{ mensagem: string }>('POST', '/notificacoes/email/teste', { resumo }),
  equipe: () => chamar<PessoaEquipe[]>('GET', '/equipe'),
  chavePush: () => chamar<{ chave: string }>('GET', '/push/chave'),
  aparelhosPush: () => chamar<AparelhoPush[]>('GET', '/push/aparelhos'),
  inscreverPush: (corpo: object) => chamar<{ id: string }>('POST', '/push/inscrever', corpo),
  desinscreverPush: (corpo: object) => chamar<{ ok: true }>('DELETE', '/push/inscrever', corpo),
  testarPush: () => chamar<{ enviados: number; removidos: number }>('POST', '/push/testar', {}),
  painel: (de?: string, ate?: string) => chamar<Painel>('GET', `/relatorios/painel?${consulta({ de, ate })}`),
  exito: (de?: string, ate?: string) => chamar<Exito>('GET', `/relatorios/exito?${consulta({ de, ate })}`),
  relatorioProcessos: (f: { clienteId?: string; status?: string; responsavelId?: string; de?: string; ate?: string }) =>
    chamar<RelatorioProcessos>('GET', `/relatorios/processos?${consulta(f)}`),
  sugestoes: () => chamar<SugestaoItem[]>('GET', '/sugestoes'),
  enviarSugestao: (corpo: object) => chamar<SugestaoEnviada>('POST', '/sugestoes', corpo),
  sugestaoResolvida: (id: string) => chamar<{ id: string }>('POST', `/sugestoes/${id}/resolvida`, {}),
  ausencias: () => chamar<{ hoje: string; itens: Ausencia[] }>('GET', '/ausencias'),
  novaAusencia: (corpo: object) => chamar<{ id: string }>('POST', '/ausencias', corpo),
  cancelarAusencia: (id: string) => chamar<{ id: string }>('POST', `/ausencias/${id}/cancelar`, {}),
  pendenciasAusencia: (id: string) => chamar<{ usuario_id: string; inicio: string; fim: string; substituto_id: string | null;
    prazos: { id: string; descricao: string; vencimento: string; numero_cnj: string }[]; tarefas: { id: string; titulo: string; data: string | null; status: string; numero_cnj: string | null }[] }>('GET', `/ausencias/${id}/pendencias`),
  redistribuir: (id: string, corpo: { paraId?: string; prazos: string[]; tarefas: string[] }) => chamar<{ prazos: number; tarefas: number }>('POST', `/ausencias/${id}/redistribuir`, corpo),
  produtividade: (de?: string, ate?: string) => chamar<{ de: string; ate: string; todos: boolean; pessoas: Produtividade[] }>('GET', `/equipe/produtividade?${new URLSearchParams(Object.entries({ de, ate }).filter((e): e is [string, string] => !!e[1]))}`),
  treinamento: () => chamar<Treinamento>('GET', '/treinamento'),
  marcarPasso: (passo: string, desfazer = false) => chamar<{ passo: string }>('POST', `/treinamento/${encodeURIComponent(passo)}`, { desfazer }),
  treinamentoEquipe: () => chamar<{ id: string; nome: string; papel: string; total: number; concluidos: number }[]>('GET', '/treinamento/equipe'),
  canaisChat: () => chamar<{ id: string; tipo: string; nome: string; niveis: string[]; ativo: boolean; ultimo_envio: string | null; ultimo_erro: string | null; urlFinal: string }[]>('GET', '/integracoes/chat'),
  novoCanalChat: (corpo: object) => chamar<{ id: string }>('POST', '/integracoes/chat', corpo),
  apagarCanalChat: (id: string) => chamar<{ id: string }>('DELETE', `/integracoes/chat/${id}`),
  testarCanalChat: (id: string) => chamar<{ ok: true }>('POST', `/integracoes/chat/${id}/testar`, {}),
  chavesApi: () => chamar<{ id: string; nome: string; prefixo: string; escrita: boolean; criado_em: string; criado_por: string; ultimo_uso: string | null; usos: number; revogada_em: string | null }[]>('GET', '/integracoes/chaves'),
  novaChaveApi: (corpo: { nome: string; escrita: boolean }) => chamar<{ id: string; chave: string }>('POST', '/integracoes/chaves', corpo),
  revogarChaveApi: (id: string) => chamar<{ id: string }>('POST', `/integracoes/chaves/${id}/revogar`, {}),
  apresentacao: () => chamar<Apresentacao>('GET', '/apresentacao'),
  marcarTour: (refazer = false) => chamar<{ ok: true }>('POST', '/notificacoes/tour', { refazer }),
  auditoria: (filtro: Record<string, string | undefined>) => chamar<PaginaAuditoria>('GET', `/auditoria?${new URLSearchParams(Object.entries(filtro).filter((x): x is [string, string] => !!x[1]))}`),
  alertas: () => chamar<Alerta[]>('GET', '/alertas'),
  // Conversa interna da equipe (backlog 349).
  conversas: () => chamar<ConversaEquipe[]>('GET', '/conversas'),
  resumoConversas: () => chamar<{ naoLidas: number }>('GET', '/conversas/resumo'),
  fioConversa: (tipo: string, id: string) => chamar<FioConversa>('GET', `/conversas/${encodeURIComponent(tipo)}/${encodeURIComponent(id)}`),
  escreverConversa: (tipo: string, id: string, corpo: { corpo: string; respondendoA?: string }) =>
    chamar<{ id: string }>('POST', `/conversas/${encodeURIComponent(tipo)}/${encodeURIComponent(id)}`, corpo),
  // Onboarding do novo colaborador (backlog 356).
  onboardingEquipe: () => chamar<OnboardingPessoa[]>('GET', '/equipe/onboarding'),
  onboardingAcompanho: () => chamar<OnboardingPessoa[]>('GET', '/equipe/onboarding/acompanho'),
  onboardingDe: (usuarioId: string) => chamar<OnboardingPessoa>('GET', `/equipe/onboarding/${usuarioId}`),
  liberarAcesso: (usuarioId: string, item: string, liberado: boolean) => chamar<OnboardingPessoa>('PUT', `/equipe/onboarding/${usuarioId}/acessos/${item}`, { liberado }),
  definirPrimeiroCaso: (usuarioId: string, corpo: { processoId: string; mentorId: string }) => chamar<OnboardingPessoa>('PUT', `/equipe/onboarding/${usuarioId}/caso`, corpo),
  concluirPrimeiroCaso: (usuarioId: string, nota?: string) => chamar<OnboardingPessoa>('POST', `/equipe/onboarding/${usuarioId}/caso/concluir`, { nota }),
  resumoAlertas: () => chamar<{ naoLidos: number; criticos: number }>('GET', '/alertas/resumo'),
  cienteAlerta: (id: string) => chamar<{ id: string }>('POST', `/alertas/${id}/ciente`, {}),
  marcarLidos: () => chamar<{ marcados: number }>('POST', '/alertas/lidos', {}),
};
