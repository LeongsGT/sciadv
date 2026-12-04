// Lançamento e implantação (backlog 201 a 210), num servidor próprio: começa como uma instalação
// nova (só a demonstração), restaura uma cópia externa sem escritório, cria o escritório de verdade,
// acompanha a implantação, apaga a demonstração, aceita os termos e vê as novidades da versão.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Ambiente } from './ambiente.js';

const amb = new Ambiente();
let helena = '';
let socia = '';

beforeAll(async () => {
  // Com PostgreSQL (CI), os arquivos de teste dividem o banco: este precisa de uma instalação nova,
  // então ganha um banco só dele, recriado a cada execução.
  const base = process.env.SCIADV_TESTE_POSTGRES_URL;
  if (base) {
    const nome = 'sciadv_implantacao';
    const admin = new pg.Client({ connectionString: base });
    await admin.connect();
    await admin.query(`drop database if exists ${nome} with (force)`);
    await admin.query(`create database ${nome}`);
    await admin.end();
    const url = new URL(base);
    url.pathname = `/${nome}`;
    process.env.SCIADV_TESTE_POSTGRES_URL = url.toString();
  }
  await amb.iniciar();
  helena = await amb.entrar('helena@demo.sciadv.test');
}, 120_000);

afterAll(async () => {
  await amb.parar();
});

const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) {
    await new Promise((r) => setTimeout(r, 300));
    v = await fn();
  }
  return v;
};

describe('computador novo: restaurar a cópia externa antes de criar o escritório (203)', () => {
  it('lista e traz a cópia sem login enquanto a instalação é nova', async () => {
    expect((await amb.req('GET', '/onboarding/situacao')).corpo).toMatchObject({ podeCriarEscritorio: true });
    // O "computador antigo": a demonstração com a cópia externa numa pasta.
    const destino = mkdtempSync(join(tmpdir(), 'sciadv-copia-nova-'));
    const nome = 'sciadv-2026-12-02-101010.tar.gz';
    const conteudo = Buffer.concat([Buffer.from('BANCO-DO-COMPUTADOR-ANTIGO '), randomBytes(3000)]);
    writeFileSync(join(amb.pastaBackups, nome), conteudo);
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: destino, senha: 'senha-da-copia-nova' }, helena)).status).toBe(200);
    await esperarAte(async () => (await amb.req('GET', '/servidor/copia-externa', undefined, helena)).corpo,
      (x) => x.situacao?.ok && x.situacao?.ultimoBanco === nome && !x.situacao?.pendentes);
    rmSync(join(amb.pastaBackups, nome));

    // O "computador novo", sem ninguém logado.
    expect((await amb.req('POST', '/onboarding/copias', { tipo: 'pasta', pasta: destino, senha: 'senha-errada-qualquer' })).status).toBe(400);
    const lista = await amb.req('POST', '/onboarding/copias', { tipo: 'pasta', pasta: destino, senha: 'senha-da-copia-nova' });
    expect(lista.status).toBe(200);
    expect(lista.corpo.copias.map((c: { nome: string }) => c.nome)).toContain(nome);
    expect((await amb.req('POST', '/onboarding/trazer', { tipo: 'pasta', pasta: destino, senha: 'senha-da-copia-nova', nome })).status).toBe(400);
    expect((await amb.req('POST', '/onboarding/trazer', { tipo: 'pasta', pasta: destino, senha: 'senha-da-copia-nova', nome, confirmacao: 'RESTAURAR' })).status).toBe(202);
    const t = await esperarAte(async () => (await amb.req('GET', '/onboarding/trazer')).corpo, (x) => Boolean(x?.concluidoEm));
    expect(t).toMatchObject({ ok: true });
    expect(JSON.stringify(t)).not.toMatch(/sciadv-copia-nova|senha/);
    const local = 'sciadv-2026-12-02-101010-externo.tar.gz';
    expect(readFileSync(join(amb.pastaBackups, local)).equals(conteudo)).toBe(true);
    expect(JSON.parse(readFileSync(join(amb.pastaBackups, 'restaurar.json'), 'utf8'))).toMatchObject({ arquivo: local, externo: true });
    // Aqui o desktop restauraria ao abrir de novo; o teste desiste para seguir com o mesmo banco.
    expect((await amb.req('POST', '/backups/restaurar/cancelar', {}, helena)).status).toBe(200);
    expect((await amb.req('DELETE', '/servidor/copia-externa', undefined, helena)).status).toBe(200);
  }, 90_000);
});

describe('primeiro acesso, implantação e demonstração (201, 204, 205)', () => {
  it('cria o escritório de verdade; restaurar sem login deixa de existir', async () => {
    const r = await amb.req('POST', '/onboarding/escritorio', {
      escritorio: 'Silva Advocacia', nome: 'Marta Silva', email: 'marta@silva.adv.test', senha: 'senha-forte-da-marta', desativarDemonstracao: true,
    });
    expect(r.status).toBe(201);
    socia = r.corpo.token;
    expect((await amb.req('POST', '/onboarding/copias', { tipo: 'pasta', pasta: tmpdir(), senha: 'x' })).status).toBe(403);
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123' })).status).toBe(401);
  });

  it('primeiros passos vistos sozinhos e o que falta para usar de verdade', async () => {
    const s = (await amb.req('GET', '/implantacao', undefined, socia)).corpo;
    const passo = (id: string) => s.passos.find((p: { id: string }) => p.id === id);
    expect(passo('oabs').feito).toBe(false);
    expect(passo('demonstracao').feito).toBe(true); // contas da demonstração desligadas no primeiro acesso
    expect(s.primeirosPassosConcluidos).toBe(false);
    expect(s.validacoes.map((v: { item: number }) => v.item)).toEqual(expect.arrayContaining([101, 102, 103, 104, 105, 108, 109, 137, 203]));
    expect(s.validacoes.every((v: { situacao: string }) => ['pendente', 'configurado'].includes(v.situacao))).toBe(true);
    expect(s.demonstracao).toMatchObject({ existe: true, ativa: false, ehEsta: false });

    // Cadastrar a OAB marca o passo sozinho; o sócio marca à mão o que só gente confere.
    expect((await amb.req('POST', '/oabs', { numero: '77001', uf: 'SP', nomeAdvogado: 'Marta Silva' }, socia)).status).toBe(201);
    expect((await amb.req('POST', '/implantacao/marcar', { chave: 'validacao:prazos', situacao: 'testado', observacao: 'Conferido pelo Dr. Fulano, OAB/SP 1' }, socia)).status).toBe(200);
    expect((await amb.req('POST', '/implantacao/marcar', { chave: 'passo:feriados', situacao: 'dispensado' }, socia)).status).toBe(200);
    expect((await amb.req('POST', '/implantacao/marcar', { chave: 'validacao:prazos', situacao: 'feito' }, socia)).status).toBe(400);
    expect((await amb.req('POST', '/implantacao/marcar', { chave: 'passo:inventado', situacao: 'feito' }, socia)).status).toBe(400);
    const d = (await amb.req('GET', '/implantacao', undefined, socia)).corpo;
    expect(d.passos.find((p: { id: string }) => p.id === 'oabs').feito).toBe(true);
    expect(d.passos.find((p: { id: string }) => p.id === 'feriados')).toMatchObject({ feito: true, marca: { situacao: 'dispensado', por: 'Marta Silva' } });
    expect(d.validacoes.find((v: { chave: string }) => v.chave === 'prazos')).toMatchObject({ situacao: 'testado', marca: { observacao: 'Conferido pelo Dr. Fulano, OAB/SP 1' } });
    expect(d.progresso.validacoes).toBe(1);
    // Desfazer.
    await amb.req('POST', '/implantacao/marcar', { chave: 'validacao:prazos' }, socia);
    expect((await amb.req('GET', '/implantacao', undefined, socia)).corpo.validacoes.find((v: { chave: string }) => v.chave === 'prazos').situacao).toBe('pendente');
  });

  it('apaga a demonstração por inteiro; o escritório de verdade continua', async () => {
    expect((await amb.req('POST', '/implantacao/apagar-demonstracao', {}, socia)).status).toBe(400);
    const r = await amb.req('POST', '/implantacao/apagar-demonstracao', { confirmacao: 'APAGAR' }, socia);
    expect(r.status).toBe(200);
    expect(r.corpo.linhas).toBeGreaterThan(50);
    expect((await amb.req('GET', '/implantacao', undefined, socia)).corpo.demonstracao).toMatchObject({ existe: false });
    expect((await amb.req('POST', '/implantacao/apagar-demonstracao', { confirmacao: 'APAGAR' }, socia)).corpo).toEqual({ linhas: 0 });
    // O escritório de verdade segue funcionando.
    expect((await amb.req('GET', '/oabs', undefined, socia)).corpo.some((o: { numero: string }) => o.numero === '77001')).toBe(true);
    expect((await amb.req('GET', '/auth/eu', undefined, socia)).corpo).toMatchObject({ nome: 'Marta Silva', escritorio: 'Silva Advocacia' });
  });
});

describe('termos, novidades e pedido de ajuda (207, 208, 209)', () => {
  it('termos: pendente até aceitar a versão atual', async () => {
    expect((await amb.req('GET', '/auth/eu', undefined, socia)).corpo.termosPendentes).toBe(true);
    const t = (await amb.req('GET', '/termos', undefined, socia)).corpo;
    expect(t.aceitoEm).toBeNull();
    expect((await amb.req('POST', '/termos/aceitar', { versao: '1999-01' }, socia)).status).toBe(400);
    expect((await amb.req('POST', '/termos/aceitar', { versao: t.versao }, socia)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, socia)).corpo.termosPendentes).toBe(false);
    expect((await amb.req('GET', '/termos/aceites', undefined, socia)).corpo).toEqual([expect.objectContaining({ nome: 'Marta Silva' })]);
  });

  it('novidades: a primeira entrada só registra; depois de atualizar, mostra até ver', async () => {
    expect((await amb.req('GET', '/novidades/situacao?versao=0.3.0', undefined, socia)).corpo).toMatchObject({ mostrar: false, versaoVista: '0.3.0' });
    expect((await amb.req('GET', '/novidades/situacao?versao=0.3.0', undefined, socia)).corpo.mostrar).toBe(false);
    expect((await amb.req('GET', '/novidades/situacao?versao=0.4.0', undefined, socia)).corpo).toMatchObject({ mostrar: true, versaoVista: '0.3.0' });
    expect((await amb.req('POST', '/novidades/vista', { versao: '0.4.0' }, socia)).status).toBe(200);
    expect((await amb.req('GET', '/novidades/situacao?versao=0.4.0', undefined, socia)).corpo.mostrar).toBe(false);
  });

  it('pedido de ajuda: código do caso, vai ao suporte e a resposta volta com aviso', async () => {
    const r = (await amb.req('POST', '/sugestoes', { tipo: 'ajuda', texto: 'Não consigo importar a planilha de processos.', tela: '/processos/importar', anexarDiagnostico: true }, socia)).corpo;
    expect(r.codigo).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const enviado = await esperarAte(async () => amb.chatRecebidos.find((m) => m.corpo.codigo === r.codigo), Boolean);
    expect(enviado?.corpo).toMatchObject({ tipo: 'ajuda', codigo: r.codigo });
    amb.respostasSuporte.set(r.codigo, 'A coluna do número precisa se chamar "Número do processo". Tente de novo.');
    const lista = await esperarAte(async () => (await amb.req('GET', '/sugestoes', undefined, socia)).corpo as { codigo: string; resposta: string | null }[],
      (l) => Boolean(l.find((s) => s.codigo === r.codigo)?.resposta));
    expect(lista.find((s) => s.codigo === r.codigo)?.resposta).toMatch(/Número do processo/);
    const alertas = (await amb.req('GET', '/alertas', undefined, socia)).corpo as { tipo: string; titulo: string }[];
    expect(alertas.some((a) => a.tipo === 'suporte_resposta' && a.titulo.includes(r.codigo))).toBe(true);
  }, 60_000);
});

afterAll(() => {
  if (existsSync(join(amb.pastaBackups, 'restaurar.json'))) rmSync(join(amb.pastaBackups, 'restaurar.json'));
});
