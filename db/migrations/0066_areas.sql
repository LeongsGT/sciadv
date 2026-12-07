-- 0066_areas.sql
-- Áreas do direito (backlog 361 a 385): o que cada área precisa e que um sistema genérico não dá.
-- Previdenciário (CNIS, tempo, carência, RMI), trabalhista (rescisão, horas extras), liquidação por
-- tribunal, acordo como objeto próprio, cumprimento de sentença, alimentos, execução penal, prisão e
-- custódia, ação em lote, triagem em lote, tributário, certidões, precatórios, depósitos judiciais,
-- condenações por fornecedor, contratos do cliente, recuperação judicial, perícia, testemunhas,
-- custas por tribunal e a tabela de honorários da OAB.
--
-- Os cálculos ficam em TypeScript (funções puras, testadas com casos conferidos à mão); o banco
-- guarda a entrada e a memória de cálculo, para o resultado ser sempre reproduzível.

-- 1. O cálculo ganha tipo (361 a 365, 368, 369, 384) ---------------------------------------------
-- app.calculos (item 157) já guarda parâmetros e resultado em jsonb. Agora diz de que cálculo é.
alter table app.calculos add column if not exists tipo text not null default 'liquidacao';
do $$ begin
  alter table app.calculos add constraint calculos_tipo_check check (tipo in
    ('liquidacao', 'trabalhista', 'previdenciario', 'alimentos', 'penal', 'custas'));
exception when duplicate_object then null; end $$;
create index if not exists calculos_tipo on app.calculos (escritorio_id, tipo, criado_em desc);

-- 365: o índice da liquidação muda por tribunal (e por época). Guardamos a regra de cada um para o
-- cálculo já abrir certo, com a fonte escrita na memória.
create table if not exists ref.indices_tribunal (
  sigla      text not null,                            -- 'TJSP', 'TRT-2', 'TRF-3', 'STJ'...
  desde      date not null,                            -- a regra vale a partir deste mês
  correcao   text not null check (correcao in ('ipca', 'inpc', 'ipca_e', 'igpm', 'selic', 'nenhuma')),
  juros      text not null check (juros in ('nenhum', 'simples', 'selic_menos_ipca')),
  taxa_mensal numeric(5, 2) check (taxa_mensal is null or taxa_mensal between 0 and 10),
  fonte      text not null check (length(fonte) between 5 and 300),
  primary key (sigla, desde)
);
grant select on ref.indices_tribunal to sciadv_app, sciadv_worker;

-- 2. Previdenciário: o CNIS e os vínculos (361, 362) ---------------------------------------------
create table if not exists app.cnis (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  processo_id    uuid,
  nascimento     date not null,
  sexo           text not null check (sexo in ('f', 'm')),
  especie        text not null default 'idade' check (especie in ('idade', 'contribuicao', 'professor', 'especial', 'rural', 'invalidez')),
  dib            date,                                 -- data de início do benefício, quando já existe
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete set null
);
create index if not exists cnis_pessoa on app.cnis (escritorio_id, pessoa_id);

create table if not exists app.cnis_vinculos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  cnis_id        uuid not null,
  empregador     text not null check (length(trim(empregador)) between 2 and 200),
  inicio         date not null,
  fim            date,                                 -- nulo = em curso
  tipo           text not null default 'empregado' check (tipo in ('empregado', 'contribuinte_individual', 'facultativo', 'rural', 'especial', 'militar', 'servidor')),
  especial_fator numeric(3, 2) check (especial_fator is null or especial_fator between 1 and 2),  -- 1,2 / 1,4 na conversão
  conta_carencia boolean not null default true,
  -- {'1994-07': 640.00, ...}: salários de contribuição por mês, para a RMI.
  remuneracoes   jsonb not null default '{}'::jsonb,
  criado_em      timestamptz not null default now(),
  check (fim is null or fim >= inicio),
  foreign key (escritorio_id, cnis_id) references app.cnis(escritorio_id, id) on delete cascade
);
create index if not exists cnis_vinculos_cnis on app.cnis_vinculos (escritorio_id, cnis_id, inicio);

-- 3. Trabalhista e o acordo (363, 364, 366) ------------------------------------------------------
-- O acordo é objeto próprio: vale em qualquer área, tem parcelas, garantia, descumprimento e baixa.
create table if not exists app.acordos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid,
  pessoa_id      uuid,                                 -- a outra parte, quando cadastrada
  titulo         text not null check (length(trim(titulo)) between 3 and 200),
  papel          text not null default 'credor' check (papel in ('credor', 'devedor')),
  valor_total    numeric(14, 2) not null check (valor_total > 0),
  firmado_em     date not null,
  homologado_em  date,
  correcao       text not null default 'nenhuma' check (correcao in ('ipca', 'inpc', 'ipca_e', 'igpm', 'selic', 'nenhuma')),
  multa_atraso   numeric(5, 2) not null default 0 check (multa_atraso between 0 and 100),
  juros_atraso   numeric(5, 2) not null default 0 check (juros_atraso between 0 and 10),
  -- O que acontece quando descumpre, escrito na hora de fechar (e não na hora da briga).
  descumprimento text check (descumprimento is null or length(descumprimento) <= 2000),
  estado         text not null default 'em_curso' check (estado in ('em_curso', 'descumprido', 'em_execucao', 'quitado', 'cancelado')),
  quitado_em     date,
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check ((estado = 'quitado') = (quitado_em is not null)),
  unique (escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null
);
create index if not exists acordos_estado on app.acordos (escritorio_id, estado, firmado_em desc);

create table if not exists app.acordo_parcelas (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  acordo_id      uuid not null,
  numero         smallint not null check (numero between 1 and 999),
  valor          numeric(14, 2) not null check (valor > 0),
  vencimento     date not null,
  pago_em        date,
  valor_pago     numeric(14, 2) check (valor_pago is null or valor_pago >= 0),
  lancamento_id  uuid,                                 -- a parcela no financeiro, quando lançada
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, acordo_id, numero),
  check ((pago_em is null) = (valor_pago is null)),
  foreign key (escritorio_id, acordo_id) references app.acordos(escritorio_id, id) on delete cascade
);
create index if not exists acordo_parcelas_vencimento on app.acordo_parcelas (escritorio_id, vencimento) where pago_em is null;

create table if not exists app.acordo_garantias (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  acordo_id      uuid not null,
  tipo           text not null check (tipo in ('fianca', 'aval', 'hipoteca', 'alienacao', 'caucao', 'seguro', 'penhora', 'outra')),
  descricao      text not null check (length(trim(descricao)) between 3 and 500),
  valor          numeric(14, 2) check (valor is null or valor > 0),
  vence_em       date,
  liberada_em    date,
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, acordo_id) references app.acordos(escritorio_id, id) on delete cascade
);

-- 364: a audiência una do trabalhista é marco do processo, com o que foi proposto e o que saiu.
create table if not exists app.audiencias_una (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  evento_id      uuid,                                 -- o compromisso na agenda
  data_hora      timestamptz not null,
  proposta_nossa numeric(14, 2) check (proposta_nossa is null or proposta_nossa >= 0),
  proposta_deles numeric(14, 2) check (proposta_deles is null or proposta_deles >= 0),
  teto_autorizado numeric(14, 2) check (teto_autorizado is null or teto_autorizado >= 0),
  resultado      text check (resultado is null or resultado in ('acordo', 'sem_acordo', 'adiada', 'instrucao')),
  acordo_id      uuid,
  anotacao       text check (anotacao is null or length(anotacao) <= 5000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, acordo_id) references app.acordos(escritorio_id, id) on delete set null
);
create index if not exists audiencias_una_processo on app.audiencias_una (escritorio_id, processo_id, data_hora desc);

-- 4. Cumprimento de sentença (367) ---------------------------------------------------------------
-- O trânsito em julgado é o gatilho: dele saem o cálculo, o prazo e a peça, no mesmo processo.
alter table app.processos add column if not exists transito_em date;
alter table app.processos add column if not exists cumprimento_iniciado_em date;

-- 5. Família: alimentos (368) --------------------------------------------------------------------
create table if not exists app.alimentos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid,
  devedor_id     uuid,
  credor_id      uuid,
  descricao      text not null check (length(trim(descricao)) between 3 and 200),
  papel          text not null default 'credor' check (papel in ('credor', 'devedor')),
  base           text not null check (base in ('percentual_rendimento', 'salarios_minimos', 'valor_fixo')),
  percentual     numeric(5, 2) check (percentual is null or percentual between 0 and 100),
  salarios       numeric(5, 2) check (salarios is null or salarios between 0 and 50),
  valor_fixo     numeric(12, 2) check (valor_fixo is null or valor_fixo > 0),
  dia_vencimento smallint not null default 10 check (dia_vencimento between 1 and 31),
  desde          date not null,
  ate            date,
  ativo          boolean not null default true,
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check ((base = 'percentual_rendimento') = (percentual is not null)),
  check ((base = 'salarios_minimos') = (salarios is not null)),
  check ((base = 'valor_fixo') = (valor_fixo is not null)),
  unique (escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, devedor_id) references app.pessoas(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, credor_id) references app.pessoas(escritorio_id, id) on delete set null
);

create table if not exists app.alimentos_pagamentos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  alimentos_id   uuid not null,
  mes            date not null check (extract(day from mes) = 1),
  devido         numeric(12, 2) not null check (devido >= 0),
  pago           numeric(12, 2) not null default 0 check (pago >= 0),
  pago_em        date,
  observacao     text check (observacao is null or length(observacao) <= 500),
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, alimentos_id, mes),
  foreign key (escritorio_id, alimentos_id) references app.alimentos(escritorio_id, id) on delete cascade
);

-- 6. Criminal: execução penal, prisão e custódia (369, 370) --------------------------------------
create table if not exists app.execucoes_penais (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid,
  pessoa_id      uuid,
  nome           text not null check (length(trim(nome)) between 3 and 200),
  pena_dias      integer not null check (pena_dias between 1 and 50000),   -- a pena inteira, em dias
  inicio         date not null,                                           -- início do cumprimento
  regime_inicial text not null check (regime_inicial in ('fechado', 'semiaberto', 'aberto')),
  primario       boolean not null default true,
  violencia      boolean not null default false,                          -- violência ou grave ameaça
  hediondo       boolean not null default false,
  reincidente_especifico boolean not null default false,                  -- reincidente em hediondo
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null
);

create table if not exists app.penal_eventos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  execucao_id    uuid not null,
  tipo           text not null check (tipo in ('detracao', 'remicao_trabalho', 'remicao_estudo', 'falta_grave', 'nova_condenacao', 'progressao', 'livramento')),
  data           date not null,
  -- detração: dias presos; remição: dias trabalhados ou horas de estudo; nova condenação: dias de pena.
  quantidade     integer not null default 0 check (quantidade between 0 and 50000),
  descricao      text check (descricao is null or length(descricao) <= 500),
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, execucao_id) references app.execucoes_penais(escritorio_id, id) on delete cascade
);
create index if not exists penal_eventos_execucao on app.penal_eventos (escritorio_id, execucao_id, data);

-- 370: prisão em flagrante, audiência de custódia e os prazos que não esperam o horário comercial.
create table if not exists app.prisoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid,
  pessoa_id      uuid,
  nome           text not null check (length(trim(nome)) between 3 and 200),
  tipo           text not null check (tipo in ('flagrante', 'preventiva', 'temporaria', 'definitiva')),
  preso_em       timestamptz not null,
  local          text check (local is null or length(local) <= 200),
  custodia_em    timestamptz,                           -- audiência de custódia realizada
  relaxada_em    timestamptz,
  -- prazo da temporária (5 ou 30 dias, prorrogáveis) e o do inquérito; nulo quando não se aplica.
  prazo_ate      date,
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null
);
create index if not exists prisoes_abertas on app.prisoes (escritorio_id, preso_em desc) where relaxada_em is null;

-- 7. Massificado: ação em lote e triagem em lote (371, 372) --------------------------------------
create table if not exists app.lotes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 3 and 200),
  modelo_id      uuid,                                  -- o modelo de peça usado em cada linha
  tipo_peca      text not null default 'peticao_inicial' check (tipo_peca in ('peticao_inicial', 'contestacao', 'replica', 'recurso', 'contrarrazoes', 'manifestacao', 'outra')),
  colunas        text[] not null default '{}',          -- cabeçalho da planilha, na ordem
  estado         text not null default 'rascunho' check (estado in ('rascunho', 'gerando', 'pronto', 'protocolando', 'concluido', 'cancelado')),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, id),
  -- app.modelos tem modelo padrão (escritorio_id nulo), por isso a referência é só pelo id.
  foreign key (modelo_id) references app.modelos(id) on delete set null
);

create table if not exists app.lote_itens (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  lote_id        uuid not null,
  linha          integer not null check (linha >= 1),
  dados          jsonb not null,                        -- a linha da planilha, coluna a coluna
  pessoa_id      uuid,
  processo_id    uuid,
  peca_id        uuid,
  estado         text not null default 'pendente' check (estado in ('pendente', 'gerada', 'protocolada', 'erro', 'ignorada')),
  erro           text check (erro is null or length(erro) <= 1000),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, lote_id, linha),
  foreign key (escritorio_id, lote_id) references app.lotes(escritorio_id, id) on delete cascade
);
create index if not exists lote_itens_estado on app.lote_itens (escritorio_id, lote_id, estado);

-- 372: regra por texto para a enxurrada de andamentos repetidos. A regra não decide sozinha: ela
-- separa o monte em pilhas, e a ação em massa é de quem confere.
create table if not exists app.regras_andamento (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 3 and 120),
  padrao         text not null check (length(trim(padrao)) between 3 and 300),   -- texto contido no andamento
  acao           text not null check (acao in ('ignorar', 'marcar_lido', 'etiquetar', 'abrir_tarefa')),
  etiqueta       text check (etiqueta is null or length(etiqueta) <= 40),
  ativo          boolean not null default true,
  aplicadas      integer not null default 0,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, nome),
  check ((acao = 'etiquetar') = (etiqueta is not null))
);

-- 8. Tributário e certidões (373, 374) -----------------------------------------------------------
create table if not exists app.debitos_fiscais (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid,
  processo_id    uuid,
  tributo        text not null check (length(trim(tributo)) between 2 and 80),
  ente           text not null check (ente in ('federal', 'estadual', 'municipal')),
  inscricao      text check (inscricao is null or length(inscricao) <= 80),       -- dívida ativa
  valor_original numeric(14, 2) not null check (valor_original > 0),
  competencia    date,
  situacao       text not null default 'em_aberto' check (situacao in ('em_aberto', 'parcelado', 'compensado', 'suspenso', 'quitado', 'ajuizado')),
  parcelas_total smallint check (parcelas_total is null or parcelas_total between 1 and 240),
  parcelas_pagas smallint not null default 0 check (parcelas_pagas >= 0),
  compensado_com text check (compensado_com is null or length(compensado_com) <= 200),
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (parcelas_total is null or parcelas_pagas <= parcelas_total),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete set null
);

create table if not exists app.certidoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid,                                  -- nulo = certidão do próprio escritório
  tipo           text not null check (length(trim(tipo)) between 2 and 120),
  orgao          text not null check (length(trim(orgao)) between 2 and 120),
  numero         text check (numero is null or length(numero) <= 120),
  emitida_em     date not null,
  valida_ate     date not null,
  negativa       boolean not null default true,
  documento_id   uuid,
  observacao     text check (observacao is null or length(observacao) <= 1000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (valida_ate >= emitida_em),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null
);
create index if not exists certidoes_vencimento on app.certidoes (escritorio_id, valida_ate);

-- 9. Precatórios e RPV, depósitos judiciais (375, 376) -------------------------------------------
create table if not exists app.precatorios (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid,
  pessoa_id      uuid,
  especie        text not null default 'precatorio' check (especie in ('precatorio', 'rpv')),
  ente           text not null check (length(trim(ente)) between 2 and 160),
  numero         text check (numero is null or length(numero) <= 120),
  orcamento_ano  smallint check (orcamento_ano is null or orcamento_ano between 1990 and 2100),
  ordem          integer check (ordem is null or ordem >= 1),               -- posição na fila
  preferencia    text check (preferencia is null or preferencia in ('idade', 'doenca', 'deficiencia')),
  valor_base     numeric(14, 2) not null check (valor_base > 0),
  expedido_em    date,
  cedido_em      date,
  cessionario    text check (cessionario is null or length(cessionario) <= 200),
  recebido_em    date,
  valor_recebido numeric(14, 2) check (valor_recebido is null or valor_recebido >= 0),
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check ((recebido_em is null) = (valor_recebido is null)),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null
);

create table if not exists app.depositos_judiciais (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  banco          text not null check (length(trim(banco)) between 2 and 80),
  conta          text not null check (length(trim(conta)) between 3 and 60),
  valor_depositado numeric(14, 2) not null check (valor_depositado > 0),
  depositado_em  date not null,
  saldo          numeric(14, 2) check (saldo is null or saldo >= 0),       -- último saldo conferido
  saldo_em       date,
  levantado_em   date,
  valor_levantado numeric(14, 2) check (valor_levantado is null or valor_levantado >= 0),
  alvara_id      uuid,
  observacao     text check (observacao is null or length(observacao) <= 1000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check ((levantado_em is null) = (valor_levantado is null)),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);

-- 10. Consumidor: o que o fornecedor já pagou e a tese que funcionou (377) -----------------------
create table if not exists app.condenacoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid,
  fornecedor     text not null check (length(trim(fornecedor)) between 2 and 200),
  pessoa_id      uuid,                                  -- o fornecedor, quando cadastrado
  tema           text not null check (length(trim(tema)) between 3 and 160),
  tese           text check (tese is null or length(tese) <= 2000),
  resultado      text not null check (resultado in ('procedente', 'parcial', 'improcedente', 'acordo')),
  dano_moral     numeric(14, 2) check (dano_moral is null or dano_moral >= 0),
  dano_material  numeric(14, 2) check (dano_material is null or dano_material >= 0),
  instancia      text not null default 'primeira' check (instancia in ('primeira', 'segunda', 'superior')),
  decidido_em    date not null,
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null
);
create index if not exists condenacoes_fornecedor on app.condenacoes (escritorio_id, lower(fornecedor), decidido_em desc);

-- 11. Imobiliário e contratos do cliente (378) ---------------------------------------------------
create table if not exists app.contratos_cliente (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  tipo           text not null check (tipo in ('locacao', 'compra_venda', 'prestacao_servico', 'fornecimento', 'comodato', 'outro')),
  objeto         text not null check (length(trim(objeto)) between 3 and 300),
  contraparte    text check (contraparte is null or length(contraparte) <= 200),
  valor          numeric(14, 2) check (valor is null or valor >= 0),
  inicio         date not null,
  fim            date,
  reajuste_indice text check (reajuste_indice is null or reajuste_indice in ('ipca', 'inpc', 'ipca_e', 'igpm')),
  reajuste_mes   smallint check (reajuste_mes is null or reajuste_mes between 1 and 12),
  renovacao      text not null default 'nenhuma' check (renovacao in ('nenhuma', 'automatica', 'negociada')),
  aviso_dias     smallint not null default 60 check (aviso_dias between 1 and 365),
  garantia_tipo  text check (garantia_tipo is null or garantia_tipo in ('fianca', 'caucao', 'seguro', 'titulo', 'outra')),
  garantia_valor numeric(14, 2) check (garantia_valor is null or garantia_valor >= 0),
  garantia_vence date,
  encerrado_em   date,
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (fim is null or fim >= inicio),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);
create index if not exists contratos_cliente_fim on app.contratos_cliente (escritorio_id, fim) where encerrado_em is null;

-- 12. Empresarial: recuperação judicial e falência (379) -----------------------------------------
create table if not exists app.habilitacoes_credito (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  credor         text not null check (length(trim(credor)) between 2 and 200),
  pessoa_id      uuid,
  classe         text not null check (classe in ('trabalhista', 'garantia_real', 'quirografario', 'me_epp', 'extraconcursal')),
  valor_pedido   numeric(14, 2) not null check (valor_pedido > 0),
  valor_admitido numeric(14, 2) check (valor_admitido is null or valor_admitido >= 0),
  estado         text not null default 'pedida' check (estado in ('pedida', 'admitida', 'impugnada', 'rejeitada', 'paga')),
  pedida_em      date not null,
  decidida_em    date,
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null
);
create index if not exists habilitacoes_processo on app.habilitacoes_credito (escritorio_id, processo_id, classe);

create table if not exists app.assembleias (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  data_hora      timestamptz not null,
  convocacao     text not null default 'primeira' check (convocacao in ('primeira', 'segunda')),
  pauta          text not null check (length(trim(pauta)) between 3 and 5000),
  -- Resultado por classe: {'trabalhista': {'favor': 12, 'contra': 2, 'valor_favor': 100000}, ...}
  votos          jsonb not null default '{}'::jsonb,
  resultado      text check (resultado is null or resultado in ('aprovado', 'rejeitado', 'suspensa', 'sem_quorum')),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);

-- 13. Perícia e testemunhas (382, 383) -----------------------------------------------------------
create table if not exists app.pericias (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  tipo           text not null check (length(trim(tipo)) between 3 and 120),   -- médica, contábil, grafotécnica...
  perito         text check (perito is null or length(perito) <= 200),
  assistente     text check (assistente is null or length(assistente) <= 200),
  assistente_id  uuid,                                  -- quando é alguém da equipe
  honorarios     numeric(14, 2) check (honorarios is null or honorarios >= 0),
  quesitos       text check (quesitos is null or length(quesitos) <= 20000),
  quesitos_em    date,
  pericia_em     timestamptz,
  prazo_laudo    date,
  laudo_em       date,
  laudo_documento_id uuid,
  impugnacao_ate date,
  impugnada_em   date,
  estado         text not null default 'deferida' check (estado in ('deferida', 'aguardando_quesitos', 'agendada', 'realizada', 'laudo_entregue', 'impugnada', 'encerrada')),
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, assistente_id) references app.usuarios(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, laudo_documento_id) references app.documentos(escritorio_id, id) on delete set null
);
create index if not exists pericias_prazo on app.pericias (escritorio_id, prazo_laudo) where laudo_em is null;

create table if not exists app.testemunhas (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  nome           text not null check (length(trim(nome)) between 3 and 200),
  qualificacao   text check (qualificacao is null or length(qualificacao) <= 300),
  telefone       text check (telefone is null or length(telefone) <= 20),
  email          text check (email is null or length(email) <= 200),
  nossa          boolean not null default true,         -- arrolada por nós ou pela outra parte
  arrolada_em    date,
  intimacao      text not null default 'nao_precisa' check (intimacao in ('nao_precisa', 'a_pedir', 'pedida', 'cumprida', 'frustrada')),
  intimada_em    date,
  evento_id      uuid,                                  -- a audiência na agenda
  confirmada_em  timestamptz,
  compareceu     boolean,
  observacao     text check (observacao is null or length(observacao) <= 1000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
create index if not exists testemunhas_processo on app.testemunhas (escritorio_id, processo_id);

-- 14. Esteira e biblioteca por área (380, 381) ---------------------------------------------------
alter table app.esteira_modelos add column if not exists area app.area_direito;
alter table app.esteira_modelos add column if not exists classe text;
do $$ begin
  alter table app.esteira_modelos add constraint esteira_modelos_classe_check
    check (classe is null or length(classe) between 2 and 120);
exception when duplicate_object then null; end $$;

alter table app.biblioteca add column if not exists curador_id uuid;
do $$ begin
  alter table app.biblioteca add constraint biblioteca_curador_fk
    foreign key (escritorio_id, curador_id) references app.usuarios(escritorio_id, id) on delete set null;
exception when duplicate_object or undefined_column then null; end $$;
alter table app.modelos add column if not exists area text;
do $$ begin
  alter table app.modelos add constraint modelos_area_check check (area is null or length(area) <= 40);
exception when duplicate_object then null; end $$;

-- 15. Custas por tribunal e honorários da OAB (384, 385) -----------------------------------------
-- As duas tabelas são do escritório, não do SciAdv: as custas mudam por tribunal e por lei estadual,
-- e a tabela de honorários é de cada seccional da OAB e muda todo ano. Quem carrega é a gestão.
create table if not exists app.tabela_custas (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  sigla          text not null check (length(trim(sigla)) between 2 and 20),   -- 'TJSP', 'TRT-2'...
  tipo           text not null check (tipo in ('inicial', 'recurso', 'preparo', 'execucao')),
  percentual     numeric(6, 3) not null default 0 check (percentual >= 0),      -- % sobre o valor da causa
  minimo         numeric(12, 2) not null default 0 check (minimo >= 0),
  maximo         numeric(14, 2) check (maximo is null or maximo >= 0),
  porte          numeric(12, 2) not null default 0 check (porte >= 0),          -- remessa e retorno
  fonte          text not null check (length(trim(fonte)) between 5 and 300),
  vigente_em     date not null,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, sigla, tipo, vigente_em)
);

create table if not exists app.tabela_honorarios (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  uf             text not null check (uf ~ '^[A-Z]{2}$'),
  area           text not null check (length(trim(area)) between 3 and 40),
  item           text not null check (length(trim(item)) between 3 and 200),
  valor          numeric(12, 2) not null check (valor >= 0),
  percentual     numeric(5, 2) check (percentual is null or percentual between 0 and 100),
  tabela         text not null check (length(trim(tabela)) between 3 and 120),  -- qual tabela e de quando
  vigente_em     date not null,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, uf, area, item, vigente_em)
);

-- 16. Gatilhos, RLS e permissões -----------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['cnis', 'cnis_vinculos', 'acordos', 'acordo_parcelas', 'acordo_garantias',
                           'audiencias_una', 'alimentos', 'alimentos_pagamentos', 'execucoes_penais',
                           'penal_eventos', 'prisoes', 'lotes', 'lote_itens', 'regras_andamento',
                           'debitos_fiscais', 'certidoes', 'precatorios', 'depositos_judiciais',
                           'condenacoes', 'contratos_cliente', 'habilitacoes_credito', 'assembleias',
                           'pericias', 'testemunhas', 'tabela_custas', 'tabela_honorarios'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
  foreach t in array array['cnis', 'acordos', 'audiencias_una', 'alimentos', 'execucoes_penais', 'prisoes',
                           'lotes', 'lote_itens', 'regras_andamento', 'debitos_fiscais', 'certidoes',
                           'precatorios', 'depositos_judiciais', 'contratos_cliente',
                           'habilitacoes_credito', 'assembleias', 'pericias', 'testemunhas',
                           'tabela_custas', 'tabela_honorarios'] loop
    execute format('drop trigger if exists %I_atualizado on app.%I', t, t);
    execute format('create trigger %I_atualizado before update on app.%I for each row execute function app.tocar_atualizado_em()', t, t);
  end loop;
  -- O que mexe em dinheiro, em liberdade ou no que vai a protocolo fica na trilha de auditoria.
  foreach t in array array['acordos', 'acordo_parcelas', 'execucoes_penais', 'penal_eventos', 'prisoes',
                           'lotes', 'precatorios', 'depositos_judiciais', 'debitos_fiscais', 'alimentos'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- Valores de acordo, precatório, depósito e débito fiscal são financeiro: só quem tem a permissão.
do $$
declare t text;
begin
  foreach t in array array['acordos', 'acordo_parcelas', 'acordo_garantias', 'precatorios',
                           'depositos_judiciais', 'debitos_fiscais'] loop
    execute format('drop policy if exists so_financeiro on app.%I', t);
    execute format($q$create policy so_financeiro on app.%I as restrictive
      using (app.pode('financeiro')) with check (app.pode('financeiro'))$q$, t);
  end loop;
end $$;

-- A ação em lote vai para o protocolo em nome do escritório: quem cria o lote é da gestão.
drop policy if exists so_gestao on app.lotes;
create policy so_gestao on app.lotes as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.regras_andamento;
create policy so_gestao on app.regras_andamento as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));

-- 17. Regra do índice por tribunal, custas e honorários: o que dá para afirmar com fonte (365, 384, 385)
-- Só entram as regras com fonte pública. O que não está aqui o escritório preenche, e o cálculo diz
-- que está usando o padrão geral.
insert into ref.indices_tribunal (sigla, desde, correcao, juros, taxa_mensal, fonte) values
  ('GERAL',  '2024-08-30', 'ipca', 'selic_menos_ipca', null, 'Lei 14.905/2024: correção pelo IPCA e juros pela SELIC menos o IPCA (CC, arts. 389 e 406).'),
  ('GERAL',  '2003-01-11', 'inpc', 'simples', 1, 'CC/2002, art. 406, com a SELIC lida como 1% ao mês pela jurisprudência majoritária até a Lei 14.905/2024.'),
  ('TRABALHISTA', '2020-12-18', 'ipca_e', 'selic_menos_ipca', null, 'STF, ADCs 58 e 59: IPCA-E na fase pré-judicial e SELIC a partir da citação.'),
  ('FAZENDA', '2021-12-09', 'ipca_e', 'selic_menos_ipca', null, 'EC 113/2021, art. 3º: SELIC acumulada como correção e juros nas dívidas da Fazenda Pública.')
on conflict (sigla, desde) do nothing;

-- app.tabela_custas e app.tabela_honorarios nascem vazias de propósito: inventar valor aqui seria
-- pior do que não ter. Enquanto o escritório não carregar a tabela da sua seccional e do seu
-- tribunal, o cálculo de custas e a conferência do piso dizem que não há tabela para comparar.

-- A tabela de custas e a de honorários valem para o escritório inteiro: a gestão carrega.
drop policy if exists so_gestao on app.tabela_custas;
create policy so_gestao on app.tabela_custas as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.tabela_honorarios;
create policy so_gestao on app.tabela_honorarios as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));

-- 18. Piso e teto da previdência (362) -----------------------------------------------------------
-- A RMI é limitada pelo salário mínimo e pelo teto do INSS do ano da DIB. Só entram os anos cujos
-- valores são atos públicos que dá para afirmar; nos outros o cálculo avisa que saiu sem limite, em
-- vez de usar um número inventado. A gestão completa a tabela (tela Áreas → Previdenciário).
create table if not exists app.previdencia_parametros (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  ano             smallint not null check (ano between 1994 and 2100),
  salario_minimo  numeric(12, 2) not null check (salario_minimo > 0),
  teto_inss       numeric(12, 2) not null check (teto_inss > 0),
  fonte           text not null check (length(trim(fonte)) between 5 and 300),
  atualizado_em   timestamptz not null default now(),
  unique (escritorio_id, ano),
  check (teto_inss >= salario_minimo)
);
alter table app.previdencia_parametros enable row level security;
alter table app.previdencia_parametros force row level security;
drop policy if exists isolamento_escritorio on app.previdencia_parametros;
create policy isolamento_escritorio on app.previdencia_parametros
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.previdencia_parametros;
create policy so_gestao on app.previdencia_parametros as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update, delete on app.previdencia_parametros to sciadv_app, sciadv_worker;
drop trigger if exists previdencia_parametros_atualizado on app.previdencia_parametros;
create trigger previdencia_parametros_atualizado before update on app.previdencia_parametros
  for each row execute function app.tocar_atualizado_em();

-- Escritório novo já nasce com os anos que dá para afirmar (portarias interministeriais do
-- reajuste e decretos do salário mínimo); os anos seguintes a gestão cadastra.
create or replace function app.previdencia_parametros_padrao(p_escritorio uuid) returns void
  language sql security definer set search_path = pg_catalog, app
as $$
  insert into app.previdencia_parametros (escritorio_id, ano, salario_minimo, teto_inss, fonte)
  values (p_escritorio, 2023, 1320.00, 7507.49, 'Lei 14.663/2023 (salário mínimo) e Portaria Interministerial MPS/MF 26/2023 (teto).'),
         (p_escritorio, 2024, 1412.00, 7786.02, 'Decreto 11.864/2023 (salário mínimo) e Portaria Interministerial MPS/MF 2/2024 (teto).'),
         (p_escritorio, 2025, 1518.00, 8157.41, 'Decreto 12.342/2024 (salário mínimo) e Portaria Interministerial MPS/MF 6/2025 (teto).')
  on conflict (escritorio_id, ano) do nothing;
$$;
-- O gatilho de atualizado_em vem no bloco geral; aqui só o que é desta tabela.
revoke all on function app.previdencia_parametros_padrao(uuid) from public;
grant execute on function app.previdencia_parametros_padrao(uuid) to sciadv_app, sciadv_worker;

create or replace function app.criar_previdencia_parametros() returns trigger
  language plpgsql security definer set search_path = pg_catalog, app
as $$
begin
  perform app.previdencia_parametros_padrao(new.id);
  return null;
end $$;
drop trigger if exists previdencia_parametros_padrao on app.escritorios;
create trigger previdencia_parametros_padrao after insert on app.escritorios
  for each row execute function app.criar_previdencia_parametros();

do $$
declare e record;
begin
  for e in select id from app.escritorios loop
    perform app.previdencia_parametros_padrao(e.id);
  end loop;
end $$;

-- 19. Andamento triado e os eventos novos na auditoria (372, 366, 367, 371) ----------------------
-- A triagem precisa dizer "este eu já vi" e pendurar uma etiqueta. Fica no próprio andamento: é
-- dele a informação, e assim a caixa de andamentos filtra sem join.
alter table app.andamentos add column if not exists lido_em timestamptz;
alter table app.andamentos add column if not exists lido_por uuid;
alter table app.andamentos add column if not exists etiquetas text[] not null default '{}';
do $$ begin
  alter table app.andamentos add constraint andamentos_lido_por_fk
    foreign key (escritorio_id, lido_por) references app.usuarios(escritorio_id, id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists andamentos_nao_lidos on app.andamentos (escritorio_id, data_hora desc) where lido_em is null;

create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado',
                    'portal_acesso', 'portal_documento',
                    'documento_aberto', 'sessao_encerrada', 'login_suspeito', 'passkey_adicionada', 'passkey_removida',
                    'titular_relatorio', 'titular_eliminado', 'guarda_eliminada', 'somente_leitura_recusado',
                    'documento_ia', 'documento_assinado_icp',
                    'processo_aberto', 'quebra_do_vidro', 'cofre_uso', 'documento_descartado', 'codigo_recuperacao_usado',
                    'codigos_recuperacao_gerados', 'auditoria_exportada', 'incidente_registrado',
                    -- Áreas do direito (backlog 361 a 385)
                    'acordo_descumprido', 'cumprimento_aberto', 'lote_para_protocolo', 'triagem_aplicada') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
  perform audit.conferir_comportamento(p_escritorio, coalesce(app.usuario_atual(), p_usuario), p_acao);
end $$;

-- 20. O dia do escritório, não o dia do servidor -------------------------------------------------
-- Comparar `concluida_em::date` com "hoje" é uma armadilha: o `::date` usa o fuso da sessão (UTC no
-- servidor) e "hoje" vem de `now() at time zone fuso_horario`. Depois das 21h em São Paulo os dois
-- discordam, e o placar do dia aparecia vazio. `app.dia_local()` tira a dúvida: todo lugar que
-- compara um instante com um dia do calendário passa por ela.
create or replace function app.dia_local(p_quando timestamptz) returns date
  language sql stable
as $$
  select (p_quando at time zone coalesce(
    (select e.fuso_horario from app.escritorios e where e.id = app.tenant_atual()),
    'America/Sao_Paulo'))::date;
$$;
grant execute on function app.dia_local(timestamptz) to sciadv_app, sciadv_worker;
