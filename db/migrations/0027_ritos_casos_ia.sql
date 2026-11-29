-- 0027_ritos_casos_ia.sql
-- Processos e prazos (backlog 41, 42, 51, 55, 59): rito do processo (regras de prazo), casos sem
-- número CNJ (consultivo, administrativo, extrajudicial), classificação das intimações e o
-- assistente de IA do escritório (resumo dos andamentos e classificação), com chave própria.

-- 1. Rito e tipo de caso ------------------------------------------------------------
alter table app.processos
  add column if not exists rito text not null default 'comum'
    check (rito in ('comum', 'juizado_especial', 'juizado_fazenda', 'trabalhista', 'penal')),
  add column if not exists tipo_caso text not null default 'judicial'
    check (tipo_caso in ('judicial', 'consultivo', 'administrativo', 'extrajudicial')),
  add column if not exists resumo_ia text,
  add column if not exists resumo_ia_em timestamptz;

-- Casos sem número CNJ usam um número interno no formato CNJ com segmento 0 (que não existe no
-- Judiciário, então nunca colide nem é capturado): NNNNNNN-DD.AAAA.0.00.0000. Na tela: "Caso 12/2026".
create or replace function app.cnj_formatar(numero text) returns text
  language sql immutable strict
as $$
  select case when substr(numero, 14, 1) = '0'
              then 'Caso ' || coalesce(nullif(ltrim(substr(numero, 1, 7), '0'), ''), '0') || '/' || substr(numero, 10, 4)
              else substr(numero, 1, 7) || '-' || substr(numero, 8, 2) || '.' || substr(numero, 10, 4) || '.'
                   || substr(numero, 14, 1) || '.' || substr(numero, 15, 2) || '.' || substr(numero, 17, 4) end
$$;

-- 2. Classificação das intimações (backlog 51) -----------------------------------------
alter table app.intimacoes
  add column if not exists classificacao text check (classificacao is null or classificacao in
    ('sentenca', 'acordao', 'decisao', 'despacho', 'audiencia', 'pauta', 'citacao', 'manifestacao', 'outro')),
  add column if not exists classificacao_origem text check (classificacao_origem is null or classificacao_origem in ('regras', 'ia'));
create index if not exists intimacoes_sem_classificacao on app.intimacoes (criado_em) where classificacao is null;

-- 3. Assistente de IA do escritório --------------------------------------------------------
create table if not exists app.config_ia (
  escritorio_id        uuid primary key default app.tenant_atual() references app.escritorios(id),
  chave_cifrada        text not null,                 -- chave da API da Anthropic, cifrada pela API
  ativo                boolean not null default true,
  classificar_com_ia   boolean not null default false, -- intimações que as regras não classificam
  atualizado_em        timestamptz not null default now()
);
alter table app.config_ia enable row level security;
alter table app.config_ia force row level security;
drop policy if exists isolamento_escritorio on app.config_ia;
create policy isolamento_escritorio on app.config_ia
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.config_ia;
create policy so_gestao on app.config_ia as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() = 'socio_admin');
grant select, insert, update, delete on app.config_ia to sciadv_app;
grant select on app.config_ia to sciadv_worker;

-- Qualquer pessoa sabe se o assistente está ligado (sem ver a chave).
create or replace function app.ia_configurada() returns boolean
  language sql stable security definer
  set search_path = pg_catalog, app
as $$ select exists (select 1 from app.config_ia where escritorio_id = app.tenant_atual() and ativo) $$;
grant execute on function app.ia_configurada() to sciadv_app;
