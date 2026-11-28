-- 0001_fundacao.sql
-- Schemas, papéis de banco, contexto de sessão e funções utilitárias.
--
-- Schemas:
--   ref     dados de referência globais mantidos pela equipe SciAdv (tribunais, calendário forense)
--   ingest  captura judicial compartilhada entre escritórios (um processo é capturado uma única vez)
--   app     dados dos escritórios, isolados por Row-Level Security (escritorio_id)
--   auth    credenciais; nunca expostas ao papel da API
--   audit   trilha de auditoria imutável

create schema if not exists ref;
create schema if not exists ingest;
create schema if not exists app;
create schema if not exists auth;
create schema if not exists audit;

-- Papéis de banco (NOLOGIN). Os usuários de login de cada serviço recebem um destes papéis:
--   sciadv_app     API web. Sujeito a RLS em todas as tabelas de escritório. Nunca BYPASSRLS.
--   sciadv_worker  workers de captura, fan-out de intimações, alertas e escalonamento.
--                  Precisa ler/escrever entre escritórios, por isso tem BYPASSRLS.
--                  Credencial separada, nunca usada pela API.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'sciadv_app') then
    create role sciadv_app nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'sciadv_worker') then
    create role sciadv_worker nologin bypassrls;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Contexto de sessão
-- A API abre uma transação por requisição e executa, antes de qualquer consulta:
--   select set_config('app.tenant_id', '<uuid>', true),
--          set_config('app.user_id',   '<uuid>', true),
--          set_config('app.ip',        '<ip>',   true);
-- O terceiro argumento "true" limita o valor à transação (compatível com PgBouncer em modo transaction).
-- Sem tenant definido, as funções retornam NULL e as políticas de RLS não retornam linha alguma.
-- ---------------------------------------------------------------------------

create or replace function app.tenant_atual() returns uuid
  language sql stable
as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create or replace function app.usuario_atual() returns uuid
  language sql stable
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function app.ip_atual() returns inet
  language sql stable
as $$ select nullif(current_setting('app.ip', true), '')::inet $$;

-- Mantém atualizado_em em toda tabela que tiver a coluna.
create or replace function app.tocar_atualizado_em() returns trigger
  language plpgsql
as $$
begin
  new.atualizado_em := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Número CNJ (Resolução CNJ 65/2008): NNNNNNN-DD.AAAA.J.TR.OOOO
-- Armazenado sempre com 20 dígitos, sem máscara.
-- DV = 98 - (NNNNNNN AAAA J TR OOOO 00 mod 97)
-- ---------------------------------------------------------------------------

create or replace function app.cnj_valido(numero text) returns boolean
  language sql immutable strict
as $$
  select numero ~ '^[0-9]{20}$'
     and 98 - mod((substr(numero, 1, 7) || substr(numero, 10, 4) || substr(numero, 14, 1)
                   || substr(numero, 15, 2) || substr(numero, 17, 4) || '00')::numeric, 97)
         = substr(numero, 8, 2)::int
$$;

create or replace function app.cnj_formatar(numero text) returns text
  language sql immutable strict
as $$
  select substr(numero, 1, 7) || '-' || substr(numero, 8, 2) || '.' || substr(numero, 10, 4) || '.'
      || substr(numero, 14, 1) || '.' || substr(numero, 15, 2) || '.' || substr(numero, 17, 4)
$$;

-- Aceita o número com ou sem máscara e devolve só os dígitos.
create or replace function app.cnj_normalizar(numero text) returns text
  language sql immutable strict
as $$ select regexp_replace(numero, '[^0-9]', '', 'g') $$;

create domain app.numero_cnj as char(20)
  check (app.cnj_valido(value));

create domain app.uf as char(2)
  check (value in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB',
                   'PR','PE','PI','RJ','RN','RS','RO','RR','SC','SE','SP','TO'));
