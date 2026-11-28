-- 0004_escritorios_usuarios.sql
-- Escritório (tenant), usuários, OABs monitoradas e credenciais.

create table app.escritorios (
  id              uuid primary key default gen_random_uuid(),
  nome            text not null,
  cnpj            char(14) check (cnpj ~ '^[0-9]{14}$'),
  plano           text not null default 'piloto',      -- solo, pro, scale, enterprise, piloto
  fuso_horario    text not null default 'America/Sao_Paulo',
  -- Marcos internos padrão gerados para todo prazo fatal (RF-M5.6), em dias úteis antes do vencimento.
  marcos_padrao   jsonb not null default
    '[{"tipo":"minuta","dias_antes":4},{"tipo":"revisao","dias_antes":2},{"tipo":"protocolo","dias_antes":1,"hora_limite":"16:00"}]',
  -- Escalonamento (RF-M8.4)
  escalonar_critico_apos interval not null default interval '4 hours',
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);
create trigger escritorios_atualizado before update on app.escritorios
  for each row execute function app.tocar_atualizado_em();

create type app.papel as enum ('socio_admin', 'coordenador', 'associado', 'estagiario');

create table app.usuarios (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  nome            text not null,
  email           text not null,
  telefone_whatsapp text check (telefone_whatsapp ~ '^\+[0-9]{10,15}$'),  -- E.164
  papel           app.papel not null,
  ativo           boolean not null default true,
  silencio_inicio time not null default '21:00',       -- fora deste horário, só alertas críticos (RF-M8.6)
  silencio_fim    time not null default '07:00',
  convidado_por   uuid references app.usuarios(id),
  ultimo_acesso_em timestamptz,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (escritorio_id, id)                           -- alvo de FKs compostas (garante mesmo escritório)
);
-- No MVP cada e-mail pertence a um único escritório.
create unique index usuarios_email on app.usuarios (lower(email));
create trigger usuarios_atualizado before update on app.usuarios
  for each row execute function app.tocar_atualizado_em();

-- Papel do usuário da sessão, lido do banco (nunca confiado ao que a API envia).
create or replace function app.papel_atual() returns app.papel
  language sql stable
as $$ select papel from app.usuarios where id = app.usuario_atual() and ativo $$;

create table app.convites (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  email           text not null,
  papel           app.papel not null,
  token_hash      text not null unique,                -- só o hash do token vai para o banco
  expira_em       timestamptz not null default now() + interval '7 days',
  aceito_em       timestamptz,
  revogado_em     timestamptz,
  criado_por      uuid not null,
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);

-- OABs cujas publicações o escritório recebe (RF-M2.1, RF-M4.5).
create table app.oabs (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id      uuid,                                -- advogado do escritório dono da OAB, se usuário
  numero          text not null check (numero ~ '^[0-9]{1,7}[A-Z]?$'),
  uf              app.uf not null,
  nome_advogado   text not null,
  variacoes_nome  text[] not null default '{}',        -- grafias aceitas no filtro anti-homônimo
  monitorar       boolean not null default true,
  importacao_status text not null default 'pendente'
    check (importacao_status in ('pendente', 'em_andamento', 'concluida', 'erro')),
  importacao_total  integer,
  importacao_feitos integer,
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, uf, numero),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);

-- ---------------------------------------------------------------------------
-- Credenciais: schema auth, sem grant para sciadv_app.
-- O login acontece antes de existir tenant na sessão, então a API usa funções
-- SECURITY DEFINER que devolvem só o necessário.
-- ---------------------------------------------------------------------------

create table auth.credenciais (
  usuario_id        uuid primary key references app.usuarios(id) on delete cascade,
  senha_hash        text,                              -- argon2id; nulo se só usa login Google/Microsoft
  totp_segredo_cifrado bytea,                          -- cifrado com chave do KMS pela aplicação
  totp_ativado_em   timestamptz,
  tentativas_falhas smallint not null default 0,
  bloqueado_ate     timestamptz,
  atualizado_em     timestamptz not null default now()
);

create table auth.identidades_externas (
  provedor        text not null check (provedor in ('google', 'microsoft')),
  sujeito         text not null,                       -- "sub" do provedor
  usuario_id      uuid not null references app.usuarios(id) on delete cascade,
  criado_em       timestamptz not null default now(),
  primary key (provedor, sujeito)
);

create or replace function auth.dados_login(p_email text)
  returns table (usuario_id uuid, escritorio_id uuid, papel app.papel, ativo boolean,
                 senha_hash text, exige_2fa boolean, totp_ativo boolean, bloqueado_ate timestamptz)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.id, u.escritorio_id, u.papel, u.ativo, c.senha_hash,
         u.papel = 'socio_admin', c.totp_ativado_em is not null, c.bloqueado_ate
    from app.usuarios u
    left join auth.credenciais c on c.usuario_id = u.id
   where lower(u.email) = lower(p_email)
$$;

create or replace function auth.usuario_por_identidade(p_provedor text, p_sujeito text)
  returns table (usuario_id uuid, escritorio_id uuid, papel app.papel, ativo boolean)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.id, u.escritorio_id, u.papel, u.ativo
    from auth.identidades_externas i
    join app.usuarios u on u.id = i.usuario_id
   where i.provedor = p_provedor and i.sujeito = p_sujeito
$$;
