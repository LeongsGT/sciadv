// Testes de unidade das integrações: leitura de agendas iCal (backlog 71) e busca de OABs e nomes
// no texto de diários (backlog 45).
import { describe, expect, it } from 'vitest';
import { lerIcs, localParaUtc } from '../src/agenda/ics.js';
import { localizar, normalizar, posicoesOab, urlDaEdicao } from '../src/captura/diario.js';
import { paginasDoPdf } from '../src/captura/diarios.service.js';
import { pdfComTexto } from './ambiente.js';

const SP = 'America/Sao_Paulo';
const ics = (...eventos: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Teste//PT', ...eventos, 'END:VCALENDAR'].join('\r\n');
const ev = (...linhas: string[]) => ['BEGIN:VEVENT', ...linhas, 'END:VEVENT'].join('\r\n');
const de = new Date('2026-12-01T00:00:00Z');
const ate = new Date('2027-01-31T00:00:00Z');

describe('agenda iCal', () => {
  it('converte hora local do fuso para UTC (Brasília é UTC-3)', () => {
    expect(localParaUtc({ a: 2026, m: 12, d: 10, h: 14, mi: 0, s: 0 }, SP).toISOString()).toBe('2026-12-10T17:00:00.000Z');
  });

  it('lê eventos com fuso, UTC, dia inteiro e nome de fuso do Windows (Outlook); ignora cancelado e "livre"', () => {
    const r = lerIcs(ics(
      ev('UID:a', 'DTSTART;TZID=America/Sao_Paulo:20261210T140000', 'DTEND;TZID=America/Sao_Paulo:20261210T153000', 'SUMMARY:Reunião com cliente\\, sala 2'),
      ev('UID:b', 'DTSTART:20261211T120000Z', 'DURATION:PT45M', 'SUMMARY:Call'),
      ev('UID:c', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261226', 'SUMMARY:Recesso'),
      ev('UID:d', 'DTSTART;TZID=E. South America Standard Time:20261215T090000', 'DTEND;TZID=E. South America Standard Time:20261215T100000',
        'SUMMARY:Do Outlook', 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'END:VALARM'),
      ev('UID:e', 'DTSTART:20261216T120000Z', 'DTEND:20261216T130000Z', 'STATUS:CANCELLED', 'SUMMARY:Cancelado'),
      ev('UID:f', 'DTSTART:20261217T120000Z', 'DTEND:20261217T130000Z', 'TRANSP:TRANSPARENT', 'SUMMARY:Livre'),
    ), de, ate, SP);
    expect(r.map((o) => [o.titulo, o.inicio.toISOString(), o.fim.toISOString(), o.diaInteiro])).toEqual([
      ['Reunião com cliente, sala 2', '2026-12-10T17:00:00.000Z', '2026-12-10T18:30:00.000Z', false],
      ['Call', '2026-12-11T12:00:00.000Z', '2026-12-11T12:45:00.000Z', false],
      ['Do Outlook', '2026-12-15T12:00:00.000Z', '2026-12-15T13:00:00.000Z', false],
      ['Recesso', '2026-12-24T03:00:00.000Z', '2026-12-26T03:00:00.000Z', true],
    ]);
  });

  it('repetição semanal com BYDAY, COUNT e exceção; ocorrência alterada substitui a da série', () => {
    const r = lerIcs(ics(
      ev('UID:serie', 'DTSTART;TZID=America/Sao_Paulo:20261201T100000', 'DTEND;TZID=America/Sao_Paulo:20261201T110000',
        'RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6', 'EXDATE;TZID=America/Sao_Paulo:20261203T100000', 'SUMMARY:Despacho'),
      ev('UID:serie', 'RECURRENCE-ID;TZID=America/Sao_Paulo:20261208T100000', 'DTSTART;TZID=America/Sao_Paulo:20261208T150000',
        'DTEND;TZID=America/Sao_Paulo:20261208T160000', 'SUMMARY:Despacho (remarcado)'),
    ), de, ate, SP);
    expect(r.map((o) => `${o.inicio.toISOString().slice(0, 16)} ${o.titulo}`)).toEqual([
      '2026-12-01T13:00 Despacho',
      '2026-12-08T18:00 Despacho (remarcado)',
      '2026-12-10T13:00 Despacho',
      '2026-12-15T13:00 Despacho',
      '2026-12-17T13:00 Despacho',
    ]);
  });

  it('repetição mensal (2ª terça) e diária com UNTIL; recorta na janela', () => {
    const mensal = lerIcs(ics(ev('UID:m', 'DTSTART:20261110T120000Z', 'DTEND:20261110T130000Z', 'RRULE:FREQ=MONTHLY;BYDAY=2TU', 'SUMMARY:Comitê')), de, ate, SP);
    expect(mensal.map((o) => o.inicio.toISOString().slice(0, 10))).toEqual(['2026-12-08', '2027-01-12']);
    const diaria = lerIcs(ics(ev('UID:d', 'DTSTART:20261228T120000Z', 'DTEND:20261228T123000Z', 'RRULE:FREQ=DAILY;UNTIL=20261230T120000Z', 'SUMMARY:Plantão')), de, ate, SP);
    expect(diaria).toHaveLength(3);
    expect(() => lerIcs('<html>login</html>', de, ate, SP)).toThrow(/iCal/);
  });
});

describe('busca em diários', () => {
  const oab = { id: 'oab1', numero: '123456', uf: 'MG' };
  it('reconhece as grafias da OAB e não confunde com outro número ou UF', () => {
    const t = normalizar('Adv.: Fulana (OAB/MG 123.456). Outro: 123456/SP. Beltrano OAB-MG nº 123456. Valor 123456 reais. Sicrano 123.456-MG');
    expect(posicoesOab(t, oab)).toHaveLength(3);
    expect(posicoesOab(normalizar('OAB/MG 1234567'), oab)).toHaveLength(0);
  });

  it('recorta a publicação entre números de processo e junta menções do mesmo trecho', () => {
    const paginas = [
      'DIÁRIO OFICIAL\nProcesso 0001234-56.2026.8.13.0001 — Intimação da parte autora. Adv.: Helena Andrade (OAB/MG 123.456).\n',
      'Processo 1234567-89.2026.8.13.0002 — Sem interesse.\nProcesso 7654321-00.2026.8.13.0003 — Fica intimado JOSÉ DA SILVA, adv. helena andrade, 123456/MG, para manifestar.',
    ];
    const r = localizar(paginas, [oab], [{ id: 'n1', nome: 'José da Silva' }]);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ pagina: 1, oabIds: ['oab1'], nomeIds: [] });
    expect(r[0]!.texto).toContain('0001234-56.2026.8.13.0001');
    expect(r[0]!.texto).not.toContain('Sem interesse');
    expect(r[1]).toMatchObject({ pagina: 2, oabIds: ['oab1'], nomeIds: ['n1'] });
    expect(r[1]!.texto.startsWith('Processo 7654321')).toBe(true);
  });

  it('lê o texto de cada página do PDF e acha a OAB', async () => {
    const paginas = await paginasDoPdf(pdfComTexto([
      ['DIARIO OFICIAL DE TESTE', 'Processo 0001234-56.2026.8.13.0001 (intimacao)', 'Adv.: Helena Andrade (OAB/MG 123.456)'],
      ['Pagina dois sem nada'],
    ]));
    expect(paginas).toHaveLength(2);
    expect(paginas[0]).toContain('OAB/MG 123.456');
    expect(localizar(paginas, [oab], [])).toHaveLength(1);
    await expect(paginasDoPdf(Buffer.from('<html>'))).rejects.toThrow(/não é um PDF/);
  });

  it('monta o endereço da edição pela data', () => {
    expect(urlDaEdicao('https://doe.exemplo/{AAAA}/{MM}/doe_{DDMMAAAA}.pdf', '2026-12-01')).toBe('https://doe.exemplo/2026/12/doe_01122026.pdf');
  });
});
