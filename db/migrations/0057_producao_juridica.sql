-- Produção jurídica (backlog 241 a 250).

-- 241: peças redigidas no app, com versões.
create table if not exists app.pecas (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  titulo         text not null check (length(titulo) between 3 and 200),
  tipo_peca      text not null default 'outra' check (tipo_peca in ('peticao_inicial', 'contestacao', 'replica', 'recurso', 'contrarrazoes', 'manifestacao', 'outra')),
  modelo_id      uuid,
  texto          text not null default '' check (length(texto) <= 500000),
  versao         integer not null default 1,
  status         text not null default 'rascunho' check (status in ('rascunho', 'finalizada')),
  documento_id   uuid,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_por uuid not null default app.usuario_atual(),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id)
);
create index if not exists pecas_processo on app.pecas (processo_id, atualizado_em desc);
alter table app.pecas enable row level security;
alter table app.pecas force row level security;
drop policy if exists isolamento_escritorio on app.pecas;
create policy isolamento_escritorio on app.pecas using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.pecas;
create policy sigilo_interno on app.pecas as restrictive using (exists (select 1 from app.processos p where p.id = processo_id));
grant select, insert, update, delete on app.pecas to sciadv_app;

create table if not exists app.pecas_versoes (
  id            bigint generated always as identity primary key,
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  peca_id       uuid not null references app.pecas(id) on delete cascade,
  versao        integer not null,
  texto         text not null,
  autor         uuid not null default app.usuario_atual(),
  em            timestamptz not null default now(),
  unique (peca_id, versao)
);
alter table app.pecas_versoes enable row level security;
alter table app.pecas_versoes force row level security;
drop policy if exists isolamento_escritorio on app.pecas_versoes;
create policy isolamento_escritorio on app.pecas_versoes using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.pecas_versoes;
create policy sigilo_interno on app.pecas_versoes as restrictive using (exists (select 1 from app.pecas p where p.id = peca_id));
grant select, insert on app.pecas_versoes to sciadv_app;
grant usage on all sequences in schema app to sciadv_app;

-- 244 e 247: biblioteca do escritório: teses, trechos e julgados, com busca.
create table if not exists app.biblioteca (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo          text not null check (tipo in ('tese', 'trecho', 'julgado')),
  titulo        text not null check (length(titulo) between 3 and 300),
  texto         text not null check (length(texto) between 10 and 50000),
  area          text check (area is null or length(area) <= 40),
  etiquetas     text[] not null default '{}',
  tribunal      text check (tribunal is null or length(tribunal) <= 40),
  numero        text check (numero is null or length(numero) <= 120),
  relator       text check (relator is null or length(relator) <= 200),
  julgado_em    date,
  link          text check (link is null or link ~ '^https?://'),
  usos          integer not null default 0,
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  busca         tsvector generated always as (
    to_tsvector('simple', app.sem_acento(titulo || ' ' || texto || ' ' || coalesce(tribunal, '') || ' ' || coalesce(numero, '')))) stored,
  check (tipo <> 'julgado' or tribunal is not null)
);
create index if not exists biblioteca_busca on app.biblioteca using gin (busca);
alter table app.biblioteca enable row level security;
alter table app.biblioteca force row level security;
drop policy if exists isolamento_escritorio on app.biblioteca;
create policy isolamento_escritorio on app.biblioteca using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update, delete on app.biblioteca to sciadv_app;

-- 248: lista de conferência de protocolo por tipo de peça (a do escritório troca a padrão) e o registro de cada conferência.
create table if not exists app.checklists_protocolo (
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo_peca     text not null,
  itens         text[] not null check (cardinality(itens) between 1 and 40),
  atualizado_em timestamptz not null default now(),
  primary key (escritorio_id, tipo_peca)
);
alter table app.checklists_protocolo enable row level security;
alter table app.checklists_protocolo force row level security;
drop policy if exists isolamento_escritorio on app.checklists_protocolo;
create policy isolamento_escritorio on app.checklists_protocolo using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update, delete on app.checklists_protocolo to sciadv_app;

create table if not exists app.protocolo_conferencias (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id   uuid not null,
  tipo_peca     text not null,
  itens         jsonb not null,
  completa      boolean not null,
  conferido_por uuid not null default app.usuario_atual(),
  conferido_em  timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id)
);
alter table app.protocolo_conferencias enable row level security;
alter table app.protocolo_conferencias force row level security;
drop policy if exists isolamento_escritorio on app.protocolo_conferencias;
create policy isolamento_escritorio on app.protocolo_conferencias using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert on app.protocolo_conferencias to sciadv_app;

-- 249: alvarás e levantamentos, do pedido ao repasse ao cliente.
create table if not exists app.alvaras (
  id                     uuid primary key default gen_random_uuid(),
  escritorio_id          uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id            uuid not null,
  pessoa_id              uuid,
  descricao              text not null check (length(descricao) between 3 and 300),
  valor_pedido           numeric(14, 2) check (valor_pedido is null or valor_pedido > 0),
  pedido_em              date not null,
  expedido_em            date,
  numero_alvara          text check (numero_alvara is null or length(numero_alvara) <= 80),
  levantado_em           date,
  valor_levantado        numeric(14, 2) check (valor_levantado is null or valor_levantado > 0),
  honorarios_percentual  numeric(5, 2) check (honorarios_percentual is null or honorarios_percentual between 0 and 100),
  honorarios_valor       numeric(14, 2),
  repasse_valor          numeric(14, 2),
  repassado_em           date,
  lancamento_honorarios_id uuid,
  status                 text not null default 'pedido' check (status in ('pedido', 'expedido', 'levantado', 'repassado', 'cancelado')),
  observacao             text check (observacao is null or length(observacao) <= 1000),
  criado_por             uuid not null default app.usuario_atual(),
  criado_em              timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id)
);
create index if not exists alvaras_processo on app.alvaras (processo_id);
alter table app.alvaras enable row level security;
alter table app.alvaras force row level security;
drop policy if exists isolamento_escritorio on app.alvaras;
create policy isolamento_escritorio on app.alvaras using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.alvaras;
create policy sigilo_interno on app.alvaras as restrictive using (exists (select 1 from app.processos p where p.id = processo_id));
grant select, insert, update on app.alvaras to sciadv_app;
grant select on app.alvaras to sciadv_worker;
drop trigger if exists auditar on app.alvaras;
create trigger auditar after insert or update or delete on app.alvaras for each row execute function audit.registrar();

-- 250: pedido de documentos ao cliente pelo portal, item por item.
create table if not exists app.pedidos_documentos (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id     uuid not null,
  processo_id   uuid,
  titulo        text not null check (length(titulo) between 3 and 200),
  prazo         date,
  status        text not null default 'aberto' check (status in ('aberto', 'concluido', 'cancelado')),
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id)
);
alter table app.pedidos_documentos enable row level security;
alter table app.pedidos_documentos force row level security;
drop policy if exists isolamento_escritorio on app.pedidos_documentos;
create policy isolamento_escritorio on app.pedidos_documentos using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update on app.pedidos_documentos to sciadv_app;
grant select, update on app.pedidos_documentos to sciadv_worker;

create table if not exists app.pedidos_documentos_itens (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  pedido_id     uuid not null references app.pedidos_documentos(id) on delete cascade,
  ordem         smallint not null,
  descricao     text not null check (length(descricao) between 2 and 300),
  documento_id  uuid,
  recebido_em   timestamptz
);
alter table app.pedidos_documentos_itens enable row level security;
alter table app.pedidos_documentos_itens force row level security;
drop policy if exists isolamento_escritorio on app.pedidos_documentos_itens;
create policy isolamento_escritorio on app.pedidos_documentos_itens using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update on app.pedidos_documentos_itens to sciadv_app;
grant select, update on app.pedidos_documentos_itens to sciadv_worker;
