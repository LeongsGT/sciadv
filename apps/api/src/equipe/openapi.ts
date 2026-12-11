import { Controller, Get } from '@nestjs/common';
import { EVENTOS } from '../integracoes/integracoes3.js';

// Documentação da API pública (backlog 284) em OpenAPI 3.1, aberta (sem chave) para ferramentas como
// Zapier, Make e Postman importarem. A tela Equipe › Integrações mostra o mesmo conteúdo, navegável.

const uuid = { type: 'string', format: 'uuid' };
const pagina = [
  { name: 'limite', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
  { name: 'pular', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
];
const erro = { description: 'Erro, com a explicação em português', content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' } } } };
const respostas = (exemplo: unknown, descricao = 'Certo', codigo = 200) => ({
  [codigo]: { description: descricao, content: { 'application/json': { example: exemplo } } }, 400: erro, 401: erro, 403: erro, 404: erro, 429: erro,
});

export const OPENAPI = {
  openapi: '3.1.0',
  info: {
    title: 'API do SciAdv',
    version: '1',
    description: [
      'Acesso aos dados do escritório para outros sistemas.',
      '',
      '**Chave**: crie em Equipe › Integrações e mande em `Authorization: Bearer sciadv_...`. A chave age com as permissões e a carteira de quem a criou; chave só de leitura não grava. Até 120 pedidos por minuto.',
      '',
      '**Webhooks**: o SciAdv avisa outro sistema por POST quando algo acontece. O corpo é `{ evento, id, criado_em, dados }`; o cabeçalho `X-SciAdv-Assinatura` traz `sha256=` + HMAC-SHA256 do corpo com o segredo do webhook. Responda 2xx; sem isso, há novas tentativas em 1 min, 5 min, 30 min, 2 h e 6 h. O `id` se repete em reenvios: use para não processar duas vezes.',
      '',
      `Eventos: ${Object.entries(EVENTOS).filter(([k]) => k !== 'ping').map(([k, v]) => `\`${k}\` (${v})`).join('; ')}.`,
    ].join('\n'),
  },
  servers: [{ url: '/api', description: 'O endereço do SciAdv do escritório, seguido de /api' }],
  security: [{ chave: [] }],
  components: {
    securitySchemes: { chave: { type: 'http', scheme: 'bearer', description: 'sciadv_<prefixo>_<segredo>' } },
    schemas: { Erro: { type: 'object', properties: { statusCode: { type: 'integer' }, message: { type: 'string' } } } },
  },
  paths: {
    '/v1/processos': { get: { summary: 'Processos da carteira', parameters: [...pagina, { name: 'alteradosDesde', in: 'query', schema: { type: 'string', format: 'date' } }],
      responses: respostas({ itens: [{ id: '…', numero: '0001234-56.2026.8.13.0024', classe: 'Procedimento Comum Cível', area: 'civel', situacao: 'ativo', vara: '3ª Vara Cível', valor_causa: '15000.00', responsavel: 'helena@escritorio.com.br', partes: [{ nome: 'Marcos Pereira', polo: 'ativo', cliente: true }] }], limite: 50, pular: 0 }) } },
    '/v1/processos/{id}': { get: { summary: 'Um processo, com andamentos e prazos', parameters: [{ name: 'id', in: 'path', required: true, schema: uuid }],
      responses: respostas({ id: '…', numero: '…', andamentos: [{ data: '2026-12-01T10:00:00Z', descricao: 'Juntada de petição' }], prazos: [{ id: '…', descricao: 'Contestação', vencimento: '2026-12-15', situacao: 'aberto' }] }) } },
    '/v1/prazos': { get: { summary: 'Prazos', parameters: [...pagina, { name: 'de', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'ate', in: 'query', schema: { type: 'string', format: 'date' } }],
      responses: respostas({ itens: [{ id: '…', descricao: 'Contestação', vencimento: '2026-12-15', situacao: 'aberto', processo: '…', responsavel: 'luisa@escritorio.com.br' }], limite: 50, pular: 0 }) } },
    '/v1/clientes': {
      get: { summary: 'Clientes', parameters: pagina, responses: respostas({ itens: [{ id: '…', nome: 'Marcos Pereira', email: 'marcos@exemplo.com' }] }) },
      post: { summary: 'Cadastrar cliente (chave com escrita)', requestBody: { content: { 'application/json': { example: { nome: 'Fulana de Tal', tipo: 'fisica', documento: '12345678909', email: 'fulana@exemplo.com', whatsapp: '31999998888' } } } }, responses: respostas({ id: '…' }, 'Criado', 201) },
    },
    '/v1/clientes/{id}/atendimentos': { post: { summary: 'Registrar atendimento (chave com escrita)', parameters: [{ name: 'id', in: 'path', required: true, schema: uuid }],
      requestBody: { content: { 'application/json': { example: { resumo: 'Cliente pediu a cópia do contrato.', processoId: null } } } }, responses: respostas({ id: '…' }, 'Criado', 201) } },
    '/v1/bi/{conjunto}.csv': { get: { summary: 'Tabela inteira em CSV, para BI', parameters: [{ name: 'conjunto', in: 'path', required: true, schema: { type: 'string', enum: ['processos', 'prazos', 'tarefas', 'intimacoes', 'lancamentos'] } }],
      responses: { 200: { description: 'CSV com cabeçalho (UTF-8 com BOM)', content: { 'text/csv': {} } }, 401: erro, 404: erro } } },
    '/v1/bi/dicionario': { get: { summary: 'O que cada coluna de cada CSV significa (JSON, ou ?formato=csv)',
      parameters: [{ name: 'formato', in: 'query', required: false, schema: { type: 'string', enum: ['csv'] } }],
      responses: { 200: { description: 'Dicionário dos campos e os avisos que mudam a conta de quem analisa', content: { 'application/json': {}, 'text/csv': {} } }, 401: erro } } },
    '/v1/eventos': { get: { summary: 'Eventos que podem ser assinados', responses: respostas([{ evento: 'intimacao.nova', descricao: 'Intimação nova na caixa' }]) } },
    '/v1/webhooks': { post: { summary: 'Assinar eventos (Zapier, Make): devolve o segredo da assinatura uma vez (chave com escrita)',
      requestBody: { content: { 'application/json': { example: { url: 'https://hooks.zapier.com/hooks/catch/123/abc', eventos: ['intimacao.nova'], nome: 'Zapier' } } } },
      responses: respostas({ id: '…', segredo: 'whsec_…', eventos: ['intimacao.nova'] }, 'Criado', 201) } },
    '/v1/webhooks/{id}': { delete: { summary: 'Cancelar a assinatura feita pela API', parameters: [{ name: 'id', in: 'path', required: true, schema: uuid }], responses: respostas({ id: '…' }) } },
    '/v1/ligacoes': { post: { summary: 'Ligação da central telefônica: vira atendimento do cliente pelo telefone (chave com escrita)',
      requestBody: { content: { 'application/json': { example: { telefone: '+55 31 99999-8888', direcao: 'entrada', inicio: '2026-12-05T14:03:00-03:00', duracaoSegundos: 312, atendenteEmail: 'luisa@escritorio.com.br', id: 'chamada-8841', resumo: 'Pediu notícias da audiência.' } } } },
      responses: respostas({ atendimentoId: '…', cliente: 'Marcos Pereira', repetida: false, ambiguo: false }, 'Registrada', 201) } },
  },
};

@Controller('v1')
export class OpenApiController {
  @Get('openapi.json')
  especificacao() {
    return OPENAPI;
  }
}
