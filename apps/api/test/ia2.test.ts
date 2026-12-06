import { describe, expect, it } from 'vitest';
import { catalogoEmTexto, CONSULTAS, fontesDas, lerEscolha, linhasEmTexto, valoresDa, consultaPorNome } from '../src/ia/copiloto.js';
import { conferirTeto, custoCentavos, ehRecurso, escolherModelo, emReais, RECURSOS } from '../src/ia/custo.js';
import { bate, casa, conferirRegra, regraEmPalavras } from '../src/ia/regras.js';
import { LIMITES_IA } from '../src/ia/limites.js';

// IA que trabalha (backlog 321 a 340): a lógica que não depende do banco.

describe('copiloto: escolha da consulta (backlog 321 e 325)', () => {
  it('o catálogo esconde o financeiro de quem não o vê', () => {
    expect(catalogoEmTexto(true)).toContain('a_receber');
    expect(catalogoEmTexto(false)).not.toContain('a_receber');
    expect(catalogoEmTexto(false)).toContain('prazos_que_vencem');
  });

  it('lê a escolha da IA e completa os argumentos que faltam', () => {
    expect(lerEscolha('{"consulta": "prazos_que_vencem", "argumentos": {"dias": 15}}', false))
      .toEqual({ consulta: 'prazos_que_vencem', argumentos: { dias: 15 } });
    // Sem argumento, vale o padrão da consulta.
    expect(lerEscolha('{"consulta": "prazos_que_vencem"}', false)).toEqual({ consulta: 'prazos_que_vencem', argumentos: { dias: 7 } });
    // A IA às vezes escreve em volta do JSON.
    expect(lerEscolha('Claro! {"consulta": "processos_parados", "argumentos": {"dias": 90}} espero ter ajudado', false))
      .toEqual({ consulta: 'processos_parados', argumentos: { dias: 90 } });
  });

  it('recusa consulta que não existe, financeiro sem permissão e argumento fora do limite', () => {
    expect(lerEscolha('{"consulta": "apagar_tudo"}', true)).toBeNull();
    expect(lerEscolha('{"consulta": "select * from app.prazos"}', true)).toBeNull();
    expect(lerEscolha('{"consulta": "a_receber"}', false)).toBeNull();
    expect(lerEscolha('{"consulta": "a_receber"}', true)).toEqual({ consulta: 'a_receber', argumentos: {} });
    expect(lerEscolha('{"consulta": null}', true)).toBeNull();
    expect(lerEscolha('não entendi a pergunta', true)).toBeNull();
    // 9999 dias vira o teto de 365; texto vazio invalida a consulta que depende dele.
    expect(lerEscolha('{"consulta": "processos_parados", "argumentos": {"dias": 9999}}', false)!.argumentos.dias).toBe(365);
    expect(lerEscolha('{"consulta": "processos_parados", "argumentos": {"dias": -5}}', false)!.argumentos.dias).toBe(0);
    expect(lerEscolha('{"consulta": "processo_pelo_numero", "argumentos": {}}', false)).toBeNull();
  });

  it('nenhuma consulta do catálogo escreve no banco', () => {
    for (const c of CONSULTAS) {
      expect(c.sql.toLowerCase(), c.nome).not.toMatch(/\b(insert|update|delete|drop|alter|grant|truncate|create)\b/);
      expect(c.sql.toLowerCase(), c.nome).toMatch(/^\s*(select|with)\b/);
      // Cada $n da consulta tem um argumento, e vice-versa.
      const usados = new Set([...c.sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
      expect(usados.size, c.nome).toBe(c.args.length);
      expect(valoresDa(c, {}).length, c.nome).toBe(c.args.length);
    }
  });

  it('as fontes saem das linhas, com o rótulo que a pessoa reconhece', () => {
    const c = consultaPorNome('prazos_que_vencem')!;
    const fontes = fontesDas(c, [{ id: 'p1', processo: '0001-20', processo_id: 'x' }, { id: 'p2', processo: '0002-20' }]);
    expect(fontes).toEqual([{ tipo: 'prazo', id: 'p1', rotulo: '0001-20' }, { tipo: 'prazo', id: 'p2', rotulo: '0002-20' }]);
    // A consulta que mistura tipos (minha semana) usa o tipo da própria linha.
    const semana = consultaPorNome('minha_semana')!;
    expect(fontesDas(semana, [{ tipo: 'tarefa', id: 't1', titulo: 'Fazer' }])).toEqual([{ tipo: 'tarefa', id: 't1', rotulo: 'Fazer' }]);
    expect(fontesDas(consultaPorNome('carteira_por_pessoa')!, [{ pessoa: 'Ana' }])).toEqual([]);
  });

  it('as linhas que vão para a IA não levam ids', () => {
    const texto = linhasEmTexto([{ id: 'segredo-uuid', processo_id: 'outro', processo: '0001-20', dias: 3 }]);
    expect(texto).not.toContain('segredo-uuid');
    expect(texto).toContain('processo | dias');
    expect(texto).toContain('0001-20 | 3');
    expect(linhasEmTexto([])).toContain('nenhuma linha');
  });
});

describe('custo e modelo por tarefa (backlog 322 e 324)', () => {
  it('cada uso tem modelo padrão, e o escritório pode trocar', () => {
    expect(ehRecurso('copiloto')).toBe(true);
    expect(ehRecurso('inventado')).toBe(false);
    expect(escolherModelo('classificacao', [], { base_url: null, modelo_local: null }))
      .toEqual({ modelo: RECURSOS.classificacao.modelo, esforco: 'low', local: false });
    expect(escolherModelo('classificacao', [{ recurso: 'classificacao', modelo: 'outro-modelo', esforco: 'high' }], { base_url: null, modelo_local: null }))
      .toEqual({ modelo: 'outro-modelo', esforco: 'high', local: false });
  });

  it('com a IA de casa ligada, o padrão passa a ser o modelo do escritório', () => {
    const local = { base_url: 'http://127.0.0.1:11434', modelo_local: 'modelo-da-casa' };
    expect(escolherModelo('resumo_processo', [], local)).toEqual({ modelo: 'modelo-da-casa', esforco: 'medium', local: true });
    // A escolha explícita manda, e só é "local" quando aponta para o modelo de casa.
    expect(escolherModelo('resumo_processo', [{ recurso: 'resumo_processo', modelo: 'modelo-da-casa', esforco: 'low' }], local).local).toBe(true);
    expect(escolherModelo('resumo_processo', [{ recurso: 'resumo_processo', modelo: 'claude-opus-5-5', esforco: 'low' }], local).local).toBe(false);
  });

  it('sem preço cadastrado, o custo é null em vez de um número inventado', () => {
    expect(custoCentavos('claude-opus-5-5', { entrada: 1000, saida: 500 }, [])).toBeNull();
    const precos = [{ modelo: 'm1', entrada_centavos_mi: '150', saida_centavos_mi: '750' }];
    // 1 milhão de tokens de entrada = 150 centavos; 1 milhão de saída = 750.
    expect(custoCentavos('m1', { entrada: 1_000_000, saida: 1_000_000 }, precos)).toBe(900);
    expect(custoCentavos('m1', { entrada: 10_000, saida: 2_000 }, precos)).toBeCloseTo(3, 3);
    expect(custoCentavos('m2', { entrada: 10_000, saida: 0 }, precos)).toBeNull();
    expect(emReais(1234)).toBe(12.34);
  });

  it('o teto do mês corta antes de gastar e avisa quando está perto', () => {
    expect(conferirTeto({ teto_mes_centavos: null, gasto_centavos: 999_999 })).toEqual({ pode: true, aviso: null });
    expect(conferirTeto({ teto_mes_centavos: 10_000, gasto_centavos: 5_000 })).toEqual({ pode: true, aviso: null });
    const perto = conferirTeto({ teto_mes_centavos: 10_000, gasto_centavos: 8_500 });
    expect(perto.pode).toBe(true);
    expect(perto.aviso).toContain('85%');
    const estourou = conferirTeto({ teto_mes_centavos: 10_000, gasto_centavos: 10_000 });
    expect(estourou.pode).toBe(false);
    expect(estourou.aviso).toContain('R$ 100.00');
  });
});

describe('regras do escritório (backlog 326 e 327)', () => {
  const fato = { classificacao: 'sentenca', tipo: 'Intimação', teor: 'Fica a parte intimada da SENTENÇA de procedência', area: 'trabalhista', dias: 5 };

  it('compara texto sem acento e sem caixa, e número como número', () => {
    expect(bate({ campo: 'classificacao', operador: 'igual', valor: 'Sentença' }, fato)).toBe(true);
    expect(bate({ campo: 'teor', operador: 'contem', valor: 'sentenca' }, fato)).toBe(true);
    expect(bate({ campo: 'teor', operador: 'nao_contem', valor: 'acordao' }, fato)).toBe(true);
    expect(bate({ campo: 'dias', operador: 'menor', valor: '10' }, fato)).toBe(true);
    expect(bate({ campo: 'dias', operador: 'maior', valor: '10' }, fato)).toBe(false);
    expect(bate({ campo: 'area', operador: 'diferente', valor: 'civel' }, fato)).toBe(true);
    // Campo que não existe no fato não casa (e não quebra).
    expect(bate({ campo: 'inexistente', operador: 'igual', valor: 'x' }, fato)).toBe(false);
    expect(bate({ campo: 'dias', operador: 'maior', valor: 'muitos' }, fato)).toBe(false);
  });

  it('todas as condições precisam bater', () => {
    expect(casa([], fato)).toBe(true);
    expect(casa([{ campo: 'classificacao', operador: 'igual', valor: 'sentenca' }, { campo: 'area', operador: 'igual', valor: 'trabalhista' }], fato)).toBe(true);
    expect(casa([{ campo: 'classificacao', operador: 'igual', valor: 'sentenca' }, { campo: 'area', operador: 'igual', valor: 'civel' }], fato)).toBe(false);
  });

  it('a conferência recusa regra sem ação, com campo de outro gatilho e com ação que não cabe', () => {
    expect(conferirRegra({ gatilho: 'intimacao_nova', condicoes: [], acoes: [] })).toContain('A regra precisa de pelo menos uma ação.');
    expect(conferirRegra({ gatilho: 'inventado', condicoes: [], acoes: [{ tipo: 'etiquetar', etiqueta: 'x' }] })).toContain('Escolha um gatilho da lista.');
    expect(conferirRegra({
      gatilho: 'cliente_novo', condicoes: [], acoes: [{ tipo: 'etiquetar', etiqueta: 'urgente' }],
    })).toContain('Etiquetar e mudar o responsável só valem para gatilhos de processo.');
    expect(conferirRegra({
      gatilho: 'intimacao_nova', condicoes: [{ campo: 'fase', operador: 'igual', valor: 'x' }], acoes: [{ tipo: 'etiquetar', etiqueta: 'a' }],
    })).toContain('A condição 1 usa um campo que este gatilho não tem.');
    expect(conferirRegra({
      gatilho: 'intimacao_nova', condicoes: [{ campo: 'teor', operador: 'contem', valor: '' }], acoes: [{ tipo: 'etiquetar', etiqueta: 'a' }],
    })).toContain('A condição 1 está sem valor.');
    expect(conferirRegra({
      gatilho: 'intimacao_nova', condicoes: [], acoes: [{ tipo: 'criar_tarefa', titulo: 'Ligar', dias: 900 }],
    })).toContain('Os dias da ação 1 precisam ser de 0 a 365.');
    expect(conferirRegra({
      gatilho: 'intimacao_nova', condicoes: [], acoes: [{ tipo: 'mudar_responsavel', usuarioId: 'não-é-uuid' }],
    })).toContain('A ação 1 (mudar responsável) precisa de uma pessoa.');
  });

  it('a regra válida passa e vira uma frase que a pessoa entende', () => {
    const regra = {
      gatilho: 'intimacao_nova' as const,
      condicoes: [{ campo: 'classificacao', operador: 'igual' as const, valor: 'sentenca' }],
      acoes: [{ tipo: 'criar_tarefa' as const, titulo: 'Analisar recurso', dias: 3 }, { tipo: 'avisar' as const, quem: 'responsavel' as const, titulo: 'Saiu sentença' }],
    };
    expect(conferirRegra(regra)).toEqual([]);
    expect(regraEmPalavras(regra.gatilho, regra.condicoes, regra.acoes))
      .toBe('Quando chegou uma intimação e classificacao é "sentenca", criar a tarefa "Analisar recurso" para daqui a 3 dia(s), avisar o responsável.');
  });
});

describe('o que a IA não pode fazer (backlog 338)', () => {
  it('a lista é específica e diz onde a trava está', () => {
    expect(LIMITES_IA.length).toBeGreaterThanOrEqual(6);
    for (const l of LIMITES_IA) {
      expect(l.o_que.length).toBeGreaterThan(10);
      expect(l.porque.length).toBeGreaterThan(20);
      expect(l.onde.length).toBeGreaterThan(20);
    }
    expect(LIMITES_IA.map((l) => l.o_que).join(' ')).toMatch(/prazo/i);
    expect(LIMITES_IA.map((l) => l.o_que).join(' ')).toMatch(/assina/i);
  });
});
