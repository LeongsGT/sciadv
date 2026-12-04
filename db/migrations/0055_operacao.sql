-- Operação e confiabilidade (backlog 221 a 230).

-- 223: histórico das rotinas de fundo. app.rotinas guarda só a última execução; aqui ficam todas
-- dos últimos 60 dias, para o gráfico de duração e erros da tela Servidor e dados.
create table if not exists app.rotinas_execucoes (
  id           bigint generated always as identity primary key,
  nome         text not null,
  iniciada_em  timestamptz not null,
  duracao_ms   integer not null,
  ok           boolean not null,
  erro         text
);
create index if not exists rotinas_execucoes_nome on app.rotinas_execucoes (nome, iniciada_em desc);
revoke all on app.rotinas_execucoes from public, sciadv_app;
grant select, insert, delete on app.rotinas_execucoes to sciadv_worker;

-- 229: arquivo morto. Processo arquivado há anos (compactar_apos_anos do escritório) tem os
-- andamentos compactados (backlog 130) e o texto extraído dos documentos guardado à parte, fora do
-- índice da busca. A ficha continua abrindo; reativar o processo traz tudo de volta.
alter table app.processos add column if not exists arquivo_morto_em timestamptz;
create index if not exists processos_arquivo_morto on app.processos (escritorio_id) where arquivo_morto_em is not null;

create table if not exists app.documentos_texto_arquivado (
  documento_id  uuid primary key,
  escritorio_id uuid not null references app.escritorios(id),
  texto         text not null,
  arquivado_em  timestamptz not null default now(),
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete cascade
);
alter table app.documentos_texto_arquivado enable row level security;
alter table app.documentos_texto_arquivado force row level security;
drop policy if exists isolamento_escritorio on app.documentos_texto_arquivado;
create policy isolamento_escritorio on app.documentos_texto_arquivado
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, delete on app.documentos_texto_arquivado to sciadv_worker;
grant select, delete on app.documentos_texto_arquivado to sciadv_app;

-- Leva um processo para o arquivo morto. Devolve quantas linhas saíram do dia a dia.
create or replace function app.arquivar_processo(p_processo uuid) returns integer
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  n_andamentos integer;
  n_textos integer;
begin
  n_andamentos := app.compactar_andamentos(p_processo);
  with movidos as (
    insert into app.documentos_texto_arquivado (documento_id, escritorio_id, texto)
    select d.id, d.escritorio_id, d.texto from app.documentos d
     where d.processo_id = p_processo and d.texto is not null
    on conflict (documento_id) do nothing
    returning documento_id
  )
  update app.documentos d set texto = null from movidos m where d.id = m.documento_id;
  get diagnostics n_textos = row_count;
  update app.processos set arquivo_morto_em = now() where id = p_processo and arquivo_morto_em is null;
  return coalesce(n_andamentos, 0) + n_textos;
end $$;
revoke all on function app.arquivar_processo(uuid) from public;
grant execute on function app.arquivar_processo(uuid) to sciadv_worker;

-- Reativar o processo tira do arquivo morto: os textos voltam para a busca.
create or replace function app.tirar_do_arquivo_morto() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
begin
  if old.arquivo_morto_em is not null and new.status <> 'arquivado' then
    update app.documentos d set texto = t.texto
      from app.documentos_texto_arquivado t where t.documento_id = d.id and d.processo_id = new.id;
    delete from app.documentos_texto_arquivado t
     using app.documentos d where t.documento_id = d.id and d.processo_id = new.id;
    new.arquivo_morto_em := null;
  end if;
  return new;
end $$;
drop trigger if exists tirar_do_arquivo_morto on app.processos;
create trigger tirar_do_arquivo_morto before update of status on app.processos
  for each row execute function app.tirar_do_arquivo_morto();

-- 228: limites por escritório (versão hospedada). Sem linha, sem limite. Só o operador da
-- plataforma (papel de sistema) define; o escritório vê os próprios.
create table if not exists app.limites_escritorio (
  escritorio_id        uuid primary key references app.escritorios(id),
  max_usuarios         integer check (max_usuarios is null or max_usuarios > 0),
  max_armazenamento_mb integer check (max_armazenamento_mb is null or max_armazenamento_mb > 0),
  max_ia_mes           integer check (max_ia_mes is null or max_ia_mes > 0),
  atualizado_em        timestamptz not null default now()
);
alter table app.limites_escritorio enable row level security;
alter table app.limites_escritorio force row level security;
drop policy if exists isolamento_escritorio on app.limites_escritorio;
create policy isolamento_escritorio on app.limites_escritorio using (escritorio_id = app.tenant_atual());
grant select on app.limites_escritorio to sciadv_app;
grant select, insert, update, delete on app.limites_escritorio to sciadv_worker;

-- Uso do assistente de IA por mês (limite da 228 e acompanhamento do custo).
create table if not exists app.ia_uso (
  escritorio_id   uuid not null references app.escritorios(id),
  mes             date not null,
  chamadas        integer not null default 0,
  tokens_entrada  bigint not null default 0,
  tokens_saida    bigint not null default 0,
  primary key (escritorio_id, mes)
);
alter table app.ia_uso enable row level security;
alter table app.ia_uso force row level security;
drop policy if exists isolamento_escritorio on app.ia_uso;
create policy isolamento_escritorio on app.ia_uso using (escritorio_id = app.tenant_atual());
grant select on app.ia_uso to sciadv_app;
grant select, insert, update on app.ia_uso to sciadv_worker;

-- Os limites valem em qualquer lugar que grave (são vários: envio, portal, modelos, importação...):
-- a conferência fica no banco.
create or replace function app.conferir_limite_documento() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  v_max integer;
  v_usado bigint;
begin
  select max_armazenamento_mb into v_max from app.limites_escritorio where escritorio_id = new.escritorio_id;
  if v_max is null then return new; end if;
  select coalesce(sum(tamanho_bytes), 0) into v_usado from app.documentos where escritorio_id = new.escritorio_id;
  if v_usado + new.tamanho_bytes > v_max::bigint * 1024 * 1024 then
    raise exception 'Limite de armazenamento do plano atingido (% MB). Apague documentos que não precisa ou fale com o suporte para ampliar.', v_max
      using errcode = '53400';
  end if;
  return new;
end $$;
drop trigger if exists conferir_limite_documento on app.documentos;
create trigger conferir_limite_documento before insert on app.documentos
  for each row execute function app.conferir_limite_documento();

create or replace function app.conferir_limite_usuarios() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  v_max integer;
begin
  if not new.ativo or (tg_op = 'UPDATE' and old.ativo) then return new; end if;
  select max_usuarios into v_max from app.limites_escritorio where escritorio_id = new.escritorio_id;
  if v_max is not null and (select count(*) from app.usuarios where escritorio_id = new.escritorio_id and ativo and id <> new.id) >= v_max then
    raise exception 'Limite de pessoas do plano atingido (%). Desative alguém que saiu ou fale com o suporte para ampliar.', v_max
      using errcode = '53400';
  end if;
  return new;
end $$;
drop trigger if exists conferir_limite_usuarios on app.usuarios;
create trigger conferir_limite_usuarios before insert or update of ativo on app.usuarios
  for each row execute function app.conferir_limite_usuarios();

-- 224: integridade. Lê cada tabela de ponta a ponta (página danificada aparece como erro de
-- leitura) e lista os índices inválidos. Função do dono do banco: as rotinas não leem auth nem
-- audit, mas a conferência precisa passar por todas.
create or replace function app.conferir_integridade()
  returns table (tabela text, linhas bigint, erro text)
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  t record;
begin
  for t in
    select format('%I.%I', n.nspname, c.relname) nome
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname in ('app', 'auth', 'ingest', 'ref', 'audit')
     order by 1
  loop
    tabela := t.nome;
    begin
      execute format('select count(*) from %s', t.nome) into linhas;
      erro := null;
    exception when others then
      linhas := null;
      erro := sqlerrm;
    end;
    return next;
  end loop;
  for t in select indexrelid::regclass::text nome from pg_index where not indisvalid loop
    tabela := t.nome; linhas := null; erro := 'índice inválido';
    return next;
  end loop;
end $$;
revoke all on function app.conferir_integridade() from public;
grant execute on function app.conferir_integridade() to sciadv_worker;
