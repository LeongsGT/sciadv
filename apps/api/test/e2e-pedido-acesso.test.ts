import { describe, expect, it } from 'vitest';
import { amb, prepararAmbiente } from './apoio.js';

// Criar conta pela tela de entrada (0.9.7). Antes, quem não tinha convite ficava sem saída numa
// instalação que já tinha escritório: o primeiro acesso some e só o sócio criava contas. Agora a
// pessoa pede acesso com nome, e-mail e senha; a conta nasce desligada e o sócio aprova (com o
// papel) ou recusa em Equipe. A ordem dos testes importa: o escritório de verdade é criado no meio.

prepararAmbiente('pedido-acesso');

const pedir = (email: string, nome = 'Pessoa Nova', senha = 'senha-da-pessoa-1') =>
  amb.req('POST', '/onboarding/pedido-acesso', { nome, email, senha });

describe('pedido de acesso pela tela de entrada', () => {
  let socia = '';

  it('só com a demonstração não há para onde pedir: o caminho é criar o escritório', async () => {
    expect((await amb.req('GET', '/onboarding/situacao')).corpo).toMatchObject({ podeCriarEscritorio: true, podePedirAcesso: false });
    const r = await pedir('ninguem@novo.test');
    expect(r.status).toBe(403);
    expect(String(r.corpo.message)).toContain('Primeiro acesso');
  });

  it('com o escritório criado, o pedido nasce desligado e avisa a sócia', async () => {
    const e = await amb.req('POST', '/onboarding/escritorio', {
      escritorio: 'Lima Advocacia', nome: 'Beatriz Lima', email: 'beatriz@lima.test', senha: 'senha-da-beatriz-1',
    });
    expect(e.status, JSON.stringify(e.corpo)).toBe(201);
    socia = e.corpo.token;
    expect((await amb.req('GET', '/onboarding/situacao')).corpo).toMatchObject({ podeCriarEscritorio: false, podePedirAcesso: true });

    expect((await pedir('joao@lima.test', 'João Prado', 'curta')).status).toBe(400);
    const r = await pedir('Joao@Lima.test', 'João Prado');
    expect(r.status, JSON.stringify(r.corpo)).toBe(202);
    expect(r.corpo.mensagem).toContain('Quando um sócio aprovar');
    // Desligada até a aprovação: a senha certa ainda não entra.
    expect((await amb.req('POST', '/auth/entrar', { email: 'joao@lima.test', senha: 'senha-da-pessoa-1' })).status).toBe(401);

    const equipe = (await amb.req('GET', '/equipe', undefined, socia)).corpo as { id: string; email: string; ativo: boolean; acesso_pedido_em: string | null }[];
    const joao = equipe.find((p) => p.email === 'joao@lima.test')!;
    expect(joao).toMatchObject({ ativo: false });
    expect(joao.acesso_pedido_em).not.toBeNull();
    expect(equipe[0]!.email).toBe('joao@lima.test'); // pedidos primeiro na lista
    const alertas = (await amb.req('GET', '/alertas', undefined, socia)).corpo as { tipo: string; titulo: string }[];
    expect(alertas.find((a) => a.tipo === 'pedido_acesso')?.titulo).toContain('João Prado');
  });

  it('e-mail que já tem conta recebe a mesma resposta, sem criar outra', async () => {
    const r = await pedir('beatriz@lima.test', 'Intrusa');
    expect(r.status).toBe(202);
    const equipe = (await amb.req('GET', '/equipe', undefined, socia)).corpo as { nome: string }[];
    expect(equipe.some((p) => p.nome === 'Intrusa')).toBe(false);
    expect((await pedir('JOAO@lima.test', 'João de novo')).status).toBe(202);
    expect(((await amb.req('GET', '/equipe', undefined, socia)).corpo as { nome: string }[]).some((p) => p.nome === 'João de novo')).toBe(false);
  });

  it('a sócia aprova com o papel, e a pessoa entra com a senha que escolheu', async () => {
    const equipe = (await amb.req('GET', '/equipe', undefined, socia)).corpo as { id: string; email: string }[];
    const id = equipe.find((p) => p.email === 'joao@lima.test')!.id;
    const ok = await amb.req('POST', `/usuarios/${id}/aprovar`, { papel: 'associado' }, socia);
    expect(ok.status, JSON.stringify(ok.corpo)).toBe(200);
    const joao = await amb.entrar('joao@lima.test', 'senha-da-pessoa-1');
    expect((await amb.req('GET', '/auth/eu', undefined, joao)).corpo).toMatchObject({ nome: 'João Prado', papel: 'associado' });
    // Já respondido: aprovar de novo não acha o pedido. E quem não é sócio não aprova.
    expect((await amb.req('POST', `/usuarios/${id}/aprovar`, { papel: 'associado' }, socia)).status).toBe(404);
    expect((await pedir('maria@lima.test', 'Maria')).status).toBe(202);
    const maria = ((await amb.req('GET', '/equipe', undefined, socia)).corpo as { id: string; email: string }[]).find((p) => p.email === 'maria@lima.test')!.id;
    expect((await amb.req('POST', `/usuarios/${maria}/aprovar`, { papel: 'socio_admin' }, joao)).status).toBe(403);
  });

  it('recusar deixa a conta desligada e libera o e-mail para um pedido novo', async () => {
    const equipe = (await amb.req('GET', '/equipe', undefined, socia)).corpo as { id: string; email: string }[];
    const id = equipe.find((p) => p.email === 'maria@lima.test')!.id;
    expect((await amb.req('POST', `/usuarios/${id}/recusar`, {}, socia)).status).toBe(200);
    expect((await amb.req('POST', '/auth/entrar', { email: 'maria@lima.test', senha: 'senha-da-pessoa-1' })).status).toBe(401);
    expect((await pedir('maria@lima.test', 'Maria Souza')).status).toBe(202);
    const depois = (await amb.req('GET', '/equipe', undefined, socia)).corpo as { nome: string; email: string; acesso_pedido_em: string | null }[];
    expect(depois.find((p) => p.email === 'maria@lima.test')).toMatchObject({ nome: 'Maria Souza' });
    expect(depois.find((p) => p.email === 'maria@lima.test')!.acesso_pedido_em).not.toBeNull();
  });
});
