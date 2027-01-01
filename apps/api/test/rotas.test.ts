// Varredura das rotas (backlog 275): toda rota sem guarda precisa estar nesta lista revisada, com o
// motivo. Rota nova sem guarda (esqueceram o @UseGuards) quebra o teste.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { levantarRotas } from './rotas.js';

const raizSrc = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

const PUBLICAS: Record<string, string> = {
  'GET /saude': 'saúde do servidor para o app de desktop e o monitoramento',
  'POST /auth/entrar': 'login',
  'POST /auth/convite': 'primeiro acesso com o código do convite',
  'GET /auth/externo/provedores': 'login com Google/Microsoft: lista os provedores ligados',
  'POST /auth/externo/inicio': 'login com Google/Microsoft',
  'POST /auth/externo/retorno': 'login com Google/Microsoft',
  'POST /auth/externo/codigo': 'login com Google/Microsoft',
  'POST /auth/externo/chave': 'login com Google/Microsoft',
  'GET /onboarding/situacao': 'primeiro acesso da instalação',
  'POST /onboarding/escritorio': 'cria o escritório só quando a instalação está vazia',
  'POST /onboarding/pedido-acesso': 'criar conta: nasce desligada até o sócio aprovar (com limite por hora)',
  'POST /onboarding/copias': 'primeiro acesso: lista as cópias para restaurar (instalação vazia)',
  'POST /onboarding/trazer': 'primeiro acesso: restaura a cópia (instalação vazia)',
  'GET /onboarding/trazer': 'primeiro acesso: andamento da restauração',
  'GET /portal/:token': 'portal do cliente pelo link (token em hash)',
  'GET /portal/:token/logo': 'logo do escritório no portal do cliente (backlog 455, token em hash)',
  'GET /portal/:token/documentos/:id': 'portal do cliente pelo link',
  'GET /portal/:token/conversa': 'portal do cliente pelo link',
  'GET /portal/:token/pedidos': 'portal do cliente pelo link',
  'POST /portal/:token/mensagens': 'portal do cliente pelo link',
  'POST /portal/:token/documentos': 'portal do cliente pelo link',
  'GET /publico/pre-cadastro/:token': 'pré-cadastro pelo link',
  'POST /publico/pre-cadastro/:token': 'pré-cadastro pelo link',
  'GET /publico/avaliacao/:token': 'pesquisa de satisfação pelo link',
  'POST /publico/avaliacao/:token': 'pesquisa de satisfação pelo link',
  'GET /publico/escritorio/:slug': 'página pública do escritório',
  'GET /publico/escritorio/:slug/horarios': 'página pública do escritório',
  'POST /publico/escritorio/:slug/contato': 'página pública do escritório (com limite de tentativas)',
  'POST /publico/escritorio/:slug/agendar': 'página pública do escritório (com limite de tentativas)',
  'GET /publico/whatsapp/:escritorioId': 'verificação do webhook do WhatsApp (token do Meta)',
  'POST /publico/whatsapp/:escritorioId': 'webhook do WhatsApp (assinatura do Meta conferida)',
  'GET /ical/:token': 'agenda em iCal pelo link secreto',
  'GET /v1/openapi.json': 'documentação da API pública, para o Zapier, o Make e o Postman importarem',
  'POST /portal/:token/boletim': 'portal do cliente pelo link: liga ou desliga o boletim',
  'GET /publico/proposta/:token': 'proposta de honorários pelo link (backlog 313)',
  'POST /publico/proposta/:token': 'resposta à proposta pelo link (com limite de tentativas)',
  'GET /publico/avaliar/:token': 'avaliação do atendimento pelo link (backlog 315)',
  'POST /publico/avaliar/:token': 'avaliação do atendimento pelo link (com limite de tentativas)',
  'GET /publico/boletim/:token': 'saída do boletim pelo link do e-mail',
  'POST /publico/boletim/:token/sair': 'saída do boletim pelo link do e-mail',
  'GET /portal/:token/empresa': 'portal do cliente empresa pelo link (backlog 389)',
  'POST /portal/:token/aprovacoes/:id': 'o cliente empresa autoriza pelo link (backlog 394)',
  'GET /publico/denuncia/:token': 'canal de denúncia pelo link (backlog 398)',
  'POST /publico/denuncia/:token': 'relato no canal de denúncia (com limite de tentativas)',
  'POST /publico/denuncia/:token/acompanhar': 'acompanhamento do relato pelo protocolo (com limite)',
  'POST /diagnostico/erro': 'erros da tela (sem dados, com limite)',
  'GET /metricas': 'confere o token das métricas dentro da rota',
  'POST /servidor/manutencao/atualizacao': 'confere o segredo interno do app de desktop dentro da rota',
  'POST /interno/recuperar-acesso/socios': 'recuperação do acesso do sócio pelo app de desktop; confere o segredo interno dentro da rota',
  'POST /interno/recuperar-acesso/:id/senha': 'recuperação do acesso do sócio pelo app de desktop; confere o segredo interno dentro da rota',
  'POST /servidor/manutencao/atualizacao/janela': 'o app de desktop pergunta a janela de atualização; confere o segredo interno dentro da rota',
  'PUT /plataforma/escritorios/:id/limites': 'confere o segredo interno da plataforma dentro da rota',
  'GET /plataforma/operador': 'painel do operador da plataforma (backlog 492): confere SCIADV_SEGREDO_INTERNO dentro da rota',
  'GET /plataforma/comunidade/pendentes': 'curadoria do acervo (backlog 499): confere SCIADV_SEGREDO_INTERNO dentro da rota, porque quem revisa é a plataforma e não o escritório que publicou',
  'PUT /plataforma/comunidade/:id/curadoria': 'curadoria do acervo (backlog 499): confere SCIADV_SEGREDO_INTERNO dentro da rota',
  'GET /assinar/:token': 'assinatura própria do SciAdv pelo link único do signatário (token em hash, com limite)',
  'GET /assinar/:token/arquivo': 'PDF da assinatura própria do SciAdv para o portador do link (token em hash, com limite)',
  'POST /assinar/:token/aceitar': 'aceite da assinatura própria do SciAdv com IP, agente e sha-256 (com limite)',
  'POST /assinar/:token/recusar': 'recusa da assinatura própria do SciAdv com motivo (com limite)',
  'GET /validar/:codigo': 'validação pública pelo código XXXX-XXXX-XXXX, mostra o mínimo e nunca entrega o PDF (com limite)',
  'POST /validar/:codigo/conferir': 'conferência pública de integridade do PDF por sha-256 (com limite)',
  'GET /doc-link/:token': 'metadados públicos de link compartilhável de documento (token em hash, com limite)',
  'POST /doc-link/:token/abrir': 'abertura pública de documento por link com prazo e senha opcional (scrypt, com limite)',
};

describe('varredura das rotas (275)', () => {
  const rotas = levantarRotas();

  it('acha as rotas', () => {
    expect(rotas.length).toBeGreaterThan(400);
    expect(rotas).toContainEqual(expect.objectContaining({ metodo: 'GET', caminho: '/processos/:id', protegida: true }));
  });

  it('toda rota sem guarda é pública de propósito, e a lista não tem sobra', () => {
    const abertas = rotas.filter((r) => !r.protegida).map((r) => `${r.metodo} ${r.caminho}`).sort();
    expect(abertas.filter((r) => !PUBLICAS[r])).toEqual([]);
    expect(Object.keys(PUBLICAS).filter((r) => !abertas.includes(r))).toEqual([]);
  });

  // @ExigirRecurso sem a RecursoGuard no @UseGuards não faz nada, e não avisa: a rota segue
  // respondendo como se o recurso estivesse ligado. Foi o que aconteceu na primeira tentativa de
  // registrá-la como guarda global. Esta trava existe para esse engano não voltar calado.
  it('toda rota que exige recurso de plano está com a RecursoGuard no @UseGuards', () => {
    const semGuarda = rotas
      .filter((r) => r.recurso && !r.comRecursoGuard)
      .map((r) => `${r.metodo} ${r.caminho} (${r.arquivo})`);
    expect(semGuarda).toEqual([]);
  });

  // A ordem também importa: a RecursoGuard precisa saber de qual escritório é a requisição para
  // consultar a licença, e quem descobre isso é a guarda de sessão. Se ela vier depois, a
  // RecursoGuard não encontra contexto nenhum e libera tudo. Duas guardas descobrem o escritório:
  // a ContextoGuard (sessão do advogado) e a ChaveApiGuard (chave da API pública).
  it('a RecursoGuard vem depois da guarda que descobre o escritório', () => {
    const arquivos = [...new Set(rotas.filter((r) => r.recurso).map((r) => r.arquivo))];
    expect(arquivos.length).toBeGreaterThan(0);
    for (const arquivo of arquivos) {
      const codigo = readFileSync(join(raizSrc, arquivo), 'utf8');
      for (const uso of codigo.match(/@UseGuards\([^)]*RecursoGuard[^)]*\)/g) ?? []) {
        expect(uso, arquivo).toMatch(/(ContextoGuard|ChaveApiGuard)\s*,\s*RecursoGuard/);
      }
    }
  });
});
