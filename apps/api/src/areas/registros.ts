// Catálogo dos registros das áreas (backlog 373 a 383). Funções puras: descrevem cada registro, o
// que cada campo aceita e como a lista é ordenada. O controlador só executa o que está aqui.
//
// Por que um catálogo e não dez controladores: as dez áreas pedem a mesma coisa — cadastrar,
// listar, alterar, apagar e avisar do vencimento. O que muda são os campos. Escrito assim, cada
// campo novo é uma linha, e a validação, a RLS e a auditoria valem para todos do mesmo jeito.

export type Tipo = 'texto' | 'texto_longo' | 'numero' | 'dinheiro' | 'inteiro' | 'data' | 'booleano' | 'uuid' | 'enum' | 'jsonb' | 'lista';

export interface Campo {
  nome: string;
  tipo: Tipo;
  obrigatorio?: boolean;
  max?: number;            // texto: caracteres; número: valor
  min?: number;
  opcoes?: readonly string[];
  rotulo: string;
}

export interface Registro {
  chave: string;
  tabela: string;
  titulo: string;
  /** Uma linha dizendo o que este registro resolve: vai no topo da tela. */
  paraQue: string;
  campos: Campo[];
  ordem: string;
  /** Campo de data que vence, para o aviso automático. */
  vencimento?: { campo: string; aviso: string; quitado?: string };
  /** Só quem vê o financeiro entra (a RLS também barra; aqui é para a tela não oferecer). */
  financeiro?: boolean;
  /** Coluna que liga o registro ao seu dono (vínculo → CNIS, pagamento → obrigação). */
  pai?: { campo: string; registro: string };
}

const t = (nome: string, rotulo: string, max = 200, obrigatorio = false): Campo => ({ nome, tipo: 'texto', rotulo, max, obrigatorio });
const tl = (nome: string, rotulo: string, max = 2000): Campo => ({ nome, tipo: 'texto_longo', rotulo, max });
const d = (nome: string, rotulo: string, obrigatorio = false): Campo => ({ nome, tipo: 'data', rotulo, obrigatorio });
const m = (nome: string, rotulo: string, obrigatorio = false): Campo => ({ nome, tipo: 'dinheiro', rotulo, obrigatorio, max: 999_999_999 });
const e = (nome: string, rotulo: string, opcoes: readonly string[], obrigatorio = true): Campo => ({ nome, tipo: 'enum', rotulo, opcoes, obrigatorio });
const b = (nome: string, rotulo: string): Campo => ({ nome, tipo: 'booleano', rotulo });
const ref = (nome: string, rotulo: string): Campo => ({ nome, tipo: 'uuid', rotulo });

export const REGISTROS: Registro[] = [
  {
    chave: 'cnis', tabela: 'cnis', titulo: 'CNIS do segurado',
    paraQue: 'Os dados do segurado para a contagem de tempo, a carência e a simulação do benefício. Os vínculos entram um a um ou vêm do extrato.',
    ordem: 'criado_em desc',
    campos: [
      { ...ref('pessoa_id', 'Cliente'), obrigatorio: true }, ref('processo_id', 'Processo'),
      d('nascimento', 'Nascimento', true),
      e('sexo', 'Sexo', ['f', 'm']),
      e('especie', 'Espécie pretendida', ['idade', 'contribuicao', 'professor', 'especial', 'rural', 'invalidez']),
      d('dib', 'DIB (se já existe benefício)'), tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'cnis-vinculos', tabela: 'cnis_vinculos', titulo: 'Vínculos do CNIS',
    paraQue: 'Cada período de contribuição: empregador, início, fim, tipo e os salários mês a mês para a RMI.',
    ordem: 'inicio', pai: { campo: 'cnis_id', registro: 'cnis' },
    campos: [
      { ...ref('cnis_id', 'CNIS'), obrigatorio: true },
      t('empregador', 'Empregador', 200, true),
      d('inicio', 'Início', true), d('fim', 'Fim (vazio = em curso)'),
      e('tipo', 'Tipo', ['empregado', 'contribuinte_individual', 'facultativo', 'rural', 'especial', 'militar', 'servidor']),
      { nome: 'especial_fator', tipo: 'numero', rotulo: 'Fator de conversão (1,2 ou 1,4)', min: 1, max: 2 },
      b('conta_carencia', 'Conta para a carência'),
      { nome: 'remuneracoes', tipo: 'jsonb', rotulo: 'Salários por mês' },
    ],
  },
  {
    chave: 'alimentos', tabela: 'alimentos', titulo: 'Alimentos',
    paraQue: 'A obrigação: percentual do rendimento, salários mínimos ou valor fixo, com o dia do vencimento. Dela saem o débito e a revisão.',
    ordem: 'ativo desc, desde desc',
    campos: [
      ref('processo_id', 'Processo'), ref('devedor_id', 'Devedor'), ref('credor_id', 'Credor'),
      t('descricao', 'Descrição', 200, true),
      e('papel', 'Atuamos para', ['credor', 'devedor'], false),
      e('base', 'Base', ['percentual_rendimento', 'salarios_minimos', 'valor_fixo']),
      { nome: 'percentual', tipo: 'numero', rotulo: 'Percentual do rendimento', min: 0, max: 100 },
      { nome: 'salarios', tipo: 'numero', rotulo: 'Salários mínimos', min: 0, max: 50 },
      m('valor_fixo', 'Valor fixo'),
      { nome: 'dia_vencimento', tipo: 'inteiro', rotulo: 'Dia do vencimento', min: 1, max: 31 },
      d('desde', 'Desde', true), d('ate', 'Até'), b('ativo', 'Ativa'), tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'alimentos-pagamentos', tabela: 'alimentos_pagamentos', titulo: 'Pagamentos de alimentos',
    paraQue: 'O que foi devido e o que foi pago em cada mês. É daqui que sai o débito do pedido de prisão.',
    ordem: 'mes desc', pai: { campo: 'alimentos_id', registro: 'alimentos' },
    campos: [
      { ...ref('alimentos_id', 'Obrigação'), obrigatorio: true },
      { nome: 'mes', tipo: 'data', rotulo: 'Mês (dia 1)', obrigatorio: true },
      m('devido', 'Devido', true), m('pago', 'Pago'), d('pago_em', 'Pago em'),
      tl('observacao', 'Observação', 500),
    ],
  },
  {
    chave: 'execucoes-penais', tabela: 'execucoes_penais', titulo: 'Execução penal',
    paraQue: 'A pena, o regime e as circunstâncias que mudam a fração da progressão. Daqui sai o atestado de pena com as datas.',
    ordem: 'inicio desc',
    campos: [
      ref('processo_id', 'Processo'), ref('pessoa_id', 'Cliente'),
      t('nome', 'Nome', 200, true),
      { nome: 'pena_dias', tipo: 'inteiro', rotulo: 'Pena em dias', min: 1, max: 50000, obrigatorio: true },
      d('inicio', 'Início do cumprimento', true),
      e('regime_inicial', 'Regime inicial', ['fechado', 'semiaberto', 'aberto']),
      b('primario', 'Primário'), b('violencia', 'Com violência ou grave ameaça'),
      b('hediondo', 'Hediondo ou equiparado'), b('reincidente_especifico', 'Reincidente específico em hediondo'),
      tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'penal-eventos', tabela: 'penal_eventos', titulo: 'Eventos da execução',
    paraQue: 'Detração, remição por trabalho ou estudo, falta grave e condenação somada. Cada um muda as datas do atestado.',
    ordem: 'data desc', pai: { campo: 'execucao_id', registro: 'execucoes-penais' },
    campos: [
      { ...ref('execucao_id', 'Execução'), obrigatorio: true },
      e('tipo', 'Tipo', ['detracao', 'remicao_trabalho', 'remicao_estudo', 'falta_grave', 'nova_condenacao', 'progressao', 'livramento']),
      d('data', 'Data', true),
      { nome: 'quantidade', tipo: 'inteiro', rotulo: 'Dias (ou horas, no estudo)', min: 0, max: 50000 },
      tl('descricao', 'Descrição', 500),
    ],
  },
  {
    chave: 'prisoes', tabela: 'prisoes', titulo: 'Prisões e custódia',
    paraQue: 'Flagrante, preventiva e temporária com os prazos que correm em horas — o que o plantão precisa ver no sábado.',
    ordem: 'preso_em desc',
    campos: [
      ref('processo_id', 'Processo'), ref('pessoa_id', 'Cliente'),
      t('nome', 'Nome', 200, true),
      e('tipo', 'Tipo', ['flagrante', 'preventiva', 'temporaria', 'definitiva']),
      { nome: 'preso_em', tipo: 'texto', rotulo: 'Preso em (data e hora)', max: 40, obrigatorio: true },
      t('local', 'Local', 200),
      { nome: 'custodia_em', tipo: 'texto', rotulo: 'Custódia realizada em', max: 40 },
      { nome: 'relaxada_em', tipo: 'texto', rotulo: 'Liberdade em', max: 40 },
      d('prazo_ate', 'Prazo anotado'), tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'audiencias-una', tabela: 'audiencias_una', titulo: 'Audiência una',
    paraQue: 'A audiência do trabalhista com a proposta nossa, a deles e o teto autorizado pelo cliente — e o acordo, quando sai.',
    ordem: 'data_hora desc',
    campos: [
      { ...ref('processo_id', 'Processo'), obrigatorio: true }, ref('evento_id', 'Compromisso na agenda'),
      { nome: 'data_hora', tipo: 'texto', rotulo: 'Data e hora', max: 40, obrigatorio: true },
      m('proposta_nossa', 'Nossa proposta'), m('proposta_deles', 'Proposta deles'),
      m('teto_autorizado', 'Teto autorizado pelo cliente'),
      e('resultado', 'Resultado', ['acordo', 'sem_acordo', 'adiada', 'instrucao'], false),
      ref('acordo_id', 'Acordo'), tl('anotacao', 'Anotação', 5000),
    ],
  },
  {
    chave: 'debitos-fiscais', tabela: 'debitos_fiscais', titulo: 'Débitos fiscais', financeiro: true,
    paraQue: 'O que o cliente deve ao fisco, em que situação está (parcelado, compensado, suspenso) e quantas parcelas já pagou.',
    ordem: 'atualizado_em desc',
    campos: [
      ref('pessoa_id', 'Cliente'), ref('processo_id', 'Processo'),
      t('tributo', 'Tributo', 80, true),
      e('ente', 'Ente', ['federal', 'estadual', 'municipal']),
      t('inscricao', 'Inscrição em dívida ativa', 80),
      m('valor_original', 'Valor original', true),
      d('competencia', 'Competência'),
      e('situacao', 'Situação', ['em_aberto', 'parcelado', 'compensado', 'suspenso', 'quitado', 'ajuizado']),
      { nome: 'parcelas_total', tipo: 'inteiro', rotulo: 'Parcelas do acordo', min: 1, max: 240 },
      { nome: 'parcelas_pagas', tipo: 'inteiro', rotulo: 'Parcelas pagas', min: 0, max: 240 },
      t('compensado_com', 'Compensado com', 200), tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'certidoes', tabela: 'certidoes', titulo: 'Certidões',
    paraQue: 'As certidões do escritório e dos clientes, com aviso antes de vencer — para ninguém descobrir na hora de protocolar que a negativa caducou.',
    ordem: 'valida_ate',
    vencimento: { campo: 'valida_ate', aviso: 'Certidão vencendo' },
    campos: [
      ref('pessoa_id', 'Cliente (vazio = do escritório)'),
      t('tipo', 'Tipo', 120, true), t('orgao', 'Órgão', 120, true), t('numero', 'Número', 120),
      d('emitida_em', 'Emitida em', true), d('valida_ate', 'Válida até', true),
      b('negativa', 'É negativa'), ref('documento_id', 'Arquivo'), tl('observacao', 'Observação', 1000),
    ],
  },
  {
    chave: 'precatorios', tabela: 'precatorios', titulo: 'Precatórios e RPV', financeiro: true,
    paraQue: 'A posição na fila, a preferência, a cessão e o recebimento. Dinheiro que leva anos e que o cliente pergunta todo mês.',
    ordem: 'coalesce(orcamento_ano, 9999), ordem nulls last',
    campos: [
      ref('processo_id', 'Processo'), ref('pessoa_id', 'Cliente'),
      e('especie', 'Espécie', ['precatorio', 'rpv']),
      t('ente', 'Ente devedor', 160, true), t('numero', 'Número', 120),
      { nome: 'orcamento_ano', tipo: 'inteiro', rotulo: 'Ano do orçamento', min: 1990, max: 2100 },
      { nome: 'ordem', tipo: 'inteiro', rotulo: 'Posição na fila', min: 1, max: 1_000_000 },
      e('preferencia', 'Preferência', ['idade', 'doenca', 'deficiencia'], false),
      m('valor_base', 'Valor', true),
      d('expedido_em', 'Expedido em'), d('cedido_em', 'Cedido em'), t('cessionario', 'Cessionário', 200),
      d('recebido_em', 'Recebido em'), m('valor_recebido', 'Valor recebido'), tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'depositos', tabela: 'depositos_judiciais', titulo: 'Depósitos judiciais', financeiro: true,
    paraQue: 'Saldo e rendimento das contas vinculadas, e o levantamento quando sai o alvará.',
    ordem: 'depositado_em desc',
    campos: [
      { ...ref('processo_id', 'Processo'), obrigatorio: true },
      t('banco', 'Banco', 80, true), t('conta', 'Conta', 60, true),
      m('valor_depositado', 'Valor depositado', true), d('depositado_em', 'Depositado em', true),
      m('saldo', 'Saldo conferido'), d('saldo_em', 'Saldo em'),
      d('levantado_em', 'Levantado em'), m('valor_levantado', 'Valor levantado'),
      ref('alvara_id', 'Alvará'), tl('observacao', 'Observação', 1000),
    ],
  },
  {
    chave: 'condenacoes', tabela: 'condenacoes', titulo: 'Condenações por fornecedor',
    paraQue: 'Quanto cada fornecedor já pagou de dano moral, em que tema e com qual tese — para o próximo pedido nascer com base no que já funcionou.',
    ordem: 'decidido_em desc',
    campos: [
      ref('processo_id', 'Processo'), ref('pessoa_id', 'Fornecedor cadastrado'),
      t('fornecedor', 'Fornecedor', 200, true), t('tema', 'Tema', 160, true), tl('tese', 'Tese'),
      e('resultado', 'Resultado', ['procedente', 'parcial', 'improcedente', 'acordo']),
      m('dano_moral', 'Dano moral'), m('dano_material', 'Dano material'),
      e('instancia', 'Instância', ['primeira', 'segunda', 'superior']),
      d('decidido_em', 'Decidido em', true),
    ],
  },
  {
    chave: 'contratos-cliente', tabela: 'contratos_cliente', titulo: 'Contratos do cliente',
    paraQue: 'Garantia, vencimento, reajuste e renovação dos contratos do cliente, com aviso antes da data — o que o escritório imobiliário vive perdendo em planilha.',
    ordem: 'coalesce(fim, \'9999-12-31\')',
    vencimento: { campo: 'fim', aviso: 'Contrato do cliente vencendo', quitado: 'encerrado_em' },
    campos: [
      { ...ref('pessoa_id', 'Cliente'), obrigatorio: true },
      e('tipo', 'Tipo', ['locacao', 'compra_venda', 'prestacao_servico', 'fornecimento', 'comodato', 'outro']),
      t('objeto', 'Objeto', 300, true), t('contraparte', 'Contraparte', 200), m('valor', 'Valor'),
      d('inicio', 'Início', true), d('fim', 'Fim'),
      e('reajuste_indice', 'Índice do reajuste', ['ipca', 'inpc', 'ipca_e', 'igpm'], false),
      { nome: 'reajuste_mes', tipo: 'inteiro', rotulo: 'Mês do reajuste', min: 1, max: 12 },
      e('renovacao', 'Renovação', ['nenhuma', 'automatica', 'negociada']),
      { nome: 'aviso_dias', tipo: 'inteiro', rotulo: 'Avisar quantos dias antes', min: 1, max: 365 },
      e('garantia_tipo', 'Garantia', ['fianca', 'caucao', 'seguro', 'titulo', 'outra'], false),
      m('garantia_valor', 'Valor da garantia'), d('garantia_vence', 'Garantia vence em'),
      d('encerrado_em', 'Encerrado em'), tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'habilitacoes', tabela: 'habilitacoes_credito', titulo: 'Habilitações de crédito',
    paraQue: 'Na recuperação judicial e na falência: quem pediu, em que classe, quanto foi admitido e o que está impugnado.',
    ordem: 'classe, valor_pedido desc',
    campos: [
      { ...ref('processo_id', 'Processo'), obrigatorio: true },
      t('credor', 'Credor', 200, true), ref('pessoa_id', 'Credor cadastrado'),
      e('classe', 'Classe', ['trabalhista', 'garantia_real', 'quirografario', 'me_epp', 'extraconcursal']),
      m('valor_pedido', 'Valor pedido', true), m('valor_admitido', 'Valor admitido'),
      e('estado', 'Estado', ['pedida', 'admitida', 'impugnada', 'rejeitada', 'paga']),
      d('pedida_em', 'Pedida em', true), d('decidida_em', 'Decidida em'), tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'assembleias', tabela: 'assembleias', titulo: 'Assembleias de credores',
    paraQue: 'Data, convocação, pauta e o resultado por classe. O quórum é o que decide o plano.',
    ordem: 'data_hora desc',
    campos: [
      { ...ref('processo_id', 'Processo'), obrigatorio: true },
      { nome: 'data_hora', tipo: 'texto', rotulo: 'Data e hora', max: 40, obrigatorio: true },
      e('convocacao', 'Convocação', ['primeira', 'segunda']),
      { ...tl('pauta', 'Pauta', 5000), obrigatorio: true },
      { nome: 'votos', tipo: 'jsonb', rotulo: 'Votos por classe' },
      e('resultado', 'Resultado', ['aprovado', 'rejeitado', 'suspensa', 'sem_quorum'], false),
    ],
  },
  {
    chave: 'pericias', tabela: 'pericias', titulo: 'Perícias',
    paraQue: 'Do deferimento à impugnação: quesitos, assistente técnico, prazo do laudo e o que fazer quando ele chega.',
    ordem: 'coalesce(prazo_laudo, \'9999-12-31\')',
    vencimento: { campo: 'prazo_laudo', aviso: 'Prazo do laudo', quitado: 'laudo_em' },
    campos: [
      { ...ref('processo_id', 'Processo'), obrigatorio: true },
      t('tipo', 'Tipo de perícia', 120, true), t('perito', 'Perito do juízo', 200),
      t('assistente', 'Assistente técnico', 200), ref('assistente_id', 'Assistente da equipe'),
      m('honorarios', 'Honorários do perito'),
      tl('quesitos', 'Quesitos', 20000), d('quesitos_em', 'Quesitos apresentados em'),
      { nome: 'pericia_em', tipo: 'texto', rotulo: 'Perícia marcada para', max: 40 },
      d('prazo_laudo', 'Prazo do laudo'), d('laudo_em', 'Laudo entregue em'),
      ref('laudo_documento_id', 'Laudo'),
      d('impugnacao_ate', 'Impugnar até'), d('impugnada_em', 'Impugnada em'),
      e('estado', 'Estado', ['deferida', 'aguardando_quesitos', 'agendada', 'realizada', 'laudo_entregue', 'impugnada', 'encerrada']),
      tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'testemunhas', tabela: 'testemunhas', titulo: 'Testemunhas',
    paraQue: 'Arrolamento, intimação, contato e a confirmação de presença. Testemunha que não aparece perde a audiência.',
    ordem: 'nome',
    campos: [
      { ...ref('processo_id', 'Processo'), obrigatorio: true },
      t('nome', 'Nome', 200, true), t('qualificacao', 'Qualificação', 300),
      t('telefone', 'Telefone', 20), t('email', 'E-mail', 200),
      b('nossa', 'Arrolada por nós'), d('arrolada_em', 'Arrolada em'),
      e('intimacao', 'Intimação', ['nao_precisa', 'a_pedir', 'pedida', 'cumprida', 'frustrada']),
      d('intimada_em', 'Intimada em'), ref('evento_id', 'Audiência'),
      { nome: 'confirmada_em', tipo: 'texto', rotulo: 'Confirmou presença em', max: 40 },
      b('compareceu', 'Compareceu'), tl('observacao', 'Observação', 1000),
    ],
  },
  {
    chave: 'custas', tabela: 'tabela_custas', titulo: 'Tabela de custas',
    paraQue: 'As custas do seu tribunal, com a fonte. O SciAdv não traz valor de custas pronto: muda por tribunal e por lei estadual.',
    ordem: 'sigla, tipo, vigente_em desc',
    campos: [
      t('sigla', 'Tribunal', 20, true),
      e('tipo', 'Tipo', ['inicial', 'recurso', 'preparo', 'execucao']),
      { nome: 'percentual', tipo: 'numero', rotulo: 'Percentual sobre o valor da causa', min: 0, max: 100 },
      m('minimo', 'Mínimo'), m('maximo', 'Teto'), m('porte', 'Porte de remessa e retorno'),
      { ...t('fonte', 'Fonte (lei, portaria, link)', 300, true) },
      d('vigente_em', 'Em vigor desde', true),
    ],
  },
  {
    chave: 'honorarios-oab', tabela: 'tabela_honorarios', titulo: 'Honorários da OAB',
    paraQue: 'A tabela da sua seccional, para o piso aparecer na hora de propor. Sem ela, a proposta não tem com o que comparar.',
    ordem: 'uf, area, item',
    campos: [
      t('uf', 'UF', 2, true), t('area', 'Área', 40, true), t('item', 'Item da tabela', 200, true),
      m('valor', 'Valor', true),
      { nome: 'percentual', tipo: 'numero', rotulo: 'Percentual de êxito sugerido', min: 0, max: 100 },
      t('tabela', 'Qual tabela', 120, true), d('vigente_em', 'Em vigor desde', true),
    ],
  },
  {
    chave: 'previdencia-parametros', tabela: 'previdencia_parametros', titulo: 'Piso e teto da previdência',
    paraQue: 'Salário mínimo e teto do INSS por ano. A RMI e a insalubridade precisam deles; sem o ano cadastrado, o cálculo avisa em vez de chutar.',
    ordem: 'ano desc',
    campos: [
      { nome: 'ano', tipo: 'inteiro', rotulo: 'Ano', min: 1994, max: 2100, obrigatorio: true },
      m('salario_minimo', 'Salário mínimo', true), m('teto_inss', 'Teto do INSS', true),
      t('fonte', 'Fonte', 300, true),
    ],
  },
];

// Cliente empresa e departamento jurídico (backlog 386 a 400): os cadastros que também são só
// cadastro. O que tem comportamento próprio (demanda, orçamento, aprovação, denúncia, reunião) tem
// controlador seu.
REGISTROS.push(
  {
    chave: 'diretrizes-cliente', tabela: 'diretrizes_cliente', titulo: 'Diretrizes do cliente',
    paraQue: 'O que o cliente empresa paga, o que a peça pode dizer e o que precisa de autorização antes. Lido na hora de apontar hora, de conferir a peça e de pedir aprovação.',
    ordem: 'especie, titulo',
    campos: [
      { ...ref('pessoa_id', 'Cliente'), obrigatorio: true },
      e('especie', 'Espécie', ['faturamento', 'peca', 'aprovacao']),
      t('titulo', 'Título', 160, true),
      ref('tipo_tarefa_id', 'Tipo de tarefa (faturamento; vazio = todas)'),
      b('faturavel', 'O cliente paga (faturamento)'),
      { nome: 'limite_minutos', tipo: 'inteiro', rotulo: 'Teto em minutos por tarefa', min: 1, max: 10000 },
      m('limite_valor', 'Valor acima do qual precisa de autorização'),
      e('gatilho', 'O que precisa de autorização', ['recurso', 'acordo', 'despesa', 'peca', 'outro'], false),
      tl('texto', 'Texto da diretriz (peça)', 4000),
      { nome: 'proibido', tipo: 'lista', rotulo: 'Palavras que a peça não pode usar (uma por linha)' },
      b('ativo', 'Ativa'),
    ],
  },
  {
    chave: 'sla-cliente', tabela: 'sla_cliente', titulo: 'Prazo de resposta combinado',
    paraQue: 'As horas de resposta e de entrega combinadas por tipo de demanda. É o que o portal do cliente mostra sendo cumprido ou não.',
    ordem: 'tipo',
    campos: [
      { ...ref('pessoa_id', 'Cliente'), obrigatorio: true },
      e('tipo', 'Tipo de demanda', ['parecer', 'contrato', 'duvida', 'urgente', 'outro']),
      { nome: 'horas_resposta', tipo: 'inteiro', rotulo: 'Horas para a primeira resposta', min: 1, max: 2000, obrigatorio: true },
      { nome: 'horas_entrega', tipo: 'inteiro', rotulo: 'Horas para a entrega', min: 1, max: 10000 },
      b('so_expediente', 'Contar só o expediente'),
    ],
  },
  {
    chave: 'contingencia-cliente', tabela: 'contingencia_cliente', titulo: 'Contingência no padrão do cliente',
    paraQue: 'Os rótulos de risco que o balanço do cliente usa e o que ele provisiona. O relatório de contingência sai nesses termos.',
    ordem: 'pessoa_id',
    campos: [
      { ...ref('pessoa_id', 'Cliente'), obrigatorio: true },
      { nome: 'mapa_risco', tipo: 'jsonb', rotulo: 'Mapa de risco (ex.: {"alto": "Provável"})' },
      { nome: 'provisiona', tipo: 'lista', rotulo: 'Riscos que o cliente provisiona (um por linha)' },
      tl('observacao', 'Observação'),
    ],
  },
  {
    chave: 'caso-parceiros', tabela: 'caso_parceiros', titulo: 'Parceiros no caso',
    paraQue: 'Vários escritórios no mesmo caso: quem faz o quê e como o honorário é dividido. No jurídico interno, é aqui que ficam os escritórios externos.',
    ordem: 'nome', financeiro: true,
    campos: [
      ref('processo_id', 'Processo'), ref('demanda_id', 'Demanda'),
      t('nome', 'Nome', 200, true), ref('pessoa_id', 'Cadastrado como pessoa'),
      e('papel', 'Papel', ['lider', 'apoio', 'correspondente', 'parecerista', 'escritorio_externo']),
      tl('o_que_faz', 'O que faz'),
      { nome: 'percentual', tipo: 'numero', rotulo: 'Percentual do honorário', min: 0, max: 100 },
      m('valor_fixo', 'Valor fixo'), t('contato', 'Contato', 200),
      d('desde', 'Desde'), d('ate', 'Até'),
    ],
  },
  {
    chave: 'contrato-versoes', tabela: 'contrato_versoes', titulo: 'Versões do contrato',
    paraQue: 'A minuta e cada contraproposta, com o que mudou e de quem veio. É o histórico da negociação.',
    ordem: 'versao desc', pai: { campo: 'contrato_id', registro: 'contratos-cliente' },
    campos: [
      { ...ref('contrato_id', 'Contrato'), obrigatorio: true },
      { nome: 'versao', tipo: 'inteiro', rotulo: 'Versão', min: 1, max: 999, obrigatorio: true },
      e('origem', 'De quem veio', ['nossa', 'contraparte']),
      tl('texto', 'Texto', 500000), ref('documento_id', 'Arquivo'),
      tl('o_que_mudou', 'O que mudou', 4000),
    ],
  },
);

// Financeiro avançado (backlog 415): a política de inadimplência é cadastro, e é do sócio.
REGISTROS.push({
  chave: 'politicas-inadimplencia', tabela: 'politicas_inadimplencia', titulo: 'Política de inadimplência',
  paraQue: 'O que acontece quando o cliente não paga, escrito antes de acontecer. O sistema avisa o que o combinado já permite; aplicar é decisão do sócio.',
  ordem: 'pessoa_id nulls first, dias_atraso', financeiro: true,
  campos: [
    ref('pessoa_id', 'Cliente (vazio = política geral)'),
    { nome: 'dias_atraso', tipo: 'inteiro', rotulo: 'A partir de quantos dias de atraso', min: 1, max: 365, obrigatorio: true },
    e('o_que_acontece', 'O que acontece', ['avisar', 'avisar_socio', 'suspender_novos', 'suspender_tudo', 'protestar', 'encerrar']),
    tl('texto', 'O que o cliente combinou e lê'),
    b('ativa', 'Ativa'),
  ],
});

// 392: o contrato do cliente passou a ter caminho até a assinatura.
{
  const contrato = REGISTROS.find((r) => r.chave === 'contratos-cliente');
  contrato?.campos.push(
    e('estado', 'Estado', ['minuta', 'negociacao', 'assinatura', 'vigente', 'encerrado'], false),
    ref('responsavel_id', 'Responsável'),
    d('assinado_em', 'Assinado em'),
  );
}

export const registroDe = (chave: string): Registro | undefined => REGISTROS.find((r) => r.chave === chave);
