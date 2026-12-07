import { describe, expect, it } from 'vitest';
import { type Bloco, conferirBloco, ondeUsado, resolverBlocos } from '../src/modelos/blocos.js';

// Blocos reutilizáveis (backlog 430): mudar o endereço do escritório em um lugar vale em todos os
// modelos. Sem banco: só as regras.

const bloco = (nome: string, conteudo: string): Bloco => ({ nome, conteudo });

describe('resolução de blocos', () => {
  it('troca a citação pelo conteúdo cadastrado e diz qual bloco usou', () => {
    const r = resolverBlocos('Fecho.\n{{bloco.rodape}}', [bloco('rodape', 'Rua A, 10 — Belo Horizonte/MG')]);
    expect(r.texto).toBe('Fecho.\nRua A, 10 — Belo Horizonte/MG');
    expect(r.usados).toEqual(['rodape']);
    expect(r.erros).toEqual([]);
    expect(r.faltando).toEqual([]);
  });

  it('o mesmo bloco citado duas vezes entra uma só vez na lista de usados', () => {
    const r = resolverBlocos('{{bloco.rodape}} e {{bloco.rodape}}', [bloco('rodape', 'Rua A, 10')]);
    expect(r.texto).toBe('Rua A, 10 e Rua A, 10');
    expect(r.usados).toEqual(['rodape']);
  });

  it('aninhamento de três níveis resolve até o fim', () => {
    const r = resolverBlocos('{{bloco.fecho}}', [
      bloco('fecho', 'Nestes termos.\n{{bloco.assinatura}}'),
      bloco('assinatura', 'Advogado\n{{bloco.endereco}}'),
      bloco('endereco', 'Rua A, 10 — Belo Horizonte/MG'),
    ]);
    expect(r.texto).toBe('Nestes termos.\nAdvogado\nRua A, 10 — Belo Horizonte/MG');
    expect(r.usados).toEqual(['fecho', 'assinatura', 'endereco']);
    expect(r.erros).toEqual([]);
  });

  it('o mesmo bloco em dois ramos não é ciclo', () => {
    const r = resolverBlocos('{{bloco.a}} {{bloco.b}}', [
      bloco('a', 'A-{{bloco.comum}}'), bloco('b', 'B-{{bloco.comum}}'), bloco('comum', 'X'),
    ]);
    expect(r.texto).toBe('A-X B-X');
    expect(r.erros).toEqual([]);
  });
});

describe('ciclo é erro, não travamento', () => {
  it('dois blocos que se citam devolvem erro nomeando o ciclo, e o texto sai sem o bloco cicloso', () => {
    const r = resolverBlocos('{{bloco.a}}', [bloco('a', 'A[{{bloco.b}}]'), bloco('b', 'B[{{bloco.a}}]')]);
    expect(r.erros).toHaveLength(1);
    expect(r.erros[0]).toContain('Ciclo entre blocos: a → b → a');
    expect(r.texto).toBe('A[B[[[bloco não usado por ciclo: a]]]]');
  });

  it('bloco que cita a si mesmo para no primeiro nível', () => {
    const r = resolverBlocos('{{bloco.a}}', [bloco('a', 'A{{bloco.a}}')]);
    expect(r.erros[0]).toContain('Ciclo entre blocos: a → a');
    expect(r.texto).toBe('A[[bloco não usado por ciclo: a]]');
  });

  it('ciclo de três blocos também é detectado, com o caminho inteiro na mensagem', () => {
    const r = resolverBlocos('{{bloco.a}}', [
      bloco('a', 'A{{bloco.b}}'), bloco('b', 'B{{bloco.c}}'), bloco('c', 'C{{bloco.a}}'),
    ]);
    expect(r.erros[0]).toContain('a → b → c → a');
    expect(r.texto).toBe('ABC[[bloco não usado por ciclo: a]]');
    expect(r.usados).toEqual(['a', 'b', 'c']);
  });
});

describe('profundidade tem limite', () => {
  // Cadeia longa sem nenhum ciclo: é o caso que a detecção de ciclo não pega.
  const cadeia = (n: number) => Array.from({ length: n }, (_, i) =>
    bloco(`n${i}`, i + 1 < n ? `${i}-{{bloco.n${i + 1}}}` : `${i}`));

  it('cadeia dentro do limite resolve sem erro', () => {
    const r = resolverBlocos('{{bloco.n0}}', cadeia(10));
    expect(r.erros).toEqual([]);
    expect(r.texto).toBe('0-1-2-3-4-5-6-7-8-9');
  });

  it('passar do limite dá erro claro em vez de texto gigante', () => {
    const r = resolverBlocos('{{bloco.n0}}', cadeia(12));
    expect(r.erros).toHaveLength(1);
    expect(r.erros[0]).toContain('limite de 10 níveis');
    expect(r.texto).toContain('[[bloco não usado por aninhamento fundo: n10]]');
  });

  it('o limite pode ser apertado por quem chama', () => {
    const r = resolverBlocos('{{bloco.n0}}', cadeia(5), 2);
    expect(r.erros[0]).toContain('limite de 2 níveis');
    expect(r.texto).toBe('0-1-[[bloco não usado por aninhamento fundo: n2]]');
  });
});

describe('tamanho do texto expandido tem teto', () => {
  // O caso que a profundidade não pega: cada bloco cita o seguinte **duas vezes**, então o texto
  // dobra a cada nível. Dez níveis dentro do limite de profundidade são ~1024 cópias do último
  // bloco; com bloco de 20.000 caracteres isso passaria de 20 MB numa requisição só.
  const dobrando = (n: number, folha: string) => Array.from({ length: n }, (_, i) =>
    bloco(`n${i}`, i + 1 < n ? `{{bloco.n${i + 1}}}{{bloco.n${i + 1}}}` : folha));

  it('bloco citado duas vezes por nível para no teto de tamanho, com erro em português', () => {
    const r = resolverBlocos('{{bloco.n0}}', dobrando(10, 'x'.repeat(20_000)));
    expect(r.erros).toHaveLength(1);
    expect(r.erros[0]).toContain('passou de 200000 caracteres');
    expect(r.erros[0]).toContain('cada nível multiplica o texto');
    expect(r.texto).toContain('[[bloco não usado por texto grande demais:');
    // E o que sai fica perto do teto, em vez dos megabytes que a expansão inteira daria.
    expect(r.texto.length).toBeLessThan(300_000);
  });

  it('modelo realista com blocos cheios continua passando', () => {
    const r = resolverBlocos('{{bloco.fecho}}', [
      bloco('fecho', 'Nestes termos.{{bloco.rodape}}'), bloco('rodape', 'x'.repeat(20_000)),
    ]);
    expect(r.erros).toEqual([]);
    expect(r.texto).toHaveLength('Nestes termos.'.length + 20_000);
  });

  it('o teto pode ser apertado por quem chama', () => {
    const r = resolverBlocos('{{bloco.a}}', [bloco('a', '{{bloco.b}}{{bloco.b}}'), bloco('b', 'y'.repeat(100))], 10, 150);
    expect(r.erros).toHaveLength(1);
    expect(r.erros[0]).toContain('passou de 150 caracteres');
    expect(r.texto).toBe(`${'y'.repeat(100)}[[bloco não usado por texto grande demais: b]]`);
  });
});

describe('bloco que não existe não desaparece em silêncio', () => {
  it('entra em faltando e deixa marca visível no texto', () => {
    const r = resolverBlocos('Antes {{bloco.rodape}} depois', []);
    expect(r.faltando).toEqual(['rodape']);
    expect(r.texto).toBe('Antes [[bloco não encontrado: rodape]] depois');
    expect(r.usados).toEqual([]);
  });

  it('bloco faltante citado dentro de outro bloco também aparece', () => {
    const r = resolverBlocos('{{bloco.fecho}}', [bloco('fecho', 'Fecho {{bloco.endereco}}')]);
    expect(r.faltando).toEqual(['endereco']);
    expect(r.texto).toContain('[[bloco não encontrado: endereco]]');
  });

  it('faltantes vêm na ordem em que aparecem, sem repetir', () => {
    const r = resolverBlocos('{{bloco.b}} {{bloco.a}} {{bloco.b}}', []);
    expect(r.faltando).toEqual(['b', 'a']);
  });

  it('nome escrito errado vira erro explicado, não texto literal na peça', () => {
    const r = resolverBlocos('{{bloco.Rodape}}', [bloco('rodape', 'Rua A, 10')]);
    expect(r.erros[0]).toContain('não é um nome de bloco válido');
    expect(r.texto).toContain('[[bloco não encontrado: Rodape]]');
  });
});

describe('campos e condições ficam para o motor de preencher', () => {
  it('não toca em {{cliente.nome}} nem em {{#se ...}} do próprio modelo', () => {
    const modelo = '{{#se cliente.pessoa_juridica}}A{{#senao}}B{{/se}} {{cliente.nome}}';
    expect(resolverBlocos(modelo, []).texto).toBe(modelo);
  });

  it('campo e condição que vêm dentro do bloco chegam intactos ao texto final', () => {
    const r = resolverBlocos('{{bloco.qualificacao}}', [
      bloco('qualificacao', '{{cliente.nome}}{{#se !processo.numero}}, a ser distribuído{{/se}}'),
    ]);
    expect(r.texto).toBe('{{cliente.nome}}{{#se !processo.numero}}, a ser distribuído{{/se}}');
    expect(r.faltando).toEqual([]);
    expect(r.erros).toEqual([]);
  });
});

describe('onde cada bloco é usado', () => {
  const blocos = [bloco('rodape', 'Rua A, 10'), bloco('fecho', 'Nestes termos.{{bloco.rodape}}'), bloco('sobra', 'nada')];
  const modelos = [
    { id: 'm1', nome: 'Procuração', conteudo: 'Outorga {{bloco.fecho}}' },
    { id: 'm2', nome: 'Petição', conteudo: 'Fatos {{bloco.rodape}}' },
  ];

  it('conta o uso indireto: apagar o bloco citado só por outro bloco estraga a peça igual', () => {
    expect(ondeUsado(blocos, modelos).get('rodape')).toEqual([
      { id: 'm1', nome: 'Procuração' }, { id: 'm2', nome: 'Petição' },
    ]);
  });

  it('bloco sem uso aparece com lista vazia, para a tela poder liberar a exclusão', () => {
    expect(ondeUsado(blocos, modelos).get('sobra')).toEqual([]);
  });

  it('bloco usado por um só modelo lista apenas ele', () => {
    expect(ondeUsado(blocos, modelos).get('fecho')).toEqual([{ id: 'm1', nome: 'Procuração' }]);
  });
});

describe('conferência do bloco no cadastro', () => {
  it('nome e conteúdo em ordem passam sem erro', () => {
    expect(conferirBloco('rodape_escritorio', 'Rua A, 10')).toEqual([]);
  });

  it('nome fora da gramática do motor é recusado com exemplo do que fazer', () => {
    for (const ruim of ['Rodape', 'rodapé', 'rodape-escritorio', '1rodape', 'rodape escritorio']) {
      const erros = conferirBloco(ruim, 'Rua A, 10');
      expect(erros).toHaveLength(1);
      expect(erros[0]).toContain('rodape_escritorio');
    }
  });

  it('nome que colide com grupo de campo é recusado e sugere alternativa', () => {
    for (const reservado of ['cliente', 'processo', 'contrato', 'escritorio', 'data']) {
      const erros = conferirBloco(reservado, 'texto');
      expect(erros).toHaveLength(1);
      expect(erros[0]).toContain('reservado');
      expect(erros[0]).toContain(`${reservado}_padrao`);
    }
  });

  it('conteúdo vazio ou só espaço é recusado', () => {
    expect(conferirBloco('rodape', '')[0]).toContain('está vazio');
    expect(conferirBloco('rodape', '   \n ')[0]).toContain('está vazio');
  });

  it('conteúdo acima de 20.000 caracteres é recusado, com o tamanho e o limite na mensagem', () => {
    expect(conferirBloco('rodape', 'x'.repeat(20_000))).toEqual([]);
    const erros = conferirBloco('rodape', 'x'.repeat(20_001));
    expect(erros[0]).toContain('20001');
    expect(erros[0]).toContain('20000');
  });

  it('nome e conteúdo ruins ao mesmo tempo devolvem os dois problemas', () => {
    expect(conferirBloco('Rodape', '')).toHaveLength(2);
  });
});
