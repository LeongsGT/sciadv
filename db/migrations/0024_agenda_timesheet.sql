-- 0024_agenda_timesheet.sql
-- Agenda e tarefas (backlog 65, 71, 72, 73, 74, 85): compromissos recorrentes (séries), salas do
-- escritório, link de assinatura da agenda (iCal) e o timesheet com cronômetro.

-- 1. Salas do escritório ----------------------------------------------------------
create table if not exists app.salas (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 2 and 80),
  capacidade     smallint check (capacidade is null or capacidade between 1 and 500),
  ativa          boolean not null default true,
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, id),
  unique (escritorio_id, nome)
);
alter table app.salas enable row level security;
alter table app.salas force row level security;
drop policy if exists isolamento_escritorio on app.salas;
create policy isolamento_escritorio on app.salas
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Todos veem e reservam; só sócio e coordenação cadastram e alteram salas.
drop policy if exists gestao_cria on app.salas;
create policy gestao_cria on app.salas as restrictive for insert
  with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists gestao_altera on app.salas;
create policy gestao_altera on app.salas as restrictive for update
  using (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update on app.salas to sciadv_app;
revoke delete on app.salas from sciadv_app;
grant select on app.salas to sciadv_worker;

-- 2. Compromissos: sala e série (recorrência) -------------------------------------
alter table app.eventos
  add column if not exists sala_id      uuid,
  add column if not exists serie_id     uuid,
  add column if not exists recorrencia  text check (recorrencia is null or recorrencia in ('diaria', 'semanal', 'quinzenal', 'mensal'));
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'eventos_sala_fk') then
    alter table app.eventos add constraint eventos_sala_fk foreign key (escritorio_id, sala_id) references app.salas(escritorio_id, id);
  end if;
end $$;
create index if not exists eventos_serie on app.eventos (serie_id, inicio) where serie_id is not null;
create index if not exists eventos_sala on app.eventos (sala_id, inicio) where sala_id is not null and cancelado_em is null;

-- 3. Link de assinatura da agenda (iCal) --------------------------------------------
create table if not exists app.agenda_feeds (
  usuario_id     uuid primary key,
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  token_hash     text not null unique,
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
alter table app.agenda_feeds enable row level security;
alter table app.agenda_feeds force row level security;
drop policy if exists isolamento_escritorio on app.agenda_feeds;
create policy isolamento_escritorio on app.agenda_feeds
  using (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual())
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update, delete on app.agenda_feeds to sciadv_app;

-- Quem é o dono do link (o programa de agenda chama sem sessão; só o hash do token fica guardado).
create or replace function app.feed_por_token(p_hash text) returns table (usuario_id uuid, escritorio_id uuid)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select f.usuario_id, f.escritorio_id from app.agenda_feeds f
    join app.usuarios u on u.id = f.usuario_id and u.ativo
   where f.token_hash = p_hash
$$;
grant execute on function app.feed_por_token(text) to sciadv_app;

-- 4. Timesheet ------------------------------------------------------------------------
create table if not exists app.apontamentos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null default app.usuario_atual(),
  processo_id    uuid,
  tarefa_id      uuid,
  descricao      text check (descricao is null or length(descricao) <= 500),
  data           date not null,
  minutos        integer check (minutos is null or minutos between 1 and 1440),  -- nulo = cronômetro rodando
  iniciado_em    timestamptz,                                                    -- só enquanto roda
  faturavel      boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check ((minutos is null) = (iniciado_em is not null)),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, tarefa_id) references app.tarefas(escritorio_id, id)
);
create unique index if not exists apontamentos_um_rodando on app.apontamentos (usuario_id) where minutos is null;
create index if not exists apontamentos_periodo on app.apontamentos (escritorio_id, data);
drop trigger if exists apontamentos_atualizado on app.apontamentos;
create trigger apontamentos_atualizado before update on app.apontamentos
  for each row execute function app.tocar_atualizado_em();
drop trigger if exists auditoria on app.apontamentos;
create trigger auditoria after insert or update or delete on app.apontamentos
  for each row execute function audit.registrar();

alter table app.apontamentos enable row level security;
alter table app.apontamentos force row level security;
drop policy if exists isolamento_escritorio on app.apontamentos;
create policy isolamento_escritorio on app.apontamentos
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.apontamentos;
create policy sigilo_interno on app.apontamentos as restrictive
  using (processo_id is null or exists (select 1 from app.processos p where p.id = apontamentos.processo_id));
-- Cada um lança e altera as próprias horas; quem tem a permissão de relatórios vê as de todos.
drop policy if exists dono_ou_gestao on app.apontamentos;
create policy dono_ou_gestao on app.apontamentos as restrictive
  using (usuario_id = app.usuario_atual() or app.pode('relatorios'))
  with check (usuario_id = app.usuario_atual());
grant select, insert, update, delete on app.apontamentos to sciadv_app;
grant select on app.apontamentos to sciadv_worker;
