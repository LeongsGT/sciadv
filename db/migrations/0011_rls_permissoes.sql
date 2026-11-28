-- 0011_rls_permissoes.sql
-- Row-Level Security e privilégios (RNF-03).
--
-- Camadas:
--   1. Isolamento por escritório: toda tabela de app.* só mostra linhas de app.tenant_atual().
--   2. Sigilo interno: processo sigiloso (e tudo que pende dele) só aparece para quem está em
--      app.processo_acessos. Política RESTRICTIVE, somada à camada 1.
--   3. Permissões por papel (RBAC) ficam na API, exceto as travas críticas, que estão em triggers
--      (baixa de prazo sem comprovante, reabertura de prazo) e na leitura da auditoria.
--
-- FORCE ROW LEVEL SECURITY faz a RLS valer também para o dono das tabelas.
-- Só sciadv_worker (BYPASSRLS) enxerga entre escritórios.
--
-- Fluxo para marcar um processo como sigiloso: inserir o acesso do usuário em
-- app.processo_acessos ANTES de ligar sigiloso_interno; senão a própria atualização é recusada.

-- 1. Isolamento por escritório ------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables tb
        on tb.table_schema = c.table_schema and tb.table_name = c.table_name
     where c.table_schema = 'app'
       and c.column_name = 'escritorio_id'
       and tb.table_type = 'BASE TABLE'
       and c.table_name <> 'tipos_prazo'
  loop
    execute format('alter table app.%I enable row level security', t.table_name);
    execute format('alter table app.%I force row level security', t.table_name);
    execute format(
      'create policy isolamento_escritorio on app.%I
         using (escritorio_id = app.tenant_atual())
         with check (escritorio_id = app.tenant_atual())', t.table_name);
  end loop;
end $$;

alter table app.escritorios enable row level security;
alter table app.escritorios force row level security;
create policy isolamento_escritorio on app.escritorios
  using (id = app.tenant_atual())
  with check (id = app.tenant_atual());

-- Tipos de prazo: modelos globais visíveis a todos; escrita só nos do próprio escritório.
alter table app.tipos_prazo enable row level security;
alter table app.tipos_prazo force row level security;
create policy leitura on app.tipos_prazo for select
  using (escritorio_id is null or escritorio_id = app.tenant_atual());
create policy insercao on app.tipos_prazo for insert
  with check (escritorio_id = app.tenant_atual());
create policy alteracao on app.tipos_prazo for update
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
create policy exclusao on app.tipos_prazo for delete
  using (escritorio_id = app.tenant_atual());

-- 2. Sigilo interno ------------------------------------------------------------
create policy sigilo_interno on app.processos as restrictive
  using (not sigiloso_interno
         or exists (select 1 from app.processo_acessos a
                     where a.processo_id = processos.id
                       and a.usuario_id = app.usuario_atual()));

-- Tabelas que pendem de um processo: a linha só aparece se o processo aparece.
-- A subconsulta em app.processos já passa pela RLS (inclusive pelo sigilo).
do $$
declare
  t text;
begin
  foreach t in array array['processo_partes', 'processo_relacoes', 'andamentos', 'documentos',
                           'intimacoes', 'prazos', 'tarefas', 'esteiras', 'comentarios',
                           'eventos', 'alertas']
  loop
    execute format(
      'create policy sigilo_interno on app.%I as restrictive
         using (processo_id is null
                or exists (select 1 from app.processos p where p.id = %I.processo_id))', t, t);
  end loop;
end $$;

-- 3. Leitura da auditoria: só sócio e coordenador, do próprio escritório ----------
alter table audit.logs enable row level security;
alter table audit.logs force row level security;
create policy leitura_gestores on audit.logs for select
  using (escritorio_id = app.tenant_atual()
         and app.papel_atual() in ('socio_admin', 'coordenador'));
-- O trigger audit.registrar é SECURITY DEFINER; a política abaixo libera só a inserção dele.
create policy insercao_trigger on audit.logs for insert with check (true);

-- 4. Privilégios ----------------------------------------------------------------
revoke all on schema app, ref, ingest, auth, audit from public;
revoke all on all tables in schema app, ref, ingest, auth, audit from public;

-- API
grant usage on schema app, ref, audit, auth to sciadv_app;
grant select on all tables in schema ref to sciadv_app;
grant select, insert, update, delete on all tables in schema app to sciadv_app;
grant select on audit.logs to sciadv_app;
grant execute on function auth.dados_login(text), auth.usuario_por_identidade(text, text) to sciadv_app;
-- Registros que nunca são apagados pela API: prazos são cancelados, intimações arquivadas.
revoke delete on app.prazos, app.intimacoes, app.andamentos from sciadv_app;
-- Tabelas de credenciais: nenhum acesso direto pela API.
revoke all on all tables in schema auth from sciadv_app;

-- Workers
grant usage on schema app, ref, ingest, audit to sciadv_worker;
grant select on all tables in schema ref to sciadv_worker;
grant select, insert, update, delete on all tables in schema ingest to sciadv_worker;
grant select, insert, update on all tables in schema app to sciadv_worker;

-- Tabelas criadas em migrações futuras herdam os mesmos privilégios.
alter default privileges in schema app grant select, insert, update, delete on tables to sciadv_app;
alter default privileges in schema app grant select, insert, update on tables to sciadv_worker;
alter default privileges in schema ref grant select on tables to sciadv_app, sciadv_worker;
alter default privileges in schema ingest grant select, insert, update, delete on tables to sciadv_worker;
