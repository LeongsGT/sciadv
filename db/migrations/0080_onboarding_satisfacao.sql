-- 0080_onboarding_satisfacao.sql
-- Onboarding do novo colaborador (backlog 356): a trilha por papel já existia (196). Aqui entram a
-- lista de acessos que a gestão libera e o primeiro caso acompanhado por um colega.

create table if not exists app.onboarding_acessos (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  item           text not null check (item in ('email', 'certificado', 'tribunais', 'pasta_rede', 'whatsapp')),
  liberado_em    timestamptz not null default now(),
  liberado_por   uuid not null default app.usuario_atual(),
  primary key (usuario_id, item),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

create table if not exists app.onboarding_caso (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid primary key,
  processo_id    uuid not null,
  mentor_id      uuid not null,
  definido_por   uuid not null default app.usuario_atual(),
  definido_em    timestamptz not null default now(),
  concluido_em   timestamptz,
  concluido_por  uuid,
  nota           text check (nota is null or length(nota) <= 1000),
  check (mentor_id <> usuario_id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, mentor_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);

do $$
declare t text;
begin
  foreach t in array array['onboarding_acessos', 'onboarding_caso'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- Satisfação do cliente empresa ao sócio responsável (backlog 399): registro do envio mensal, para
-- não mandar o mesmo mês duas vezes ao mesmo cliente.
create table if not exists app.satisfacao_envios (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  mes            date not null check (extract(day from mes) = 1),
  enviado_em     timestamptz not null default now(),
  destinatarios  integer not null default 0,
  primary key (escritorio_id, pessoa_id, mes),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);
alter table app.satisfacao_envios enable row level security;
alter table app.satisfacao_envios force row level security;
drop policy if exists isolamento_escritorio on app.satisfacao_envios;
create policy isolamento_escritorio on app.satisfacao_envios
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update, delete on app.satisfacao_envios to sciadv_app;
