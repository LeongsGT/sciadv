-- Lançamento e implantação (backlog 201 a 210).

-- 201 e 204: o que o sócio marcou à mão na implantação ("testado", "feito" ou "dispensado").
-- Os passos que o sistema consegue ver sozinho (OAB cadastrada, cópia externa ligada...) não
-- precisam de marca; a marca serve para o que só gente confere (piloto, prazos com advogado).
create table if not exists app.implantacao_marcas (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  chave          text not null check (chave ~ '^[a-z_:]{3,60}$'),
  situacao       text not null check (situacao in ('feito', 'testado', 'dispensado')),
  observacao     text check (observacao is null or length(observacao) <= 1000),
  marcado_por    uuid not null default app.usuario_atual(),
  marcado_em     timestamptz not null default now(),
  primary key (escritorio_id, chave),
  foreign key (escritorio_id, marcado_por) references app.usuarios(escritorio_id, id)
);
alter table app.implantacao_marcas enable row level security;
alter table app.implantacao_marcas force row level security;
drop policy if exists isolamento_escritorio on app.implantacao_marcas;
create policy isolamento_escritorio on app.implantacao_marcas
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update, delete on app.implantacao_marcas to sciadv_app;

-- 207: aceite dos termos de uso e da política de privacidade, por versão.
create table if not exists app.termos_aceites (
  usuario_id     uuid not null default app.usuario_atual(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  versao         text not null check (length(versao) between 3 and 40),
  ip             inet default app.ip_atual(),
  aceito_em      timestamptz not null default now(),
  primary key (usuario_id, versao),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
alter table app.termos_aceites enable row level security;
alter table app.termos_aceites force row level security;
drop policy if exists isolamento_escritorio on app.termos_aceites;
create policy isolamento_escritorio on app.termos_aceites
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Cada um grava só o próprio aceite; a gestão consulta todos.
drop policy if exists proprio_aceite on app.termos_aceites;
create policy proprio_aceite on app.termos_aceites as restrictive for insert
  with check (usuario_id = app.usuario_atual());
grant select, insert on app.termos_aceites to sciadv_app;

-- 209: a última versão do app cujas novidades a pessoa já viu.
create table if not exists app.novidades_vistas (
  usuario_id     uuid primary key default app.usuario_atual(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  versao         text not null check (length(versao) between 1 and 40),
  visto_em       timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
alter table app.novidades_vistas enable row level security;
alter table app.novidades_vistas force row level security;
drop policy if exists isolamento_escritorio on app.novidades_vistas;
create policy isolamento_escritorio on app.novidades_vistas
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists propria on app.novidades_vistas;
create policy propria on app.novidades_vistas as restrictive
  using (usuario_id = app.usuario_atual()) with check (usuario_id = app.usuario_atual());
grant select, insert, update on app.novidades_vistas to sciadv_app;

-- 208: pedido de ajuda ao suporte, com código do caso e a resposta trazida de volta.
alter table app.sugestoes drop constraint if exists sugestoes_tipo_check;
alter table app.sugestoes add constraint sugestoes_tipo_check check (tipo in ('sugestao', 'problema', 'elogio', 'ajuda'));
alter table app.sugestoes add column if not exists codigo text unique check (codigo is null or codigo ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$');
alter table app.sugestoes add column if not exists resposta text check (resposta is null or length(resposta) <= 10000);
alter table app.sugestoes add column if not exists respondida_em timestamptz;
grant update (resposta, respondida_em) on app.sugestoes to sciadv_worker;
grant select on app.sugestoes to sciadv_worker;

-- 205: apaga o escritório de demonstração (e as filiais criadas a partir dele) por inteiro.
-- As tabelas não têm "on delete cascade" de propósito; aqui a ordem é descoberta pelo próprio
-- banco: cada passada apaga o que já pode ser apagado, até não sobrar nada. A trilha de auditoria
-- continua (é só inserção) e registra cada linha apagada.
create or replace function app.apagar_demonstracao() returns integer
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  v_demo   constant uuid := '5c1ad000-0000-4000-8000-000000000001';
  v_ids    uuid[];
  v_total  integer := 0;
  v_n      integer;
  v_volta  integer := 0;
  v_resto  integer;
  t        record;
begin
  select array_agg(e.id) into v_ids from app.escritorios e
   where e.id = v_demo
      or (e.grupo_id is not null and e.grupo_id = (select d.grupo_id from app.escritorios d where d.id = v_demo));
  if v_ids is null then return 0; end if;
  -- Sem contexto de escritório: as políticas de acesso não se aplicam ao dono da função, mas os
  -- gatilhos que leem o contexto (auditoria) gravam o escritório de cada linha.
  perform set_config('app.tenant_id', '', true);
  perform set_config('app.user_id', '', true);

  loop
    v_volta := v_volta + 1;
    v_n := 0;
    -- Tabelas sem escritorio_id que apontam para linhas da demonstração (ex.: credenciais).
    for t in
      select c.conrelid::regclass filho, a.attname col_filho, c.confrelid::regclass pai, af.attname col_pai
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        join pg_attribute af on af.attrelid = c.confrelid and af.attnum = c.confkey[1]
       where c.contype = 'f' and cardinality(c.conkey) = 1
         and exists (select 1 from pg_attribute x where x.attrelid = c.confrelid and x.attname = 'escritorio_id' and not x.attisdropped)
         and not exists (select 1 from pg_attribute x where x.attrelid = c.conrelid and x.attname = 'escritorio_id' and not x.attisdropped)
         and c.conrelid::regclass::text not like 'audit.%'
    loop
      begin
        execute format('delete from %s where %I in (select %I from %s where escritorio_id = any($1))', t.filho, t.col_filho, t.col_pai, t.pai) using v_ids;
        get diagnostics v_resto = row_count;
        v_n := v_n + v_resto;
      exception when foreign_key_violation then null;
      end;
    end loop;
    -- Tabelas com escritorio_id.
    for t in
      select c.oid::regclass tabela
        from pg_class c join pg_namespace s on s.oid = c.relnamespace
       where c.relkind in ('r', 'p') and s.nspname in ('app', 'auth', 'ingest')
         and c.oid <> 'app.escritorios'::regclass
         and exists (select 1 from pg_attribute x where x.attrelid = c.oid and x.attname = 'escritorio_id' and not x.attisdropped)
    loop
      begin
        execute format('delete from %s where escritorio_id = any($1)', t.tabela) using v_ids;
        get diagnostics v_resto = row_count;
        v_n := v_n + v_resto;
      exception when foreign_key_violation then null;
      end;
    end loop;
    v_total := v_total + v_n;
    begin
      delete from app.escritorios where id = any(v_ids);
      get diagnostics v_resto = row_count;
      v_total := v_total + v_resto;
      exit;
    exception when foreign_key_violation then
      if v_n = 0 or v_volta > 40 then
        raise exception 'Não foi possível apagar a demonstração: %', sqlerrm using errcode = '23503';
      end if;
    end;
  end loop;
  return v_total;
end $$;
revoke all on function app.apagar_demonstracao() from public;
grant execute on function app.apagar_demonstracao() to sciadv_worker;
