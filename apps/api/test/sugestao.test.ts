import { describe, expect, it } from 'vitest';
import { sugerirAudiencia, sugerirPrazo } from '../src/intimacoes/sugestao.js';

const civel = { trabalhista: false, juizado: false };
const trab = { trabalhista: true, juizado: false };
const jec = { trabalhista: false, juizado: true };

describe('sugestão de prazo pelo teor', () => {
  it.each([
    ['Intime-se a parte autora para, no prazo de 15 (quinze) dias, apresentar réplica à contestação.', civel, 'replica', 15],
    ['Cite-se o réu para apresentar contestação no prazo legal.', civel, 'contestacao', null],
    ['Ficam as partes intimadas da sentença: JULGO IMPROCEDENTES os pedidos.', civel, 'apelacao', null],
    ['Ficam as partes intimadas da sentença: julgo procedente o pedido.', trab, 'recurso_ordinario_trab', null],
    ['Sentença: julgo parcialmente procedente.', jec, 'recurso_inominado', null],
    ['Intime-se o recorrido para apresentar contrarrazões ao recurso ordinário, em 8 dias.', trab, 'contrarrazoes_ro', 8],
    ['Opostos embargos de declaração, vista à parte contrária por cinco dias.', civel, 'embargos_declaracao', 5],
    ['Intime-se o executado para pagar o débito, nos termos do art. 523 do CPC, no prazo de 15 dias.', civel, 'pagamento_voluntario', 15],
    ['Digam as partes, em 10 (dez) dias, se há interesse na produção de provas.', civel, 'manifestacao', 10],
    ['Prazo de 30 dias corridos para cumprimento da obrigação.', civel, 'manifestacao', 30],
  ])('%s', (teor, ctx, tipo, dias) => {
    const s = sugerirPrazo(teor, ctx);
    expect(s?.tipoCodigo).toBe(tipo);
    expect(s?.quantidade).toBe(dias);
  });

  it('dias corridos e texto sem prazo', () => {
    expect(sugerirPrazo('Prazo de 30 dias corridos para cumprimento.', civel)?.unidade).toBe('dias_corridos');
    expect(sugerirPrazo('Juntada de petição. Conclusos.', civel)).toBeNull();
  });
});

describe('sugestão de audiência pelo teor', () => {
  it('data numérica com hora e videoconferência', () => {
    expect(sugerirAudiencia('Designo audiência de conciliação para o dia 15/12/2026, às 14h30, por videoconferência (link nos autos).'))
      .toMatchObject({ data: '2026-12-15', hora: '14:30', titulo: 'Audiência de conciliação', virtual: true });
  });
  it('data por extenso', () => {
    expect(sugerirAudiencia('Fica designada audiência de instrução e julgamento para 3 de março de 2027, às 9 horas, na sala 2.'))
      .toMatchObject({ data: '2027-03-03', hora: '09:00', titulo: 'Audiência de instrução e julgamento', virtual: false });
  });
  it('audiência una trabalhista com hora em 13:00', () => {
    expect(sugerirAudiencia('Audiência UNA designada: 20/01/2027 13:00. Comparecimento obrigatório das partes.'))
      .toMatchObject({ data: '2027-01-20', hora: '13:00', titulo: 'Audiência una' });
  });
  it('sem audiência ou com data inválida', () => {
    expect(sugerirAudiencia('Intime-se para manifestação em 5 dias.')).toBeNull();
    expect(sugerirAudiencia('Audiência marcada para 31/02/2027.')).toBeNull();
  });
});
