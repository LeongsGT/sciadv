// Dicionário dos campos da exportação para análise fora do SciAdv (backlog 447, amplia o 268).
//
// Quem recebe `processos.csv` para montar um painel não sabe o que é "fase", nem que `valor_pago`
// pode ser diferente de `valor`, nem que `situacao` em prazo e em tarefa usam palavras diferentes.
// Sem isso, a pessoa que analisa inventa o significado — e o painel que o escritório passa a usar
// para decidir fica errado de um jeito que ninguém percebe. Daí este arquivo: cada coluna de cada
// conjunto explicada na língua de quem vai ler, não na do banco.
//
// O teste `dicionario-bi.test.ts` compara estas listas com o cabeçalho real de cada CSV: coluna
// nova no conjunto sem explicação aqui derruba o teste, porque dicionário desatualizado engana
// mais do que dicionário nenhum.

import { celulaCsv, montarCsv } from '../csv.js';

export interface CampoBi {
  coluna: string;
  significa: string;
}

export const DICIONARIO_BI: Record<string, { descricao: string; campos: CampoBi[] }> = {
  processos: {
    descricao: 'Um processo da carteira do escritório por linha. Não inclui processo apenas monitorado.',
    campos: [
      { coluna: 'id', significa: 'Identificador do processo dentro do SciAdv. Use-o para ligar os outros arquivos a este.' },
      { coluna: 'numero', significa: 'Número único do processo (CNJ), com pontuação.' },
      { coluna: 'classe', significa: 'Classe processual como consta no tribunal (por exemplo, Procedimento Comum Cível).' },
      { coluna: 'assunto', significa: 'Assunto do processo como consta no tribunal.' },
      { coluna: 'area', significa: 'Área do direito atribuída pelo escritório (cível, trabalhista, tributária e assim por diante).' },
      { coluna: 'fase', significa: 'Fase em que o processo está: conhecimento, recursal, execução ou o que o escritório registrou.' },
      { coluna: 'situacao', significa: 'Situação no escritório: em andamento, suspenso, arquivado. Não é o resultado do processo.' },
      { coluna: 'vara', significa: 'Órgão julgador (vara, juizado, câmara) onde o processo tramita.' },
      { coluna: 'tribunal', significa: 'Sigla do tribunal (TJMG, TRT3 e assim por diante).' },
      { coluna: 'valor_causa', significa: 'Valor da causa em reais, como consta no processo. Não é o honorário.' },
      { coluna: 'risco', significa: 'Risco avaliado pelo escritório para fins de provisão: provável, possível ou remoto.' },
      { coluna: 'valor_provisionado', significa: 'Valor em reais que o escritório provisionou para este processo.' },
      { coluna: 'chance_exito', significa: 'Chance de êxito em percentual registrada por quem cuida do caso. É avaliação humana, não cálculo.' },
      { coluna: 'resultado', significa: 'Resultado do encerramento: procedente, parcialmente procedente, improcedente, acordo, extinto sem mérito, desistência ou outro. Vazio enquanto o processo não encerra. Atenção: procedente só é vitória quando o cliente está no polo ativo.' },
      { coluna: 'encerrado_em', significa: 'Data do encerramento. Vazio em processo em andamento.' },
      { coluna: 'responsavel', significa: 'Nome de quem responde pelo processo no escritório.' },
      { coluna: 'criado_em', significa: 'Quando o processo entrou no SciAdv. Não é a data de ajuizamento no tribunal.' },
      { coluna: 'ultima_movimentacao_em', significa: 'Data do andamento mais recente conhecido.' },
    ],
  },
  prazos: {
    descricao: 'Um prazo por linha, de qualquer processo do escritório.',
    campos: [
      { coluna: 'id', significa: 'Identificador do prazo.' },
      { coluna: 'processo_id', significa: 'Processo a que o prazo pertence: liga com a coluna id de processos.csv.' },
      { coluna: 'descricao', significa: 'O que precisa ser feito.' },
      { coluna: 'vencimento', significa: 'Data fatal do prazo, já contada em dias úteis quando é o caso.' },
      { coluna: 'situacao', significa: 'Situação do prazo: em aberto, cumprido, perdido ou cancelado.' },
      { coluna: 'responsavel', significa: 'Nome de quem responde pelo prazo.' },
      { coluna: 'baixado_em', significa: 'Quando o prazo foi dado por cumprido. Comparado com vencimento, diz se saiu no prazo.' },
      { coluna: 'criado_em', significa: 'Quando o prazo foi registrado no SciAdv.' },
    ],
  },
  tarefas: {
    descricao: 'Um item de trabalho interno por linha. Tarefa não é prazo: ela não tem data fatal de tribunal.',
    campos: [
      { coluna: 'id', significa: 'Identificador da tarefa.' },
      { coluna: 'processo_id', significa: 'Processo ligado à tarefa, quando houver. Vazio em tarefa administrativa.' },
      { coluna: 'titulo', significa: 'O que precisa ser feito.' },
      { coluna: 'situacao', significa: 'Situação da tarefa: a fazer, em andamento, concluída ou cancelada.' },
      { coluna: 'prioridade', significa: 'Prioridade registrada por quem criou a tarefa.' },
      { coluna: 'responsavel', significa: 'Nome de quem responde pela tarefa.' },
      { coluna: 'data_interna', significa: 'Data combinada dentro do escritório. É interna: passar dela não perde prazo nenhum.' },
      { coluna: 'concluida_em', significa: 'Quando a tarefa foi concluída. Vazio enquanto não concluir.' },
      { coluna: 'criado_em', significa: 'Quando a tarefa foi criada.' },
    ],
  },
  intimacoes: {
    descricao: 'Uma comunicação recebida por linha (Diário Eletrônico e portais).',
    campos: [
      { coluna: 'id', significa: 'Identificador da intimação.' },
      { coluna: 'processo_id', significa: 'Processo a que a intimação foi ligada. Vazio quando o processo não está na carteira.' },
      { coluna: 'numero', significa: 'Número do processo citado na comunicação, com pontuação.' },
      { coluna: 'orgao', significa: 'Órgão que publicou a comunicação.' },
      { coluna: 'tipo_comunicacao', significa: 'Tipo informado pela fonte (intimação, citação, despacho e assim por diante).' },
      { coluna: 'data_disponibilizacao', significa: 'Data em que a comunicação foi disponibilizada. A contagem do prazo parte dela, não da data em que o escritório leu.' },
      { coluna: 'situacao', significa: 'Situação na triagem: nova, triada, arquivada.' },
      { coluna: 'acao', significa: 'O que a equipe decidiu na triagem: criar prazo, ciência sem prazo, não é nosso, e assim por diante.' },
      { coluna: 'triada_em', significa: 'Quando alguém da equipe triou a comunicação. Vazio enquanto ninguém triou.' },
    ],
  },
  lancamentos: {
    descricao: 'Um lançamento financeiro por linha, de receita ou de despesa.',
    campos: [
      { coluna: 'id', significa: 'Identificador do lançamento.' },
      { coluna: 'natureza', significa: 'receita (entra) ou despesa (sai).' },
      { coluna: 'categoria', significa: 'Categoria usada pelo escritório (honorário contratual, êxito, custas, folha e assim por diante).' },
      { coluna: 'descricao', significa: 'Descrição livre do lançamento.' },
      { coluna: 'valor', significa: 'Valor combinado, em reais. É o que foi cobrado ou devido, e não necessariamente o que entrou.' },
      { coluna: 'vencimento', significa: 'Data de vencimento. Vencimento passado com pago_em vazio é inadimplência.' },
      { coluna: 'pago_em', significa: 'Data da baixa. Vazio quer dizer em aberto.' },
      { coluna: 'valor_pago', significa: 'Valor efetivamente pago, em reais. Pode diferir de valor por desconto, juros ou pagamento parcial — para somar caixa, use esta coluna.' },
      { coluna: 'forma_pagamento', significa: 'Como foi pago (Pix, boleto, transferência, dinheiro, cartão).' },
      { coluna: 'cliente', significa: 'Nome da pessoa ou empresa ligada ao lançamento, quando houver.' },
      { coluna: 'processo_id', significa: 'Processo ligado ao lançamento, quando houver: liga com a coluna id de processos.csv.' },
      { coluna: 'cancelado_em', significa: 'Quando o lançamento foi cancelado. Linha com esta data preenchida deve ficar fora de qualquer soma.' },
      { coluna: 'criado_em', significa: 'Quando o lançamento foi registrado.' },
    ],
  },
};

/** Avisos que valem para todos os arquivos, e que mudam a conta de quem analisa. */
export const AVISOS_BI = [
  'Todos os arquivos trazem apenas o escritório da chave usada, e apenas o que a pessoa dona da chave pode ver. Chave de quem não tem permissão de financeiro devolve lancamentos.csv vazio, e não um erro.',
  'Datas saem no formato ano-mês-dia. Horários estão no fuso configurado no escritório.',
  'Valores saem em reais com ponto decimal, sem símbolo de moeda e sem separador de milhar.',
  'Linha cancelada (cancelado_em preenchido) continua no arquivo de propósito, para a análise poder ver o que foi desfeito. Exclua-a das somas.',
  'Em processos.csv, "resultado" é do ponto de vista do tribunal. Para saber se o escritório ganhou, é preciso cruzar com o polo do cliente, que não está neste arquivo.',
  'Os arquivos são um retrato do momento do pedido. Duas exportações feitas em dias diferentes não fecham entre si.',
];

/** O mesmo dicionário em CSV, para quem abre tudo na planilha. */
export function dicionarioCsv(): string {
  const linhas: string[][] = [['conjunto', 'arquivo', 'coluna', 'significa']];
  for (const [nome, d] of Object.entries(DICIONARIO_BI)) {
    for (const campo of d.campos) linhas.push([nome, `${nome}.csv`, campo.coluna, campo.significa]);
  }
  for (const aviso of AVISOS_BI) linhas.push(['(todos)', '', '(aviso)', aviso]);
  return montarCsv(linhas.map((l) => l.map((v) => celulaCsv(v)).join(',')));
}
