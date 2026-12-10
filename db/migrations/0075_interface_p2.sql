-- 0075_interface_p2.sql
-- Interface e uso diário — P2 (backlog 458 e 463):
-- 1. Histórico pessoal dos últimos itens abertos/editados por pessoa (458)
-- 2. Presença simultânea no mesmo processo para evitar sobrescrever trabalho (463)

-- 1. Histórico pessoal (458) -------------------------------------------------------------------
create table if not exists app.historico_pessoal (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id    uuid not null default app.usuario_atual(),
  tipo          text not null check (tipo in ('processo', 'cliente', 'documento', 'peca', 'prazo', 'tela')),
  alvo_id       uuid,
  titulo        text not null check (length(trim(titulo)) between 1 and 200),
  caminho       text not null check (length(trim(caminho)) between 1 and 300),
  acao          text not null default 'abriu' check (acao in ('abriu', 'editou')),
  visto_em      timestamptz not null default now(),
  unique (usuario_id, caminho),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

create index if not exists historico_pessoal_recente
  on app.historico_pessoal (escritorio_id, usuario_id, visto_em desc);

alter table app.historico_pessoal enable row level security;
alter table app.historico_pessoal force row level security;
drop policy if exists isolamento_escritorio on app.historico_pessoal;
create policy isolamento_escritorio on app.historico_pessoal
  using (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual())
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update, delete on app.historico_pessoal to sciadv_app;
grant select, insert, update, delete on app.historico_pessoal to sciadv_worker;

-- 2. Presença simultânea no processo (463) -----------------------------------------------------
create table if not exists app.presenca_processo (
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id   uuid not null,
  usuario_id    uuid not null default app.usuario_atual(),
  usuario_nome  text not null check (length(trim(usuario_nome)) between 1 and 200),
  visto_em      timestamptz not null default now(),
  primary key (processo_id, usuario_id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

create index if not exists presenca_processo_visto
  on app.presenca_processo (escritorio_id, processo_id, visto_em desc);

alter table app.presenca_processo enable row level security;
alter table app.presenca_processo force row level security;
drop policy if exists isolamento_escritorio on app.presenca_processo;
create policy isolamento_escritorio on app.presenca_processo
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update, delete on app.presenca_processo to sciadv_app;
grant select, insert, update, delete on app.presenca_processo to sciadv_worker;
