import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Integridade dos arquivos (427), lixeira com restauração (428), duplicados reversíveis (429),
// exportação de processo em ZIP (433) e link de documento com prazo e senha (434).

prepararAmbiente('integridade-lixeira');

describe('integridade, lixeira, duplicados, exportação de processo e link com senha (427-429, 433-434)', () => {
  it('427: conferência de integridade detecta arquivo corrompido em disco e avisa os sócios', async () => {
    const env = await amb.req('POST', '/documentos', {
      processoId: DEMO.procHorizonte, tipo: 'peca', arquivoNome: 'integridade-ok.txt',
      mime: 'text/plain', arquivoBase64: Buffer.from('Texto íntegro para conferência').toString('base64'),
    }, helena);
    expect(env.status).toBe(201);

    const ok = await amb.req('POST', '/servidor/integridade-arquivos', {}, helena);
    expect(ok.status).toBe(200);
    expect(ok.corpo.ok).toBe(true);
    expect(ok.corpo.verificados).toBeGreaterThanOrEqual(1);

    // Corrompe 1 byte do arquivo cifrado na pasta de anexos. O arquivo é achado pela pasta, e não
    // por consulta ao banco: nenhum teste deste projeto fala com o banco direto, e abrir essa porta
    // por comodidade faria o teste passar a depender do schema em vez do comportamento.
    const pastaDoEscritorio = join(amb.pastaArquivos, DEMO.escritorio);
    const maisNovo = readdirSync(pastaDoEscritorio)
      .map((n) => ({ n, em: statSync(join(pastaDoEscritorio, n)).mtimeMs }))
      .sort((a, b) => b.em - a.em)[0]!;
    const caminho = join(pastaDoEscritorio, maisNovo.n);
    const bin = readFileSync(caminho);
    bin[bin.length - 1] = bin[bin.length - 1]! ^ 0xff;
    writeFileSync(caminho, bin);

    const ruim = await amb.req('POST', '/servidor/integridade-arquivos', {}, helena);
    expect(ruim.status).toBe(200);
    expect(ruim.corpo.ok).toBe(false);
    expect(ruim.corpo.problemas).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: env.corpo.id, motivo: 'corrompido' }),
    ]));

    // Sócio recebe alerta crítico.
    const alertas = (await amb.req('GET', '/alertas', undefined, helena)).corpo as { tipo: string; nivel: string }[];
    expect(alertas.some((a) => a.tipo === 'integridade_arquivos' && a.nivel === 'critico')).toBe(true);

    // Move o documento corrompido para a lixeira para não afetar outros testes.
    await amb.req('DELETE', `/documentos/${env.corpo.id}`, undefined, helena);
  });

  it('428: lixeira por coluna para documento e cliente, com prazo de guarda e restauração', async () => {
    const cli = await amb.req('POST', '/clientes', { tipo: 'fisica', nome: 'Cliente Lixeira Teste', email: 'lix@exemplo.com' }, helena);
    expect(cli.status).toBe(201);
    const cliId = cli.corpo.id as string;

    // Mover para a lixeira: associado não move cliente, sócio move.
    expect((await amb.req('POST', `/lixeira/pessoa/${cliId}/mover`, {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/lixeira/pessoa/${cliId}/mover`, {}, helena)).status).toBe(200);

    // Some da listagem normal e aparece na lixeira.
    expect((await amb.req('GET', `/clientes/${cliId}`, undefined, helena)).status).toBe(404);
    const lix = (await amb.req('GET', '/lixeira', undefined, helena)).corpo as { prazoDias: number; itens: { id: string; tipo: string }[] };
    expect(lix.itens.some((i) => i.id === cliId && i.tipo === 'pessoa')).toBe(true);

    // Prazo de guarda ajustável pela gestão.
    expect((await amb.req('PATCH', '/lixeira/prazo', { dias: 45 }, helena)).corpo).toEqual({ prazoDias: 45 });

    // Restaurar devolve o cliente ao cadastro ativo.
    expect((await amb.req('POST', `/lixeira/pessoa/${cliId}/restaurar`, {}, helena)).status).toBe(200);
    expect((await amb.req('GET', `/clientes/${cliId}`, undefined, helena)).status).toBe(200);
  });

  it('429: detecta clientes duplicados, junta preservando documentos e reverte a mesclagem', async () => {
    const c1 = await amb.req('POST', '/clientes', { tipo: 'fisica', nome: 'Maria Duplicada Silva', email: 'maria.dup@exemplo.com' }, helena);
    const c2 = await amb.req('POST', '/clientes', { tipo: 'fisica', nome: 'MARIA DUPLICADA SILVA', telefone: '31999990000' }, helena);
    const id1 = c1.corpo.id as string;
    const id2 = c2.corpo.id as string;

    // Documento ligado ao cadastro secundário.
    const doc = await amb.req('POST', '/documentos', {
      pessoaId: id2, tipo: 'outro', arquivoNome: 'doc-secundario.txt',
      mime: 'text/plain', arquivoBase64: Buffer.from('Documento do cadastro 2').toString('base64'),
    }, helena);
    expect(doc.status).toBe(201);

    const dups = (await amb.req('GET', '/duplicados', undefined, helena)).corpo as { pessoas: { a: { id: string }; b: { id: string }; motivo: string }[] };
    expect(dups.pessoas.some((p) => (p.a.id === id1 && p.b.id === id2) || (p.a.id === id2 && p.b.id === id1))).toBe(true);

    // Mescla c2 em c1.
    const mescla = await amb.req('POST', '/duplicados/mesclar', { tipo: 'pessoa', principalId: id1, secundarioId: id2 }, helena);
    expect(mescla.status).toBe(200);
    expect((await amb.req('GET', `/clientes/${id2}`, undefined, helena)).status).toBe(404);
    const docDepois = (await amb.req('GET', `/documento/${doc.corpo.id}`, undefined, helena)).corpo;
    expect(docDepois.pessoa_id).toBe(id1);

    // Reverte a mesclagem: c2 volta e o documento volta para c2.
    const rev = await amb.req('POST', `/duplicados/mesclagens/${mescla.corpo.id}/reverter`, {}, helena);
    expect(rev.status).toBe(200);
    expect(rev.corpo.revertidos).toBeGreaterThanOrEqual(1);
    expect((await amb.req('GET', `/clientes/${id2}`, undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', `/documento/${doc.corpo.id}`, undefined, helena)).corpo.pessoa_id).toBe(id2);
  });

  it('433: exportação de um processo inteiro em pasta organizada (ZIP sem config_*)', async () => {
    const r = await fetch(`${amb.api}/exportacao/processos/${DEMO.procHorizonte}`, {
      headers: { authorization: `Bearer ${helena}` },
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/zip');
    const bin = Buffer.from(await r.arrayBuffer());
    expect(bin.subarray(0, 2).toString('latin1')).toBe('PK');
    const texto = bin.toString('latin1');
    expect(texto).toContain('ficha.txt');
    expect(texto).toContain('ficha.json');
    expect(texto).toContain('dados/partes.json');
    expect(texto).toContain('LEIA-ME.txt');
    expect(texto).not.toContain('config_');
  });

  it('434: link de documento com prazo e senha, registro de quem abriu e revogação', async () => {
    const conteudo = 'Laudo pericial sigiloso';
    const env = await amb.req('POST', '/documentos', {
      processoId: DEMO.procHorizonte, tipo: 'outro', arquivoNome: 'laudo-link.txt',
      mime: 'text/plain', arquivoBase64: Buffer.from(conteudo).toString('base64'),
    }, helena);
    const docId = env.corpo.id as string;

    const criado = await amb.req('POST', `/documentos/${docId}/links`, {
      destinatario: 'Perito Judicial', validadeDias: 5, senha: 'segredo-perito',
    }, helena);
    expect(criado.status).toBe(201);
    const { id: linkId, token } = criado.corpo as { id: string; token: string };

    // Página pública mostra metadados mínimos e exige senha.
    const info = await amb.req('GET', `/doc-link/${token}`);
    expect(info.status).toBe(200);
    expect(info.corpo).toMatchObject({ destinatario: 'Perito Judicial', exige_senha: true, vencido: false, revogado: false });

    // Senha errada -> 403.
    const errada = await amb.req('POST', `/doc-link/${token}/abrir`, { senha: 'errada', quem: 'Curioso' });
    expect(errada.status).toBe(403);

    // Senha certa -> entrega o arquivo e registra quem abriu.
    const ok = await fetch(`${amb.api}/doc-link/${token}/abrir`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ senha: 'segredo-perito', quem: 'Dr. Carlos Perito' }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe(conteudo);

    // Histórico do link mostra 1 abertura bem-sucedida e 1 tentativa recusada.
    const links = (await amb.req('GET', `/documentos/${docId}/links`, undefined, helena)).corpo as {
      id: string; acessos: number; historico: { quem: string | null; sucesso: boolean }[];
    }[];
    const item = links.find((l) => l.id === linkId)!;
    expect(item.acessos).toBe(1);
    expect(item.historico.some((h) => h.quem === 'Dr. Carlos Perito' && h.sucesso)).toBe(true);
    expect(item.historico.some((h) => h.quem === 'Curioso' && !h.sucesso)).toBe(true);

    // Revogar bloqueia novas aberturas.
    expect((await amb.req('POST', `/documento-links/${linkId}/revogar`, {}, helena)).status).toBe(200);
    expect((await amb.req('POST', `/doc-link/${token}/abrir`, { senha: 'segredo-perito' })).status).toBe(404);
  });
});
