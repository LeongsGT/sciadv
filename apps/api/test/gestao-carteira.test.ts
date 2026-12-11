import { describe, expect, it } from 'vitest';
import {
  chaveAdversario, type Confronto, desfechoDeProcesso, montarCarteiraAdversarios,
  montarRelatorioAnual, preverEntradaSemanal, simularCrescimento,
} from '../src/relatorios/gestao-carteira.js';

const confronto = (nome: string, desfecho: Confronto['desfecho'], extra: Partial<Confronto> = {}): Confronto => ({
  nome, processoId: `${nome}-${Math.random()}`, numeroCnj: '0000000-00.0000.0.00.0000',
  area: 'civel', classe: 'Procedimento Comum', desfecho, ...extra,
});

describe('adversário recorrente (442)', () => {
  it('junta o mesmo adversário escrito de jeitos diferentes pelo tribunal', () => {
    expect(chaveAdversario('BANCO X S.A.')).toBe(chaveAdversario('Banco X S/A'));
    expect(chaveAdversario('BANCO X SA')).toBe(chaveAdversario('banco x'));
    expect(chaveAdversario('Transportadora Y Ltda')).toBe(chaveAdversario('TRANSPORTADORA Y LTDA.'));
    // Adversários realmente diferentes continuam separados.
    expect(chaveAdversario('Banco X')).not.toBe(chaveAdversario('Banco Z'));
  });

  it('inverte procedente e improcedente quando o cliente é réu', () => {
    expect(desfechoDeProcesso('procedente', 'ativo')).toBe('favoravel');
    expect(desfechoDeProcesso('procedente', 'passivo')).toBe('desfavoravel');
    expect(desfechoDeProcesso('improcedente', 'passivo')).toBe('favoravel');
    expect(desfechoDeProcesso('parcialmente_procedente', 'ativo')).toBe('parcial');
    expect(desfechoDeProcesso('acordo', 'ativo')).toBe('acordo');
    expect(desfechoDeProcesso('extinto_sem_merito', 'ativo')).toBe('sem_julgamento');
    expect(desfechoDeProcesso(null, 'ativo')).toBe('em_andamento');
  });

  it('recusa taxa de êxito com poucos casos e a calcula quando há base', () => {
    const poucos = montarCarteiraAdversarios([
      confronto('Banco X', 'favoravel'), confronto('Banco X', 'desfavoravel'), confronto('Banco X', 'em_andamento'),
    ]);
    expect(poucos.adversarios[0]!.confrontos).toBe(3);
    expect(poucos.adversarios[0]!.temBase).toBe(false);
    expect(poucos.adversarios[0]!.exitoPct).toBeNull();
    expect(poucos.adversarios[0]!.aviso).toContain('mínimo de 5');

    const muitos = montarCarteiraAdversarios([
      confronto('Banco X', 'favoravel'), confronto('Banco X', 'favoravel'), confronto('Banco X', 'favoravel'),
      confronto('Banco X', 'parcial'), confronto('Banco X', 'desfavoravel'), confronto('Banco X', 'em_andamento'),
    ]);
    const a = muitos.adversarios[0]!;
    expect(a.temBase).toBe(true);
    expect(a.encerrados).toBe(5);
    expect(a.emAndamento).toBe(1);
    // 3 favoráveis + meio parcial em 5 julgados = 70%.
    expect(a.exitoPct).toBe(70);
  });

  it('deixa fora da taxa de êxito o que encerrou sem dizer quem ganhou', () => {
    const r = montarCarteiraAdversarios([
      confronto('Banco X', 'favoravel'), confronto('Banco X', 'favoravel'), confronto('Banco X', 'favoravel'),
      confronto('Banco X', 'favoravel'), confronto('Banco X', 'desfavoravel'),
      confronto('Banco X', 'sem_julgamento'), confronto('Banco X', 'sem_julgamento'),
    ]);
    const a = r.adversarios[0]!;
    expect(a.semJulgamento).toBe(2);
    expect(a.encerrados).toBe(7);
    expect(a.exitoPct).toBe(80); // 4 de 5 julgados, e não 4 de 7.
  });

  it('aponta em que classe o escritório se deu melhor contra o adversário', () => {
    const r = montarCarteiraAdversarios([
      ...Array.from({ length: 5 }, () => confronto('Banco X', 'favoravel', { classe: 'Revisional' })),
      ...Array.from({ length: 5 }, () => confronto('Banco X', 'desfavoravel', { classe: 'Busca e Apreensão' })),
    ]);
    const f = r.adversarios[0]!.oQueFuncionou!;
    expect(f.recorte).toBe('classe');
    expect(f.valor).toBe('Revisional');
    expect(f.exitoPct).toBe(100);
    expect(f.casos).toBe(5);
  });

  it('ordena pelo adversário mais enfrentado e conta processo, não parte', () => {
    const mesmoProcesso = { processoId: 'p1' };
    const r = montarCarteiraAdversarios([
      confronto('Banco X', 'favoravel', mesmoProcesso), confronto('Banco X', 'favoravel', mesmoProcesso),
      confronto('Seguradora Y', 'favoravel'), confronto('Seguradora Y', 'favoravel'), confronto('Seguradora Y', 'favoravel'),
    ]);
    expect(r.adversarios.map((a) => a.nome)).toEqual(['Seguradora Y', 'Banco X']);
    expect(r.adversarios[1]!.confrontos).toBe(1);
  });
});

describe('previsão de entrada de trabalho (444)', () => {
  const semana = (i: number, intimacoes: number, prazos: number) => ({ inicio: `2026-01-${String(i).padStart(2, '0')}`, intimacoes, prazos });

  it('recusa falar de semana típica com histórico curto', () => {
    const p = preverEntradaSemanal([semana(5, 10, 4), semana(12, 12, 5)], 3);
    expect(p.semanasObservadas).toBe(2);
    expect(p.previsoes.every((x) => x.temBase === false)).toBe(true);
    expect(p.previsoes[0]!.tipicaSemana).toBeNull();
    expect(p.porPessoa).toBeNull();
    expect(p.aviso).toContain('6 necessárias');
  });

  it('usa a mediana e os quartis, e não a média, com seis semanas ou mais', () => {
    // Uma semana de recesso (0) e uma de mutirão (100) não devem mover a semana típica.
    const p = preverEntradaSemanal([
      semana(5, 0, 2), semana(12, 20, 4), semana(19, 20, 4), semana(26, 20, 4), semana(2, 20, 4), semana(9, 100, 4),
    ], 4);
    const intim = p.previsoes.find((x) => x.tipo === 'intimacoes')!;
    expect(intim.temBase).toBe(true);
    expect(intim.tipicaSemana).toBe(20);
    expect(intim.menor).toBe(0);
    expect(intim.maior).toBe(100);
    // 20 intimações + 4 prazos numa semana típica, divididos por 4 pessoas.
    expect(p.porPessoa).toBe(6);
  });
});

describe('simulação de crescimento (445)', () => {
  const base = { processosAtivos: 100, prazosPorSemana: 20, pontosPorMes: 200, receitaMes: 50_000, despesaMes: 30_000, equipeAtiva: 4 };

  it('cresce a carga em proporção e devolve os dois cenários de caixa', () => {
    const s = simularCrescimento(base, 30);
    expect(s.crescimentoPct).toBe(30);
    expect(s.carga.find((l) => l.id === 'processos')!.simulado).toBe(130);
    expect(s.carga.find((l) => l.id === 'prazos')!.simulado).toBe(26);
    expect(s.caixa).toHaveLength(2);
    // Estrutura igual: receita cresce, despesa não.
    expect(s.caixa[0]!).toMatchObject({ receita: 65_000, despesa: 30_000, resultado: 35_000 });
    // Estrutura acompanhando: as duas crescem.
    expect(s.caixa[1]!).toMatchObject({ receita: 65_000, despesa: 39_000, resultado: 26_000 });
    expect(s.premissas.length).toBeGreaterThan(2);
  });

  it('diz quantas pessoas a carteira maior exigiria mantendo a carga de hoje', () => {
    const s = simularCrescimento(base, 50);
    // 20 prazos por semana em 4 pessoas = 5 por pessoa; 30 prazos pedem 6 pessoas.
    expect(s.pessoasNecessarias).toBe(6);
    expect(s.gargalo).toContain('6 pessoa(s)');
    expect(s.gargalo).toContain('2 além das 4');
  });

  it('não diz de quantas pessoas precisa quando não há carga medida', () => {
    const s = simularCrescimento({ ...base, prazosPorSemana: 0 }, 30);
    expect(s.pessoasNecessarias).toBeNull();
    expect(s.gargalo).toContain('não há carga medida');
    // Taxa fracionária não é arredondada para inteiro: hoje, simulado e diferença batem entre si.
    const comTaxa = simularCrescimento({ ...base, prazosPorSemana: 0.3 }, 30);
    const prazos = comTaxa.carga.find((l) => l.id === 'prazos')!;
    expect(prazos.hoje).toBe(0.3);
    expect(prazos.simulado).toBe(0.4);
    expect(prazos.diferenca).toBe(0.1);
  });

  it('não simula sem carteira e não inventa equipe', () => {
    const vazio = simularCrescimento({ ...base, processosAtivos: 0 }, 30);
    expect(vazio.temBase).toBe(false);
    expect(vazio.gargalo).toContain('Sem carteira ativa');

    const semEquipe = simularCrescimento({ ...base, equipeAtiva: 0 }, 30);
    expect(semEquipe.pessoasNecessarias).toBeNull();
    expect(semEquipe.gargalo).toContain('Sem equipe ativa');
  });
});

describe('relatório anual para a reunião de sócios (448)', () => {
  const mes = (m: number, receita: number, despesa: number) => ({ mes: m, entradas: 2, encerrados: 1, receita, despesa });
  const dados = {
    ano: 2025,
    meses: Array.from({ length: 12 }, (_, i) => mes(i + 1, 10_000 + i * 100, 8_000)),
    carteiraNoFim: 120, prazosCumpridos: 200, prazosNoPrazo: 190, intimacoesTriadas: 800, pontos: 1500,
    porArea: [{ area: 'civel', processos: 80 }, { area: 'trabalhista', processos: 20 }],
    porResultado: [{ resultado: 'procedente', processos: 7 }],
    inadimplenciaNoFim: 2500, mesesFechados: 12,
  };

  it('soma o ano, acha o melhor e o pior mês e monta o texto da ata', () => {
    const r = montarRelatorioAnual(dados);
    expect(r.anoCompleto).toBe(true);
    expect(r.totais.entradas).toBe(24);
    expect(r.totais.encerrados).toBe(12);
    expect(r.totais.receita).toBe(126_600);
    expect(r.totais.despesa).toBe(96_000);
    expect(r.totais.resultado).toBe(30_600);
    expect(r.totais.prazosNoPrazoPct).toBe(95);
    expect(r.melhorMes!.nome).toBe('dezembro');
    expect(r.piorMes!.nome).toBe('janeiro');
    expect(r.porArea[0]).toMatchObject({ area: 'civel', participacaoPct: 80 });
    expect(r.texto.join(' ')).toContain('doze meses fechados');
    expect(r.texto.join(' ')).toContain('120 processo(s) ativo(s)');
  });

  it('avisa quando o ano está em curso, em vez de apresentar o período como ano fechado', () => {
    const r = montarRelatorioAnual({ ...dados, ano: 2026, meses: dados.meses.slice(0, 3), mesesFechados: 3 });
    expect(r.anoCompleto).toBe(false);
    expect(r.texto[0]).toContain('3 mês(es) fechado(s)');
    expect(r.totais.receita).toBe(30_300);
  });

  it('não inventa percentual nem concentração quando não há dado', () => {
    const r = montarRelatorioAnual({
      ...dados, prazosCumpridos: 0, prazosNoPrazo: 0, porArea: [], inadimplenciaNoFim: 0, intimacoesTriadas: 0,
      meses: Array.from({ length: 12 }, (_, i) => mes(i + 1, 0, 0)),
    });
    expect(r.totais.prazosNoPrazoPct).toBeNull();
    expect(r.melhorMes).toBeNull();
    const texto = r.texto.join(' ');
    expect(texto).toContain('não há percentual de cumprimento a informar');
    expect(texto).toContain('não têm área do direito preenchida');
    expect(texto).toContain('Não havia receita vencida');
  });
});
