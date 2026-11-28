-- 0003_ingestao.sql
-- Captura judicial compartilhada. Acessada apenas por sciadv_worker.
-- Um processo monitorado por dois escritórios (autor e réu) é consultado na fonte uma única vez;
-- depois os workers copiam o que interessa para as tabelas de cada escritório (app.andamentos, app.intimacoes).
-- Conteúdo aqui é público (diários oficiais e consultas públicas). Processos em segredo de justiça
-- ficam fora do MVP.

create type ingest.fonte as enum ('djen', 'datajud', 'agregador', 'manual');
create type ingest.status_captura as enum ('pendente', 'processada', 'descartada', 'erro');

-- Fila persistente de payloads brutos: nada recebido é descartado sem registro (RNF-07).
create table ingest.capturas_brutas (
  id              bigint generated always as identity primary key,
  fonte           ingest.fonte not null,
  provedor        text not null,                       -- 'cnj-comunica', 'cnj-datajud', nome do agregador
  id_externo      text not null,                       -- id da publicação/movimento na fonte
  recebido_em     timestamptz not null default now(),
  payload         jsonb not null,
  status          ingest.status_captura not null default 'pendente',
  tentativas      smallint not null default 0,
  erro            text,
  processado_em   timestamptz,
  unique (provedor, id_externo)
);
create index capturas_brutas_pendentes on ingest.capturas_brutas (recebido_em) where status in ('pendente', 'erro');

-- Processos sob monitoramento (cache global por número CNJ).
create table ingest.processos_monitorados (
  numero_cnj        app.numero_cnj primary key,
  tribunal_id       smallint references ref.tribunais(id),
  escritorios_ativos integer not null default 0,       -- quantos escritórios monitoram; 0 = parar de consultar
  ultima_consulta_em timestamptz,
  proxima_consulta_em timestamptz,
  ultimo_erro       text,
  criado_em         timestamptz not null default now()
);
create index processos_monitorados_fila on ingest.processos_monitorados (proxima_consulta_em)
  where escritorios_ativos > 0;

-- Publicações normalizadas e deduplicadas (DJEN, DJe, agregador).
create table ingest.publicacoes (
  id                    bigint generated always as identity primary key,
  hash_dedup            text not null unique,          -- sha256(numero_cnj | data_disponibilizacao | teor normalizado)
  numero_cnj            app.numero_cnj,                -- pode faltar em publicações mal formatadas
  tribunal_id           smallint references ref.tribunais(id),
  orgao                 text,
  tipo_comunicacao      text,                          -- intimação, citação, edital...
  data_disponibilizacao date not null,
  data_publicacao       date,                          -- primeiro dia útil seguinte à disponibilização
  teor                  text not null,
  oabs_citadas          text[] not null default '{}',  -- formato '12345/MG'
  nomes_citados         text[] not null default '{}',
  fontes                jsonb not null default '[]',   -- [{provedor, id_externo, recebido_em}]
  criado_em             timestamptz not null default now()
);
create index publicacoes_data on ingest.publicacoes (data_disponibilizacao);
create index publicacoes_cnj on ingest.publicacoes (numero_cnj);
create index publicacoes_oabs on ingest.publicacoes using gin (oabs_citadas);

-- Movimentações processuais normalizadas pela TPU do CNJ.
create table ingest.movimentacoes (
  id              bigint generated always as identity primary key,
  numero_cnj      app.numero_cnj not null,
  data_hora       timestamptz not null,
  codigo_tpu      integer,                             -- código do movimento na Tabela Processual Unificada
  descricao       text not null,
  complemento     text,
  hash_dedup      text not null,
  fontes          jsonb not null default '[]',
  criado_em       timestamptz not null default now(),
  unique (numero_cnj, hash_dedup)
);
create index movimentacoes_cnj_data on ingest.movimentacoes (numero_cnj, data_hora desc);

-- Saúde das fontes por tribunal: alimenta o aviso de instabilidade na interface.
create type ingest.status_fonte as enum ('ok', 'lenta', 'fora_do_ar');

create table ingest.saude_fontes (
  id              integer generated always as identity primary key,
  provedor        text not null,
  tribunal_id     smallint references ref.tribunais(id),   -- nulo = o provedor inteiro
  status          ingest.status_fonte not null,
  desde           timestamptz not null default now(),
  mensagem        text,
  atualizado_em   timestamptz not null default now(),
  unique nulls not distinct (provedor, tribunal_id)
);
