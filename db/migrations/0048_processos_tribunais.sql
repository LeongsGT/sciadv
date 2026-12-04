-- 0048_processos_tribunais.sql
-- Processos e tribunais (backlog 151 a 160).

-- 153: processo acompanhado sem ser parte (jurisprudência, concorrente, caso paradigma) ------------
alter table app.processos
  add column if not exists vinculo text not null default 'carteira' check (vinculo in ('carteira', 'acompanhamento')),
  add column if not exists motivo_acompanhamento text check (motivo_acompanhamento is null or length(motivo_acompanhamento) <= 500),
  -- 154: chance de êxito em % (complementa o risco provável/possível/remoto)
  add column if not exists chance_exito smallint check (chance_exito is null or chance_exito between 0 and 100),
  -- 151: última consulta à consulta pública do tribunal (eSAJ)
  add column if not exists consulta_publica_em timestamptz,
  add column if not exists consulta_publica_resultado text;
create index if not exists processos_vinculo on app.processos (escritorio_id, vinculo);

-- 154: histórico da provisão (para o cliente empresa acompanhar a evolução e o balanço) ------------
create table if not exists app.processo_provisoes (
  id            bigint generated always as identity primary key,
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id   uuid not null,
  risco         text,
  valor         numeric(15, 2),
  chance_exito  smallint,
  registrado_por uuid,
  registrado_em timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
create index if not exists processo_provisoes_processo on app.processo_provisoes (processo_id, registrado_em);
alter table app.processo_provisoes enable row level security;
alter table app.processo_provisoes force row level security;
drop policy if exists isolamento_escritorio on app.processo_provisoes;
create policy isolamento_escritorio on app.processo_provisoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.processo_provisoes;
create policy sigilo_interno on app.processo_provisoes as restrictive
  using (exists (select 1 from app.processos p where p.id = processo_id));
grant select, insert on app.processo_provisoes to sciadv_app;
grant select on app.processo_provisoes to sciadv_worker;

create or replace function app.registrar_provisao() returns trigger
language plpgsql security definer set search_path = pg_catalog, app as $$
begin
  if tg_op = 'INSERT' and new.risco is null and new.valor_provisionado is null and new.chance_exito is null then return new; end if;
  insert into app.processo_provisoes (escritorio_id, processo_id, risco, valor, chance_exito, registrado_por)
  values (new.escritorio_id, new.id, new.risco, new.valor_provisionado, new.chance_exito, app.usuario_atual());
  return new;
end $$;
drop trigger if exists provisao_historico on app.processos;
create trigger provisao_historico after insert or update of risco, valor_provisionado, chance_exito on app.processos
  for each row when (pg_trigger_depth() < 1)
  execute function app.registrar_provisao();

-- 157: índices econômicos (Banco Central, SGS) para os cálculos judiciais ------------------------
create table if not exists ref.indices (
  serie   text not null check (serie in ('ipca', 'inpc', 'ipca_e', 'selic', 'igpm')),
  mes     date not null check (extract(day from mes) = 1),
  valor   numeric(12, 6) not null,           -- variação do mês em %
  atualizado_em timestamptz not null default now(),
  primary key (serie, mes)
);
grant select on ref.indices to sciadv_app;
grant select, insert, update on ref.indices to sciadv_worker;

create table if not exists app.calculos (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id   uuid,
  titulo        text not null check (length(titulo) between 3 and 200),
  parametros    jsonb not null,
  resultado     jsonb not null,
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
alter table app.calculos enable row level security;
alter table app.calculos force row level security;
drop policy if exists isolamento_escritorio on app.calculos;
create policy isolamento_escritorio on app.calculos
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.calculos;
create policy sigilo_interno on app.calculos as restrictive
  using (processo_id is null or exists (select 1 from app.processos p where p.id = processo_id));
grant select, insert, delete on app.calculos to sciadv_app;
drop trigger if exists auditoria on app.calculos;
create trigger auditoria after insert or update or delete on app.calculos for each row execute function audit.registrar();

-- 156: julgados guardados no processo ------------------------------------------------------
create table if not exists app.processo_jurisprudencia (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id   uuid not null,
  tribunal      text not null check (length(tribunal) between 2 and 40),
  numero        text check (numero is null or length(numero) <= 120),
  julgado_em    date,
  ementa        text not null check (length(ementa) between 10 and 20000),
  link          text check (link is null or link ~ '^https?://'),
  observacao    text check (observacao is null or length(observacao) <= 2000),
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
alter table app.processo_jurisprudencia enable row level security;
alter table app.processo_jurisprudencia force row level security;
drop policy if exists isolamento_escritorio on app.processo_jurisprudencia;
create policy isolamento_escritorio on app.processo_jurisprudencia
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.processo_jurisprudencia;
create policy sigilo_interno on app.processo_jurisprudencia as restrictive
  using (exists (select 1 from app.processos p where p.id = processo_id));
grant select, insert, delete on app.processo_jurisprudencia to sciadv_app;

-- 160: limites de protocolo por sistema (o escritório ajusta ao que o seu tribunal aceita) -----------
alter table app.escritorios add column if not exists perfis_protocolo jsonb;
