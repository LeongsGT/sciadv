// A chave pública do DataJud é trocada pelo CNJ de tempos em tempos. Em 27/12/2026 a chave que vinha
// no SciAdv já não valia, e toda consulta voltava 401: os andamentos pararam de atualizar sem
// ninguém perceber. Aqui, um DataJud falso que só aceita a chave "nova" e uma página do CNJ falsa
// que a publica: o SciAdv tem de ler a página e seguir consultando, sem intervenção.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CHAVE_NOVA = 'Q2hhdmVOb3ZhRG9DTkpQYXJhVGVzdGU6YWJjZGVmZ2hpams=';
let datajud: Server;
let pagina: Server;
let leiturasDaPagina = 0;

const ouvir = (s: Server) => new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port)));

beforeAll(async () => {
  datajud = createServer((req, res) => {
    if (req.headers.authorization !== `APIKey ${CHAVE_NOVA}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{"error":{"type":"security_exception"}}');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ hits: { hits: [{ _source: { numeroProcesso: '00000000020268130000', grau: 'G1', movimentos: [{ codigo: 26, nome: 'Distribuição' }] } }] } }));
  });
  pagina = createServer((_req, res) => {
    leiturasDaPagina++;
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<main><h2>API Key</h2><p>APIKey atual:</p><li>Authorization: APIKey <span>${CHAVE_NOVA}</span></li></main>`);
  });
  process.env.SCIADV_DATAJUD_URL = `http://127.0.0.1:${await ouvir(datajud)}`;
  process.env.SCIADV_DATAJUD_PAGINA_CHAVE = `http://127.0.0.1:${await ouvir(pagina)}/acesso/`;
  process.env.SCIADV_DATAJUD_CHAVE = 'Q2hhdmVWZWxoYVF1ZU9DTkpUcm9jb3U6eHl6dnd1dHNycQ==';
  process.env.SCIADV_DATAJUD_PAUSA_MS = '10';
});

afterAll(() => { datajud.close(); pagina.close(); });

describe('chave pública do DataJud', () => {
  it('com a chave antiga recusada, lê a vigente na página do CNJ e consulta', async () => {
    const { buscarDatajud } = await import('../src/andamentos/datajud.js');
    const r = await buscarDatajud('TJMG', '00000000020268130000');
    expect(r).toHaveLength(1);
    expect(r[0]?.movimentos?.[0]?.nome).toBe('Distribuição');
    expect(leiturasDaPagina).toBe(1);
    // Com a chave já trocada, as próximas consultas não voltam à página.
    await buscarDatajud('TJMG', '00000000020268130000');
    expect(leiturasDaPagina).toBe(1);
  });
});
