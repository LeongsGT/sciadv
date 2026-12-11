-- 0083_biblioteca_area.sql
-- Biblioteca de peças por área, mantida por quem é da área (backlog 381). A biblioteca e os modelos
-- já tinham área (0066); falta dizer quem cuida de cada área. Quem cuida recebe aviso do que entra
-- na área e pode tirar o que estiver errado, além de quem criou e da gestão.
create table if not exists app.biblioteca_curadores (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  area           app.area_direito not null,
  curador_id     uuid not null,
  definido_por   uuid not null default app.usuario_atual(),
  definido_em    timestamptz not null default now(),
  primary key (escritorio_id, area),
  foreign key (escritorio_id, curador_id) references app.usuarios(escritorio_id, id) on delete cascade
);
alter table app.biblioteca_curadores enable row level security;
alter table app.biblioteca_curadores force row level security;
drop policy if exists isolamento_escritorio on app.biblioteca_curadores;
create policy isolamento_escritorio on app.biblioteca_curadores
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Quem cuida de cada área é decisão da gestão; todos leem.
drop policy if exists so_gestao on app.biblioteca_curadores;
create policy so_gestao on app.biblioteca_curadores as restrictive for all
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update, delete on app.biblioteca_curadores to sciadv_app;
drop trigger if exists auditoria on app.biblioteca_curadores;
create trigger auditoria after insert or update or delete on app.biblioteca_curadores for each row execute function audit.registrar();
