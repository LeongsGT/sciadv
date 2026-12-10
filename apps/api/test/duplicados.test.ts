import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { conferirArquivoIntegridade, gravarArquivo, novaChaveArquivo } from '../src/arquivos.js';
import { config } from '../src/config.js';
// config.ts exige DATABASE_URL ao carregar; este teste não usa banco (no CI de qualidade a variável não existe).
vi.hoisted(() => { process.env.DATABASE_URL ??= 'postgres://teste-sem-banco'; });
import { acharDuplicadosPessoas, acharDuplicadosProcessos, normalizarTexto } from '../src/documentos/duplicados.js';

describe('duplicados: detecção de pessoas e processos (backlog 429)', () => {
  it('detecta pessoas com mesmo CPF/CNPJ, mesmo nome sem acento ou mesmo e-mail', () => {
    const pares = acharDuplicadosPessoas([
      { id: '1', nome: 'José da Silva', documento: '123.456.789-09', email: 'jose@exemplo.com', telefone: null },
      { id: '2', nome: 'JOSE DA SILVA', documento: null, email: null, telefone: null },
      { id: '3', nome: 'Outro Nome', documento: '12345678909', email: null, telefone: null },
      { id: '4', nome: 'Terceiro Nome', documento: null, email: 'JOSE@exemplo.com', telefone: null },
      { id: '5', nome: 'Pessoa Única', documento: '99988877766', email: 'unica@exemplo.com', telefone: null },
    ]);
    expect(pares.map((p) => p.motivo)).toEqual(['Mesmo nome', 'Mesmo CPF/CNPJ', 'Mesmo e-mail']);
  });

  it('detecta processos com mesmo CNJ ou mesmo cliente, classe e vara', () => {
    const pares = acharDuplicadosProcessos([
      { id: 'p1', numero_cnj: '0000001-11.2026.8.13.0024', classe: 'Ação de Cobrança', orgao_julgador: '1ª Vara Cível', cliente: 'Construtora Horizonte' },
      { id: 'p2', numero_cnj: '0000002-22.2026.8.13.0024', classe: 'Acao de Cobranca', orgao_julgador: '1a Vara Civel', cliente: 'Construtora Horizonte' },
      { id: 'p3', numero_cnj: '0000003-33.2026.8.13.0024', classe: 'Execução', orgao_julgador: '2ª Vara Cível', cliente: 'Outro Cliente' },
    ]);
    expect(pares).toHaveLength(1);
    expect(pares[0]!.motivo).toBe('Mesmo cliente, classe e vara');
    expect(normalizarTexto('  Ação — Cível! ')).toBe('acao civel');
  });
});

describe('integridade de arquivos em disco (backlog 427)', () => {
  it('distingue arquivo íntegro, corrompido (AES-GCM), hash divergente e ausente', async () => {
    const pastaAntes = config.pastaArquivos;
    const tmp = mkdtempSync(join(tmpdir(), 'sciadv-int-'));
    (config as { pastaArquivos: string }).pastaArquivos = tmp;
    try {
      const dados = Buffer.from('Conteúdo importante do processo', 'utf8');
      const sha = createHash('sha256').update(dados).digest('hex');
      const chave = novaChaveArquivo('00000000-0000-0000-0000-000000000001', 'peca.txt');
      gravarArquivo(chave, dados);

      expect(await conferirArquivoIntegridade(chave, sha)).toEqual({ ok: true });
      expect(await conferirArquivoIntegridade(chave, '0'.repeat(64))).toMatchObject({ ok: false, motivo: 'hash_diferente' });
      expect(await conferirArquivoIntegridade('00000000-0000-0000-0000-000000000001/nao-existe.txt', sha)).toMatchObject({ ok: false, motivo: 'ausente' });

      // Corrompe 1 byte no arquivo cifrado em disco -> AES-GCM rejeita a tag.
      const caminho = join(tmp, chave);
      const cifrado = readFileSync(caminho);
      cifrado[cifrado.length - 1] = cifrado[cifrado.length - 1]! ^ 0xff;
      writeFileSync(caminho, cifrado);
      expect(await conferirArquivoIntegridade(chave, sha)).toMatchObject({ ok: false, motivo: 'corrompido' });
    } finally {
      (config as { pastaArquivos: string }).pastaArquivos = pastaAntes;
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
