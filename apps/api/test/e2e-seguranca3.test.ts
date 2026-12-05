// Testes de ponta a ponta da API (segurança e privacidade, terceira rodada): comportamento fora do
// padrão, auditoria encadeada, quebra do vidro, cofre, retenção, códigos de recuperação, política
// por papel, incidentes e a varredura das rotas sem login (backlog 271 a 280).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { codigoNoPasso, passoAtual } from '../src/seguranca/totp.js';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import { levantarRotas } from './rotas.js';

prepararAmbiente('seguranca3');

const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1').toString('base64');

describe('varredura das rotas sem login (275)', () => {
  it('toda rota GET protegida recusa quem não entrou', async () => {
    const rotas = levantarRotas().filter((r) => r.protegida && r.metodo === 'GET');
    const abertas: string[] = [];
    for (const r of rotas) {
      const caminho = r.caminho.replace(/:id\b|:\w*[Ii]d\b/g, '00000000-0000-4000-8000-000000000000').replace(/:\w+/g, 'x');
      const s = (await fetch(`${amb.api}${caminho}`)).status;
      if (s !== 401 && s !== 403) abertas.push(`${r.caminho} → ${s}`);
    }
    expect(abertas).toEqual([]);
    expect(rotas.length).toBeGreaterThan(200);
  }, 120_000);
});

describe('comportamento e auditoria (271 a 273)', () => {
  it('muitos processos abertos em pouco tempo avisam o sócio', async () => {
    expect((await amb.req('PUT', '/seguranca/comportamento', { documentos: 40, processos: 5, janelaMinutos: 10, madrugadaInicio: 0, madrugadaFim: 5 }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/comportamento', { documentos: 40, processos: 5, janelaMinutos: 10, madrugadaInicio: 0, madrugadaFim: 5 }, helena)).status).toBe(200);
    for (let i = 0; i < 5; i++) await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, luisa);
    const a = (await alertasDe(helena)).find((x) => x.tipo === 'comportamento');
    expect(a?.titulo).toBe('Atividade fora do padrão');
    const painel = (await amb.req('GET', '/seguranca/painel', undefined, helena)).corpo;
    expect(painel.alertas[0].corpo).toMatch(/Luísa Martins abriu 5 processos em 10 minutos/);
    expect(painel.documentos).toEqual(expect.objectContaining({ total: expect.any(Number), cifrados: expect.any(Number) }));
    expect(painel.documentos.cifrados).toBeLessThanOrEqual(painel.documentos.total);
    expect((await amb.req('GET', '/seguranca/painel', undefined, luisa)).status).toBe(403);
  });

  it('a cadeia da auditoria está íntegra e a exportação traz o hash do arquivo', async () => {
    const c = (await amb.req('GET', '/auditoria/cadeia', undefined, helena)).corpo;
    expect(c).toMatchObject({ integra: true, primeiro_erro: null });
    expect(Number(c.registros)).toBeGreaterThan(10);
    expect(c.ultimo_hash).toMatch(/^[0-9a-f]{64}$/);
    const r = await fetch(`${amb.api}/auditoria/exportar`, { headers: { authorization: `Bearer ${helena}` } });
    const corpo = await r.text();
    expect(r.headers.get('x-sciadv-sha256')).toBe(createHash('sha256').update(corpo).digest('hex'));
    const j = JSON.parse(corpo);
    expect(j.verificacao.integra).toBe(true);
    expect(j.registros.at(-1).hash_anterior).toBe(j.registros.at(-2).hash);
    expect((await fetch(`${amb.api}/auditoria/exportar`, { headers: { authorization: `Bearer ${rafael}` } })).status).toBe(403);
  });
});

describe('quebra do vidro (274)', () => {
  it('o sócio abre o processo restrito por 24 horas, com motivo e aviso', async () => {
    // Quem marca o sigilo mantém o acesso: a quebra do vidro é de outro sócio.
    await amb.req('POST', '/usuarios', { nome: 'Sócio Dois', email: 'socio2@e2e.test', papel: 'socio_admin', senha: 'senha-e2e-123' }, helena);
    const socio2 = await amb.entrar('socio2@e2e.test', 'senha-e2e-123');
    const numero = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo.numero_cnj as string;
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/sigilo`, { sigiloso: true, acessos: [DEMO.rafael] }, helena)).status).toBe(200);
    expect((await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, socio2)).status).toBe(404);
    expect((await amb.req('POST', '/processos/emergencia', { numero, justificativa: 'Urgente.' }, socio2)).status).toBe(400);
    expect((await amb.req('POST', '/processos/emergencia', { numero, justificativa: 'Rafael está de férias e o cliente precisa de uma posição hoje.' }, luisa)).status).toBe(403);
    const r = (await amb.req('POST', '/processos/emergencia', { numero, justificativa: 'Rafael está de férias e o cliente precisa de uma posição hoje.' }, socio2)).corpo;
    expect(r, JSON.stringify(r)).toMatchObject({ processoId: DEMO.procHorizonte });
    expect((await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, socio2)).status).toBe(200);
    expect((await alertasDe(rafael)).find((a) => a.tipo === 'quebra_do_vidro')).toMatchObject({ nivel: 'critico' });
    expect((await alertasDe(helena)).find((a) => a.tipo === 'quebra_do_vidro')?.titulo).toBe(`Acesso de emergência ao processo ${numero}`);
    expect((await amb.req('GET', '/seguranca/painel', undefined, helena)).corpo.emergencias[0]).toMatchObject({ nome: 'Sócio Dois', ativa: true });
    const outro = (await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.numero_cnj as string;
    expect((await amb.req('POST', '/processos/emergencia', { numero: outro, justificativa: 'Teste de processo que não é restrito.' }, socio2)).status).toBe(400);
    await amb.req('POST', `/processos/${DEMO.procHorizonte}/sigilo`, { sigiloso: false, acessos: [] }, helena);
  });
});

describe('cofre e retenção (276 e 277)', () => {
  it('a senha só sai com motivo, para quem está autorizado, e fica registrada', async () => {
    const k = (await amb.req('POST', '/cofre', { tipo: 'tribunal', nome: 'PJe TRT3', usuarioLogin: '123.456.789-00', senha: 'segredo-do-pje', endereco: 'https://pje.trt3.jus.br', autorizados: [DEMO.luisa] }, helena)).corpo;
    expect((await amb.req('POST', '/cofre', { tipo: 'outro', nome: 'X', senha: 'y' }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/cofre', { tipo: 'certificado', nome: 'A1 da Helena', senha: '1234' }, helena)).status).toBe(400);
    const cert = (await amb.req('POST', '/cofre', { tipo: 'certificado', nome: 'A1 da Helena', senha: '1234', arquivoNome: 'helena.pfx', arquivoBase64: Buffer.from('pfx').toString('base64'), validade: new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10) }, helena)).corpo;
    expect(((await amb.req('GET', '/cofre', undefined, rafael)).corpo as unknown[]).length).toBe(0);
    const daLuisa = (await amb.req('GET', '/cofre', undefined, luisa)).corpo as { id: string; tem_senha: boolean }[];
    expect(daLuisa.map((x) => x.id)).toEqual([k.id]);
    expect(JSON.stringify(daLuisa)).not.toContain('segredo-do-pje');
    expect((await amb.req('POST', `/cofre/${k.id}/usar`, { acao: 'ver_senha', motivo: '' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/cofre/${k.id}/usar`, { acao: 'ver_senha', motivo: 'Protocolar a contestação' }, luisa)).corpo).toEqual({ senha: 'segredo-do-pje' });
    expect((await amb.req('POST', `/cofre/${k.id}/usar`, { acao: 'ver_senha', motivo: 'Protocolar' }, rafael)).status).toBe(404);
    expect((await amb.req('POST', `/cofre/${cert.id}/usar`, { acao: 'baixar_certificado', motivo: 'Assinar a petição' }, helena)).corpo).toEqual({ arquivoNome: 'helena.pfx', arquivoBase64: Buffer.from('pfx').toString('base64') });
    expect((await amb.req('GET', `/cofre/${k.id}/usos`, undefined, helena)).corpo[0]).toMatchObject({ acao: 'ver_senha', motivo: 'Protocolar a contestação', nome: 'Luísa Martins' });
    const aviso = await (async () => { for (let i = 0; i < 60; i++) { const a = (await alertasDe(helena)).find((x) => x.tipo === 'cofre_validade'); if (a) return a; await new Promise((r) => setTimeout(r, 300)); } return null; })();
    expect(aviso?.titulo).toMatch(/^Vence em 1?\d dia\(s\): A1 da Helena$/);
  });

  it('documento passa do prazo de retenção, é descartado e o descarte fica registrado', async () => {
    const doc = (await amb.req('POST', '/documentos', { processoId: DEMO.procAnaClara, tipo: 'outro', arquivoNome: 'antigo.pdf', mime: 'application/pdf', arquivoBase64: pdf }, helena)).corpo;
    expect((await amb.req('POST', `/processos/${DEMO.procAnaClara}/encerrar`, { resultado: 'procedente', encerradoEm: '2020-01-10', mesmoComPrazos: true }, helena)).status).toBe(200);
    expect((await amb.req('PUT', '/retencao/outro', { anos: 2, contarDe: 'encerramento' }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/retencao/outro', { anos: 2, contarDe: 'encerramento' }, helena)).corpo).toMatchObject({ anos: 2 });
    const r = (await amb.req('GET', '/retencao', undefined, rafael)).corpo;
    expect(r.vencidos.map((x: { id: string }) => x.id)).toContain(doc.id);
    expect(r.vencidos.find((x: { id: string }) => x.id === doc.id).vence_em).toBe('2022-01-10');
    expect((await amb.req('POST', '/retencao/descartar', { documentos: [doc.id] }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/retencao/descartar', { documentos: [doc.id], confirmacao: 'DESCARTAR' }, helena)).corpo).toMatchObject({ descartados: 1 });
    const depois = (await amb.req('GET', '/retencao', undefined, helena)).corpo;
    expect(depois.vencidos.map((x: { id: string }) => x.id)).not.toContain(doc.id);
    expect(depois.descartes[0]).toMatchObject({ nome_arquivo: 'antigo.pdf', tipo: 'outro', regra: '2 ano(s) desde o encerramento do processo', descartado_por: 'Helena Andrade' });
    expect((await amb.req('POST', '/retencao/descartar', { documentos: [doc.id], confirmacao: 'DESCARTAR' }, helena)).status).toBe(400);
  });
});

describe('conta, política e incidentes (278 a 280)', () => {
  it('códigos de recuperação: uso único e aviso aos sócios', async () => {
    const email = 'recuperacao@e2e.test';
    await amb.req('POST', '/usuarios', { nome: 'Pessoa da Recuperação', email, papel: 'associado', senha: 'senha-e2e-123' }, helena);
    const token = await amb.entrar(email, 'senha-e2e-123');
    expect((await amb.req('POST', '/seguranca/2fa/codigos', {}, token)).status).toBe(400);
    const segredo = (await amb.req('POST', '/seguranca/2fa/preparar', {}, token)).corpo.segredo as string;
    expect((await amb.req('POST', '/seguranca/2fa/confirmar', { codigo: codigoNoPasso(segredo, passoAtual()) }, token)).status).toBe(200);
    const { codigos } = (await amb.req('POST', '/seguranca/2fa/codigos', {}, token)).corpo as { codigos: string[] };
    expect(codigos).toHaveLength(10);
    expect(codigos[0]).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const login = (codigo: string) => amb.req('POST', '/auth/entrar', { email, senha: 'senha-e2e-123', codigo });
    expect((await login('ABCD-EFGH')).status).toBe(401);
    const ok = await login(codigos[0]!.toLowerCase().replace('-', ' '));
    expect(ok.status).toBe(200);
    expect(ok.corpo.token).toBeTruthy();
    expect((await login(codigos[0]!)).status).toBe(401);
    expect((await amb.req('GET', '/seguranca/2fa/codigos', undefined, ok.corpo.token)).corpo).toEqual({ restantes: 9 });
    expect((await alertasDe(helena)).find((a) => a.tipo === 'codigo_recuperacao')?.titulo).toBe('Pessoa da Recuperação entrou com um código de recuperação');
  });

  it('política de senha por papel', async () => {
    expect((await amb.req('PUT', '/seguranca/politica/papeis/estagiario', { senhaMinima: 12, exigir2fa: 'sim' }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/politica/papeis/estagiario', { senhaMinima: 12, exigir2fa: 'sim' }, helena)).corpo).toMatchObject({ senhaMinima: 12, exigir2fa: true });
    const curta = await amb.req('POST', '/usuarios', { nome: 'Estagiária E2E', email: 'estagio@e2e.test', papel: 'estagiario', senha: 'senha-1234' }, helena);
    expect(curta.status).toBe(400);
    expect(curta.corpo.message).toMatch(/12 caracteres/);
    expect((await amb.req('POST', '/usuarios', { nome: 'Associado E2E', email: 'associado@e2e.test', papel: 'associado', senha: 'senha-1234' }, helena)).status).toBe(201);
    expect((await amb.req('POST', '/usuarios', { nome: 'Estagiária E2E', email: 'estagio@e2e.test', papel: 'estagiario', senha: 'senha-longa-123' }, helena)).status).toBe(201);
    const t = await amb.entrar('estagio@e2e.test', 'senha-longa-123');
    expect((await amb.req('GET', '/auth/eu', undefined, t)).corpo.precisa2fa).toBe(true);
    const p = (await amb.req('GET', '/seguranca/politica/papeis', undefined, helena)).corpo;
    expect(p.find((x: { papel: string }) => x.papel === 'estagiario')).toMatchObject({ senha_minima: 12, exigir_2fa: true });
  });

  it('incidente: prazo de 3 dias úteis e os rascunhos para a ANPD e os titulares', async () => {
    expect((await amb.req('PUT', '/incidentes/encarregado', { nome: 'Helena Andrade', email: 'DPO@demo.sciadv.test' }, helena)).status).toBe(200);
    const i = (await amb.req('POST', '/incidentes', { titulo: 'Notebook furtado', descricao: 'Notebook de uma associada furtado no carro, com o app aberto.', conhecidoEm: '2026-12-04T10:00:00-03:00', dadosAfetados: 'nome, CPF, processos', titularesEstimados: 40, risco: 'relevante', medidas: 'Sessões encerradas e senha trocada.' }, rafael)).corpo;
    expect(i.prazo).toBe('2026-12-09'); // sexta + 3 dias úteis
    const c = (await amb.req('GET', `/incidentes/${i.id}/comunicados`, undefined, helena)).corpo;
    expect(c.anpd).toContain('Encarregado (DPO): Helena Andrade, dpo@demo.sciadv.test.');
    expect(c.anpd).toContain('3. Dados pessoais afetados: nome, CPF, processos.');
    expect(c.titulares).toContain('Notebook furtado');
    expect((await amb.req('PATCH', `/incidentes/${i.id}`, { anpdComunicada: true }, helena)).status).toBe(200);
    const l = (await amb.req('GET', '/incidentes', undefined, rafael)).corpo;
    expect(l.incidentes[0]).toMatchObject({ titulo: 'Notebook furtado', anpd_comunicada_em: expect.any(String), titulares_comunicados_em: null, prazo: '2026-12-09' });
    expect((await alertasDe(helena)).find((a) => a.tipo === 'incidente')?.nivel).toBe('critico');
    expect((await amb.req('GET', '/incidentes', undefined, luisa)).status).toBe(403);
  });
});
