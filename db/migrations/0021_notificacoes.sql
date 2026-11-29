-- 0021_notificacoes.sql
-- Notificações (backlog 70, 90, 91, 93): preferências de cada pessoa, e-mail do escritório (SMTP)
-- e controle do resumo diário por e-mail.

create table if not exists app.preferencias_usuario (
  usuario_id          uuid primary key,
  escritorio_id       uuid not null default app.tenant_atual() references app.escritorios(id),
  notificar_windows   boolean not null default true,      -- aviso do sistema (canto da tela)
  som                 boolean not null default true,
  nivel_minimo        app.nivel_alerta not null default 'alto',  -- crítico sempre avisa
  silencio_inicio     time,                               -- ex.: 20:00 (exceto crítico)
  silencio_fim        time,                               -- ex.: 07:00
  email_diario        boolean not null default false,
  email_hora          time not null default '07:00',
  email_enviado_em    date,
  atualizado_em       timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
alter table app.preferencias_usuario enable row level security;
alter table app.preferencias_usuario force row level security;
drop policy if exists isolamento_escritorio on app.preferencias_usuario;
create policy isolamento_escritorio on app.preferencias_usuario
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update on app.preferencias_usuario to sciadv_app;
grant select, insert, update on app.preferencias_usuario to sciadv_worker;

-- Servidor de e-mail do escritório. A senha fica cifrada pela API (AES-256-GCM), nunca em texto.
create table if not exists app.config_email (
  escritorio_id   uuid primary key default app.tenant_atual() references app.escritorios(id),
  host            text not null check (length(host) between 3 and 200),
  porta           integer not null check (porta between 1 and 65535),
  seguro          boolean not null default false,        -- true = TLS direto (465); false = STARTTLS se houver
  usuario         text,
  senha_cifrada   text,
  remetente       text not null check (remetente ~ '@'),
  ativo           boolean not null default true,
  ultimo_teste_em timestamptz,
  ultimo_teste_resultado text,
  atualizado_em   timestamptz not null default now()
);
alter table app.config_email enable row level security;
alter table app.config_email force row level security;
drop policy if exists isolamento_escritorio on app.config_email;
create policy isolamento_escritorio on app.config_email
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Só gestão lê e grava (a senha cifrada nunca sai pela API).
drop policy if exists so_gestao on app.config_email;
create policy so_gestao on app.config_email as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update, delete on app.config_email to sciadv_app;
grant select, update on app.config_email to sciadv_worker;

-- Qualquer pessoa pode saber se o e-mail do escritório está pronto (sem ver a configuração).
create or replace function app.email_configurado() returns boolean
  language sql security definer stable
  set search_path = pg_catalog, app
as $$ select exists (select 1 from app.config_email where escritorio_id = app.tenant_atual() and ativo) $$;
grant execute on function app.email_configurado() to sciadv_app;
