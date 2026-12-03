-- 0041_acesso_plataforma.sql
-- Acesso de fora do escritório (backlog 14), login com Google ou Microsoft (backlog 21) e modo
-- offline do app de desktop com sincronização quando o servidor volta (backlog 13).
--
-- Acesso de fora: a mesma interface web, publicada por um túnel (Tailscale ou Cloudflare Tunnel).
-- O escritório decide se aceita: desligado (padrão), só para quem tem verificação em duas etapas,
-- ou liberado. A interface marca cada pedido como "de fora" pelo endereço usado (ver apps/web/src/lib/origem.ts).

alter table app.escritorios add column if not exists acesso_externo text not null default 'bloqueado'
  check (acesso_externo in ('bloqueado', 'com_2fa', 'liberado'));

-- Login com Google ou Microsoft (OpenID Connect). O escritório registra o app no Google Cloud ou
-- no Microsoft Entra e cola aqui o ID e o segredo do cliente (o segredo vai cifrado pela API).
create table if not exists app.login_externo (
  escritorio_id             uuid primary key default app.tenant_atual() references app.escritorios(id),
  google_client_id          text,
  google_segredo_cifrado    text,
  microsoft_client_id       text,
  microsoft_segredo_cifrado text,
  microsoft_tenant          text not null default 'organizations' check (microsoft_tenant ~ '^[A-Za-z0-9.-]{3,100}$'),
  atualizado_em             timestamptz not null default now()
);
alter table app.login_externo enable row level security;
alter table app.login_externo force row level security;
drop policy if exists isolamento_escritorio on app.login_externo;
create policy isolamento_escritorio on app.login_externo
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.login_externo;
create policy so_gestao on app.login_externo as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() = 'socio_admin');
grant select, insert, update, delete on app.login_externo to sciadv_app;

-- Tela de entrada (sem sessão): quais escritórios desta instalação aceitam Google ou Microsoft.
create or replace function auth.provedores_login()
  returns table (escritorio_id uuid, escritorio text, provedor text)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select e.id, e.nome, p.provedor
    from app.login_externo l
    join app.escritorios e on e.id = l.escritorio_id
    cross join lateral (values ('google', l.google_client_id is not null and l.google_segredo_cifrado is not null),
                               ('microsoft', l.microsoft_client_id is not null and l.microsoft_segredo_cifrado is not null)) p(provedor, ok)
   where p.ok
   order by e.nome, p.provedor
$$;
grant execute on function auth.provedores_login() to sciadv_app;

-- Configuração do provedor para o login (sem sessão ainda): ID, segredo cifrado e tenant.
create or replace function auth.config_login_externo(p_escritorio uuid, p_provedor text)
  returns table (client_id text, segredo_cifrado text, tenant text)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select case p_provedor when 'google' then l.google_client_id else l.microsoft_client_id end,
         case p_provedor when 'google' then l.google_segredo_cifrado else l.microsoft_segredo_cifrado end,
         l.microsoft_tenant
    from app.login_externo l where l.escritorio_id = p_escritorio
$$;
grant execute on function auth.config_login_externo(uuid, text) to sciadv_app;

-- Política de acesso de fora do escritório, para o login (antes da sessão).
create or replace function auth.acesso_externo(p_escritorio uuid) returns text
  language sql stable security definer
  set search_path = pg_catalog, app
as $$ select acesso_externo from app.escritorios where id = p_escritorio $$;
grant execute on function auth.acesso_externo(uuid) to sciadv_app;

-- Modo offline: o que o app de desktop criou sem servidor chega uma vez só (id gerado no computador).
create table if not exists app.offline_sincronizados (
  id             uuid primary key,
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  tipo           text not null check (tipo in ('tarefa')),
  criado_offline timestamptz not null,
  recebido_em    timestamptz not null default now(),
  resultado_id   uuid,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
alter table app.offline_sincronizados enable row level security;
alter table app.offline_sincronizados force row level security;
drop policy if exists isolamento_escritorio on app.offline_sincronizados;
create policy isolamento_escritorio on app.offline_sincronizados
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert on app.offline_sincronizados to sciadv_app;

-- Novos eventos de acesso na trilha de auditoria.
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso', p_usuario::text, 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
end $$;
