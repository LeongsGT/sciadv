// OCR melhor de ponta a ponta (backlog 426): a foto torta é lida pelo vigia, a busca acha o termo
// dentro da foto com a posição, a página sai endireitada e a versão reta vira nova versão.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { endireitar } from '../src/documentos/ocr.js';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

prepararAmbiente('ocr');

const esperar = async <T>(fn: () => Promise<T | null | undefined | false>, ms = 90_000): Promise<T> => {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > fim) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 500));
  }
};

describe('OCR melhor (backlog 426)', () => {
  it('acha dentro da foto, mostra a página reta, exporta tabela e guarda a versão endireitada', async () => {
    const torta = (await endireitar(readFileSync(join(import.meta.dirname, 'fixtures', 'ocr-teste.png')), 2.5)).png;
    const id = (await amb.req('POST', '/documentos', {
      processoId: DEMO.procMarcos, tipo: 'documento_cliente', descricao: 'foto torta', arquivoNome: 'contrato-torto.png', mime: 'image/png', arquivoBase64: torta.toString('base64'),
    }, helena)).corpo.id as string;

    // Antes do OCR: sem posições, a busca dentro da foto explica o motivo.
    const resumo = await esperar(async () => {
      const r = (await amb.req('GET', `/documento/${id}/ocr`, undefined, helena)).corpo;
      return r.comPosicoes ? r : null;
    });
    expect(resumo).toMatchObject({ lido: true, paginas: 1, torto: true, tabelas: 0 });
    expect(Math.abs(resumo.inclinacoes[0] + 2.5)).toBeLessThan(0.3);

    // Busca no documento: posição em % da página.
    expect((await amb.req('GET', `/documento/${id}/ocr/buscar?q=x`, undefined, helena)).status).toBe(400);
    const achados = (await amb.req('GET', `/documento/${id}/ocr/buscar?q=marcos pereira`, undefined, luisa)).corpo;
    expect(achados).toHaveLength(1);
    expect(achados[0].pagina).toBe(1);
    expect(achados[0].caixas).toHaveLength(2);
    expect(achados[0].caixas[0].y).toBeGreaterThan(25);

    // Busca do acervo: diz em que página da foto está.
    const busca = (await amb.req('GET', '/documentos/busca?q=marcos pereira', undefined, helena)).corpo.resultados as { id: string; naFoto?: { pagina: number; ocorrencias: number } }[];
    expect(busca.find((x) => x.id === id)?.naFoto).toEqual({ pagina: 1, ocorrencias: 1 });

    // Página endireitada, com a auditoria de abertura.
    const pag = await fetch(`${amb.api}/documento/${id}/ocr/pagina/1`, { headers: { authorization: `Bearer ${helena}` } });
    expect(pag.status).toBe(200);
    expect(pag.headers.get('content-type')).toBe('image/png');
    expect(Number(pag.headers.get('x-sciadv-inclinacao'))).toBeCloseTo(resumo.inclinacoes[0], 1);
    expect(Buffer.from(await pag.arrayBuffer()).subarray(1, 4).toString()).toBe('PNG');
    expect((await fetch(`${amb.api}/documento/${id}/ocr/pagina/9`, { headers: { authorization: `Bearer ${helena}` } })).status).toBe(404);
    const acessos = (await amb.req('GET', `/documentos/${id}/acessos`, undefined, helena)).corpo as unknown[];
    expect(acessos.length).toBeGreaterThanOrEqual(1);

    // Sem tabela neste documento.
    expect((await amb.req('GET', `/documento/${id}/ocr/tabelas`, undefined, helena)).corpo).toEqual([]);
    expect((await fetch(`${amb.api}/documento/${id}/ocr/tabelas/1/csv`, { headers: { authorization: `Bearer ${helena}` } })).status).toBe(404);

    // Guarda a versão endireitada: a torta vai para o histórico e o OCR roda de novo, agora reto.
    const salvo = await amb.req('POST', `/documento/${id}/ocr/endireitar`, {}, helena);
    expect(salvo.status).toBe(201);
    expect(salvo.corpo).toMatchObject({ versao: 2, paginasEndireitadas: 1 });
    const ficha = (await amb.req('GET', `/documento/${id}`, undefined, helena)).corpo;
    expect(ficha.mime_type).toBe('application/pdf');
    expect(ficha.versoes[0].nota).toMatch(/^Antes de endireitar \(-2,\d+°\)$/);
    const depois = await esperar(async () => {
      const r = (await amb.req('GET', `/documento/${id}/ocr`, undefined, helena)).corpo;
      return r.comPosicoes ? r : null;
    });
    expect(depois.torto).toBe(false);
    expect((await amb.req('POST', `/documento/${id}/ocr/endireitar`, {}, helena)).status).toBe(400);

    // Ler de novo: zera as posições e o vigia refaz.
    expect((await amb.req('POST', `/documento/${id}/ocr/refazer`, {}, helena)).status).toBe(202);
    expect((await amb.req('GET', `/documento/${id}/ocr/tabelas`, undefined, helena)).status).toBe(400);
    await esperar(async () => (await amb.req('GET', `/documento/${id}/ocr`, undefined, helena)).corpo.comPosicoes);
  }, 240_000);

  it('documento com texto próprio não passa pelo OCR', async () => {
    const id = (await amb.req('POST', '/documentos', {
      processoId: DEMO.procMarcos, tipo: 'outro', arquivoNome: 'nota.txt', mime: 'text/plain', arquivoBase64: Buffer.from('texto comum').toString('base64'),
    }, helena)).corpo.id as string;
    expect((await amb.req('GET', `/documento/${id}/ocr`, undefined, helena)).corpo).toMatchObject({ lido: false, comPosicoes: false, torto: false });
    expect((await amb.req('GET', `/documento/${id}/ocr/buscar?q=texto`, undefined, helena)).status).toBe(400);
    expect((await amb.req('POST', `/documento/${id}/ocr/refazer`, {}, helena)).status).toBe(400);
    expect((await amb.req('POST', `/documento/${id}/ocr/endireitar`, {}, helena)).status).toBe(400);
    expect((await amb.req('GET', '/documento/00000000-0000-4000-8000-000000000000/ocr', undefined, helena)).status).toBe(404);
  });
});
