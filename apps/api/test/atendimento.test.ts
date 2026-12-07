import { describe, expect, it } from 'vitest';
import {
  camposDoCorpo, conferirPublicidade, dentroDoHorario, escolherAtendente, localNoFuso, parametrosDoModelo,
  previaDoModelo, proximaRetomada, proximoAtendimento, scoreDoCaso, textoForaHorario,
} from '../src/atendimento/atendimento.js';

const FUSO = 'America/Sao_Paulo';
const HORARIO = { diasSemana: [1, 2, 3, 4, 5], horaInicio: '09:00', horaFim: '18:00' };

describe('horário de atendimento (backlog 306)', () => {
  it('sabe quando o escritório está atendendo, no fuso do escritório', () => {
    // 2026-12-07 é uma segunda-feira. 12:00 em Brasília = 15:00 UTC.
    expect(dentroDoHorario(HORARIO, new Date('2026-12-07T15:00:00Z'), FUSO)).toBe(true);
    expect(dentroDoHorario(HORARIO, new Date('2026-12-07T11:00:00Z'), FUSO)).toBe(false);  // 8h, antes de abrir
    expect(dentroDoHorario(HORARIO, new Date('2026-12-07T21:30:00Z'), FUSO)).toBe(false);  // 18:30, depois de fechar
    expect(dentroDoHorario(HORARIO, new Date('2026-12-06T15:00:00Z'), FUSO)).toBe(false);  // domingo
    // O mesmo instante, em fusos diferentes, dá respostas diferentes: 13:00 UTC é 10:00 em
    // Brasília (dentro) e 08:00 em Rio Branco (antes de abrir).
    expect(dentroDoHorario(HORARIO, new Date('2026-12-07T13:00:00Z'), FUSO)).toBe(true);
    expect(dentroDoHorario(HORARIO, new Date('2026-12-07T13:00:00Z'), 'America/Rio_Branco')).toBe(false);
  });

  it('plantão que vira a noite também conta', () => {
    const noturno = { diasSemana: [1, 2, 3, 4, 5], horaInicio: '22:00', horaFim: '06:00' };
    expect(dentroDoHorario(noturno, new Date('2026-12-08T02:00:00Z'), FUSO)).toBe(true);   // 23h de segunda
    expect(dentroDoHorario(noturno, new Date('2026-12-07T18:00:00Z'), FUSO)).toBe(false);  // 15h
  });

  it('diz quando volta a atender: hoje, amanhã ou na segunda', () => {
    expect(localNoFuso(new Date('2026-12-07T11:00:00Z'), FUSO)).toMatchObject({ diaSemana: 1, hora: '08:00', data: '2026-12-07' });
    expect(proximoAtendimento(HORARIO, new Date('2026-12-07T11:00:00Z'), FUSO)).toMatchObject({ emDias: 0, hora: '09:00' });
    expect(proximoAtendimento(HORARIO, new Date('2026-12-07T23:00:00Z'), FUSO)).toMatchObject({ emDias: 1, diaSemana: 2 });
    // Sábado de manhã: volta na segunda (2 dias).
    expect(proximoAtendimento(HORARIO, new Date('2026-12-12T13:00:00Z'), FUSO)).toMatchObject({ emDias: 2, diaSemana: 1 });
    expect(proximoAtendimento({ ...HORARIO, diasSemana: [] }, new Date(), FUSO)).toBeNull();
  });

  it('o texto fora do horário promete o que o escritório cumpre', () => {
    const t = textoForaHorario(HORARIO, new Date('2026-12-12T13:00:00Z'), FUSO, { escritorio: 'Silva Advocacia', proprio: 'Plantão: (31) 90000-0000.', linkAgenda: 'https://x.test/e/silva' });
    expect(t).toContain('Silva Advocacia');
    expect(t).toContain('na segunda a partir das 09:00');
    expect(t).toContain('Plantão: (31) 90000-0000.');
    expect(t).toContain('https://x.test/e/silva');
    const semExtras = textoForaHorario(HORARIO, new Date('2026-12-07T23:00:00Z'), FUSO, { escritorio: 'Silva', proprio: null });
    expect(semExtras).toContain('amanhã a partir das 09:00');
    expect(semExtras).not.toContain('marque um horário');
  });
});

describe('modelo aprovado da Meta (backlog 303)', () => {
  it('conta os campos do corpo e monta os parâmetros na ordem', () => {
    expect(camposDoCorpo('Olá {{1}}, o seu processo {{2}} teve novidade em {{3}}.')).toBe(3);
    expect(camposDoCorpo('Sem campo nenhum.')).toBe(0);
    const p = parametrosDoModelo(['cliente', 'processo', 'data'], { cliente: 'Marcos  Silva', processo: '0001-20', data: '07/12/2026' });
    expect(p).toEqual(['Marcos Silva', '0001-20', '07/12/2026']);
    expect(previaDoModelo('Olá {{1}}, processo {{2}} em {{3}}.', p)).toBe('Olá Marcos Silva, processo 0001-20 em 07/12/2026.');
  });

  it('campo vazio ou só com espaço é recusado antes de chegar na Meta', () => {
    expect(() => parametrosDoModelo(['cliente', 'texto'], { cliente: 'Ana', texto: '   ' })).toThrow(/campo "texto"/);
    expect(() => parametrosDoModelo(['livre', 'livre'], { livres: ['primeiro'] })).toThrow(/campo "livre"/);
  });

  it('quebra de linha e tabulação viram espaço (o WhatsApp recusa o modelo com elas)', () => {
    expect(parametrosDoModelo(['texto'], { texto: 'linha 1\nlinha\t2' })).toEqual(['linha 1 linha 2']);
  });
});

describe('rodízio de leads (backlog 310)', () => {
  const base = { ausente: false, areas: null as string[] | null };
  it('pega quem tem menos conversa aberta', () => {
    const r = escolherAtendente([
      { ...base, id: 'a', nome: 'Ana', abertos: 5 },
      { ...base, id: 'b', nome: 'Bruno', abertos: 1 },
      { ...base, id: 'c', nome: 'Carla', abertos: 3 },
    ], {});
    expect(r?.nome).toBe('Bruno');
  });

  it('empatando, gira a partir de quem recebeu o último', () => {
    const lista = [
      { ...base, id: 'a', nome: 'Ana', abertos: 2 },
      { ...base, id: 'b', nome: 'Bruno', abertos: 2 },
      { ...base, id: 'c', nome: 'Carla', abertos: 2 },
    ];
    expect(escolherAtendente(lista, { ultimoId: 'a' })?.id).toBe('b');
    expect(escolherAtendente(lista, { ultimoId: 'c' })?.id).toBe('a');
    expect(escolherAtendente(lista, {})?.id).toBe('a');
  });

  it('quem está fora não recebe, e a área é respeitada', () => {
    const lista = [
      { id: 'a', nome: 'Ana', areas: ['trabalhista'], ausente: false, abertos: 0 },
      { id: 'b', nome: 'Bruno', areas: null, ausente: true, abertos: 0 },
      { id: 'c', nome: 'Carla', areas: ['civel'], ausente: false, abertos: 9 },
    ];
    expect(escolherAtendente(lista, { area: 'civel' })?.nome).toBe('Carla');
    expect(escolherAtendente(lista, { area: 'criminal' })).toBeNull();
    expect(escolherAtendente([{ id: 'b', nome: 'Bruno', areas: null, ausente: true, abertos: 0 }], {})).toBeNull();
  });
});

describe('score do caso (backlog 312)', () => {
  it('sem histórico, fica no meio e avisa que a confiança é baixa', () => {
    const s = scoreDoCaso({ casos: 0, exitos: 0, honorarioMedio: null, mesesMedios: null }, { valorEstimado: null });
    expect(s.confianca).toBe('baixa');
    expect(s.nota).toBeGreaterThan(40);
    expect(s.nota).toBeLessThan(60);
    expect(s.pontos.map((p) => p.rotulo)).toEqual(['Êxito na área', 'Valor', 'Duração']);
    expect(s.pontos[0]!.valor).toContain('sem caso encerrado');
  });

  it('área com muito êxito e valor acima da média sobe a nota', () => {
    const bom = scoreDoCaso({ casos: 40, exitos: 36, honorarioMedio: 5000, mesesMedios: 14 }, { valorEstimado: 30_000 });
    const ruim = scoreDoCaso({ casos: 40, exitos: 6, honorarioMedio: 5000, mesesMedios: 50 }, { valorEstimado: 1500 });
    expect(bom.nota).toBeGreaterThan(ruim.nota + 30);
    expect(bom.confianca).toBe('alta');
    expect(bom.nota).toBeLessThanOrEqual(100);
    expect(ruim.nota).toBeGreaterThanOrEqual(0);
  });

  it('pouco histórico puxa a nota para o meio, mesmo com 100% de êxito', () => {
    const poucos = scoreDoCaso({ casos: 2, exitos: 2, honorarioMedio: 5000, mesesMedios: 12 }, { valorEstimado: 5000 });
    const muitos = scoreDoCaso({ casos: 40, exitos: 40, honorarioMedio: 5000, mesesMedios: 12 }, { valorEstimado: 5000 });
    expect(poucos.nota).toBeLessThan(muitos.nota);
    expect(poucos.confianca).toBe('baixa');
  });
});

describe('retomada do lead parado (backlog 314)', () => {
  it('anda pelos degraus da régua e acaba', () => {
    expect(proximaRetomada([2, 7, 30], 0, '2026-12-07')).toBe('2026-12-09');
    expect(proximaRetomada([2, 7, 30], 1, '2026-12-07')).toBe('2026-12-14');
    expect(proximaRetomada([2, 7, 30], 2, '2026-12-07')).toBe('2027-01-06');
    expect(proximaRetomada([2, 7, 30], 3, '2026-12-07')).toBeNull();
    expect(proximaRetomada([], 0, '2026-12-07')).toBeNull();
    expect(proximaRetomada([2], 0, 'data ruim')).toBeNull();
  });
});

describe('publicidade pelo Provimento 205/2021 (backlog 320)', () => {
  const regras = (t: string, exigeOab = false) => conferirPublicidade(t, { exigeOab }).map((p) => p.regra);

  it('pega promessa de resultado, preço e superlativo', () => {
    expect(regras('Garantimos a sua indenização!')).toContain('Promessa de resultado');
    expect(regras('Aposentadoria a partir de R$ 500, só hoje, promoção!')).toContain('Mercantilização');
    expect(regras('O melhor advogado da cidade, nº 1 em acordos')).toContain('Comparação e superlativo');
    expect(regras('Descubra quanto você tem a receber, clique aqui')).toContain('Captação de clientela');
    expect(regras('URGENTE! Corra, dinheiro fácil')).toContain('Sensacionalismo');
  });

  it('texto informativo e discreto passa, e a falta da OAB é apontada', () => {
    const certo = 'Atuação em direito previdenciário. Agende uma análise do seu caso. Silva Advocacia — OAB/MG 12.345.';
    expect(conferirPublicidade(certo)).toEqual([]);
    expect(regras('Atuação em direito de família. Agende uma conversa.', true)).toEqual(['Falta a identificação']);
  });

  it('acento e caixa não escapam da conferência, e o trecho sai do texto original', () => {
    const pontos = conferirPublicidade('Resultado GARANTIDO no seu processo. OAB/SP 1.234', { exigeOab: true });
    expect(pontos.map((p) => p.regra)).toEqual(['Promessa de resultado']);
    expect(pontos[0]!.trecho).toContain('GARANTIDO');
    expect(pontos[0]!.gravidade).toBe('impedimento');
    expect(regras('conseguimos para o cliente marcos uma vitória')).toContain('Caso concreto identificável');
  });
});
