// Chamadas da API: Sessão, usuários, segurança e escritório.
import { chamar } from './nucleo';
import type { ChaveSeguranca, ConfigLoginExterno, Escritorio, Eu, PermissaoPapel, PoliticaSeguranca, SegurancaPessoa, SessaoAparelho, Usuario } from './tipos';

export const apiAcesso = {
  eu: () => chamar<Eu>('GET', '/auth/eu'),
  minhasSessoes: () => chamar<{ atual: string | null; sessoes: SessaoAparelho[] }>('GET', '/auth/sessoes'),
  sessoesDe: (id: string) => chamar<{ atual: string | null; sessoes: SessaoAparelho[] }>('GET', `/usuarios/${id}/sessoes`),
  encerrarSessao: (id: string) => chamar<{ ok: true }>('POST', `/auth/sessoes/${id}/encerrar`, {}),
  minhasChaves: () => chamar<ChaveSeguranca[]>('GET', '/auth/passkeys'),
  chavesDe: (id: string) => chamar<ChaveSeguranca[]>('GET', `/usuarios/${id}/passkeys`),
  opcoesChave: (origem: string) => chamar<object>('POST', '/auth/passkeys/opcoes', { origem }),
  cadastrarChave: (resposta: unknown, nome: string) => chamar<{ id: string; nome: string }>('POST', '/auth/passkeys', { resposta, nome }),
  removerChave: (id: string) => chamar<{ ok: true }>('DELETE', `/auth/passkeys/${id}`),
  meuWhatsapp: (whatsapp: string) => chamar<{ whatsapp: string | null }>('PUT', '/auth/whatsapp', { whatsapp }),
  usuarios: () => chamar<Usuario[]>('GET', '/usuarios'),
  escritorio: () => chamar<Escritorio>('GET', '/escritorio'),
  configLoginExterno: () => chamar<ConfigLoginExterno>('GET', '/seguranca/login-externo'),
  salvarConfigLoginExterno: (corpo: object) => chamar<{ ok: true }>('PUT', '/seguranca/login-externo', corpo),
  novaFilial: (corpo: object) => chamar<{ id: string; grupo: string }>('POST', '/filiais', corpo),
  consolidado: () => chamar<{ grupo: string | null; escritorios: { id: string; nome: string; atual: boolean; processos_ativos: number; processos_novos_mes: number; prazos_abertos: number; prazos_vencidos: number; recebido_mes: string; a_receber: string; pessoas: number }[];
    total?: Record<string, number> }>('GET', '/grupo/consolidado'),
  criarUsuario: (corpo: object) => chamar<{ id: string; convite?: { codigo: string; expiraEm: string } }>('POST', '/usuarios', corpo),
  convidar: (id: string) => chamar<{ id: string; convite: { codigo: string; expiraEm: string } }>('POST', `/usuarios/${id}/convite`, {}),
  aprovarPedidoAcesso: (id: string, papel: string) => chamar<{ id: string; nome: string; papel: string }>('POST', `/usuarios/${id}/aprovar`, { papel }),
  recusarPedidoAcesso: (id: string) => chamar<{ id: string }>('POST', `/usuarios/${id}/recusar`, {}),
  editarUsuario: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/usuarios/${id}`, corpo),
  redefinirSenha: (id: string, senha: string) => chamar<{ id: string }>('POST', `/usuarios/${id}/senha`, { senha }),
  trocarMinhaSenha: (atual: string, nova: string) => chamar<{ ok: true; token: string }>('POST', '/auth/senha', { atual, nova }),
  preparar2fa: () => chamar<{ segredo: string; url: string }>('POST', '/seguranca/2fa/preparar', {}),
  confirmar2fa: (codigo: string) => chamar<{ ok: true }>('POST', '/seguranca/2fa/confirmar', { codigo }),
  desligar2fa: (codigo: string) => chamar<{ ok: true }>('POST', '/seguranca/2fa/desligar', { codigo }),
  desligar2faDe: (id: string) => chamar<{ id: string }>('POST', `/usuarios/${id}/2fa/desligar`, {}),
  encerrarSessoes: () => chamar<{ ok: true; token: string }>('POST', '/seguranca/sessoes/encerrar', {}),
  encerrarSessoesDe: (id: string) => chamar<{ id: string }>('POST', `/usuarios/${id}/sessoes/encerrar`, {}),
  segurancaEquipe: () => chamar<SegurancaPessoa[]>('GET', '/seguranca/equipe'),
  politica: () => chamar<PoliticaSeguranca>('GET', '/seguranca/politica'),
  salvarPolitica: (corpo: Record<string, unknown>) => chamar<{ ok: true }>('PUT', '/seguranca/politica', corpo),
  permissoes: () => chamar<PermissaoPapel[]>('GET', '/seguranca/permissoes'),
  salvarPermissoes: (permitidas: string[]) => chamar<{ ok: true }>('PUT', '/seguranca/permissoes', { permitidas }),
  editarEscritorio: (corpo: object) => chamar<{ ok: true }>('PATCH', '/escritorio', corpo),
  buscaGlobal: (q: string) => chamar<{
    itens: { tipo: 'processo' | 'cliente' | 'pessoa' | 'prazo' | 'documento' | 'tarefa'; id: string; titulo: string; detalhe: string; href: string }[];
  }>('GET', `/busca?q=${encodeURIComponent(q)}`),
};
