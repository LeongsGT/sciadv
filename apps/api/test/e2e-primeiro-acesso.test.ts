import { describe, expect, it } from 'vitest';
import { amb, helena, prepararAmbiente } from './apoio.js';

// Primeiro acesso quando o e-mail do sócio já está em uso nesta instalação.
//
// O e-mail é único na instalação inteira porque é por ele que se entra. Quem experimentou o
// SciAdv pela demonstração e colocou ali o próprio e-mail ficava impedido de criar o escritório
// de verdade: o banco recusava com "já existe um registro com esses dados", sem dizer o que
// estava errado nem o que fazer. Conta de demonstração é dado de exemplo, não é gente — então
// ela libera o e-mail. Conta de alguém de verdade, não.
//
// A ordem dos testes importa: criar o escritório de verdade desliga as contas da demonstração,
// então o que precisa de Helena logada vem antes.

prepararAmbiente('primeiro-acesso');

describe('primeiro acesso com e-mail já usado (201)', () => {
  it('e-mail de quem não é da demonstração é recusado com o nome de quem já o usa', async () => {
    // Uma filial da demonstração não conta como escritório de verdade (é o mesmo grupo), então o
    // primeiro acesso continua aberto — mas quem administra a filial é gente, e o e-mail é dela.
    const filial = await amb.req('POST', '/filiais', {
      nome: 'Filial Centro', administrador: 'Rita Nogueira', email: 'rita@filial.test',
      senha: 'senha-inicial-da-rita',
    }, helena);
    expect(filial.status, JSON.stringify(filial.corpo)).toBe(201);

    const r = await amb.req('POST', '/onboarding/escritorio', {
      escritorio: 'Sara Advocacia', nome: 'Carlos Leonardo', email: 'rita@filial.test',
      senha: 'senha-forte-do-carlos',
    });
    expect(r.status).toBe(400);
    expect(String(r.corpo.message)).toContain('Rita Nogueira');
    // A recusa diz o que fazer, em vez de devolver o erro do banco.
    expect(String(r.corpo.message)).toContain('outro e-mail');
    expect(String(r.corpo.message)).not.toContain('registro com esses dados');
  });

  it('e-mail de uma conta da demonstração libera: o escritório de verdade é criado', async () => {
    // Helena é da demonstração. Usar o e-mail dela para criar o escritório de verdade é o caso de
    // quem trocou o e-mail de uma conta de exemplo pelo seu antes de se cadastrar.
    const r = await amb.req('POST', '/onboarding/escritorio', {
      escritorio: 'Sara Advocacia', nome: 'Carlos Leonardo', email: 'HELENA@demo.sciadv.test',
      senha: 'senha-forte-do-carlos', desativarDemonstracao: true,
    });
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo.token).toEqual(expect.any(String));

    // A conta nova entra com esse e-mail e é a sócia administradora do escritório novo.
    const entrou = await amb.req('POST', '/auth/entrar',
      { email: 'helena@demo.sciadv.test', senha: 'senha-forte-do-carlos' });
    expect(entrou.status).toBe(200);
    const eu = await amb.req('GET', '/auth/eu', undefined, entrou.corpo.token);
    expect(eu.status, JSON.stringify(eu.corpo)).toBe(200);
    expect(JSON.stringify(eu.corpo)).toContain('Carlos Leonardo');

    // A conta antiga da demonstração não entra mais: nem com a senha pública, nem com a nova.
    expect((await amb.req('POST', '/auth/entrar',
      { email: 'helena@demo.sciadv.test', senha: 'sciadv123' })).status).toBe(401);

    // E o escritório só se cria uma vez: a segunda tentativa é recusada com o motivo.
    const denovo = await amb.req('POST', '/onboarding/escritorio', {
      escritorio: 'Outro', nome: 'Outra Pessoa', email: 'outra@exemplo.test', senha: 'senha-forte-outra',
    });
    expect(denovo.status).toBe(403);
    expect(String(denovo.corpo.message)).toContain('já foi criado');
  });
});

describe('recuperar o acesso do sócio no computador do servidor', () => {
  // Depois do primeiro acesso, não há mais como criar escritório, e o convite precisa de um sócio
  // que entre. Quem esquece a senha (ou reinstala) recupera pelo app de desktop, que é o único que
  // conhece o segredo interno da API.
  const interno = () => ({ 'x-sciadv-interno': amb.segredoInterno });

  it('sem o segredo interno, as rotas nem existem', async () => {
    expect((await amb.req('POST', '/interno/recuperar-acesso/socios', {})).status).toBe(404);
    expect((await amb.req('POST', '/interno/recuperar-acesso/socios', {}, undefined, { 'x-sciadv-interno': 'errado' })).status).toBe(404);
  });

  it('lista o sócio do escritório de verdade e troca a senha dele', async () => {
    const socios = await amb.req('POST', '/interno/recuperar-acesso/socios', {}, undefined, interno());
    expect(socios.status).toBe(200);
    const carlos = (socios.corpo as { id: string; nome: string; email: string }[]).find((s) => s.nome === 'Carlos Leonardo');
    expect(carlos?.email).toBe('helena@demo.sciadv.test');
    // A demonstração fica de fora.
    expect((socios.corpo as { email: string }[]).some((s) => s.email === 'rafael@demo.sciadv.test')).toBe(false);

    expect((await amb.req('POST', `/interno/recuperar-acesso/${carlos!.id}/senha`, { senha: 'curta' }, undefined, interno())).status).toBe(400);
    const troca = await amb.req('POST', `/interno/recuperar-acesso/${carlos!.id}/senha`, { senha: 'senha-recuperada-123' }, undefined, interno());
    expect(troca.status, JSON.stringify(troca.corpo)).toBe(200);

    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'senha-forte-do-carlos' })).status).toBe(401);
    const entrou = await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'senha-recuperada-123' });
    expect(entrou.status).toBe(200);

    // Os sócios ficam sabendo, com o usuário do Windows que fez a troca.
    const alertas = (await amb.req('GET', '/alertas', undefined, entrou.corpo.token)).corpo as { tipo: string; titulo: string }[];
    expect(alertas.some((a) => a.tipo === 'senha_recuperada' && a.titulo.includes('Carlos Leonardo'))).toBe(true);

    // Uma segunda troca derruba a sessão aberta com a senha anterior.
    const segunda = await amb.req('POST', `/interno/recuperar-acesso/${carlos!.id}/senha`,
      { senha: 'senha-recuperada-456', usuarioWindows: 'ESCRITORIO\\carlos' }, undefined, interno());
    expect(segunda.status, JSON.stringify(segunda.corpo)).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, entrou.corpo.token)).status).toBe(401);

    // Três trocas por hora; a quarta espera.
    expect((await amb.req('POST', `/interno/recuperar-acesso/${carlos!.id}/senha`, { senha: 'senha-recuperada-789' }, undefined, interno())).status).toBe(200);
    expect((await amb.req('POST', `/interno/recuperar-acesso/${carlos!.id}/senha`, { senha: 'senha-recuperada-000' }, undefined, interno())).status).toBe(429);
  });
});
