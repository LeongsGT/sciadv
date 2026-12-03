-- 0045_infraestrutura.sql
-- Infraestrutura e dados (backlog 121 a 130).

-- 124: estado que antes ficava na memória da API (logins com Google/Microsoft em andamento,
-- limites de tentativas). Sobrevive a uma reinicialização da API e vale para mais de um processo.
create table if not exists app.estado_temporario (
  chave     text primary key,
  valor     jsonb not null default '{}',
  expira_em timestamptz not null
);
create index if not exists estado_temporario_expira on app.estado_temporario (expira_em);
revoke all on app.estado_temporario from public, sciadv_app;
grant select, insert, update, delete on app.estado_temporario to sciadv_worker;

-- 126: última execução de cada rotina de fundo (captura, OCR, cobranças, cópia externa...).
create table if not exists app.rotinas (
  nome            text primary key,
  iniciada_em     timestamptz,
  terminada_em    timestamptz,
  ok              boolean,
  erro            text,
  duracao_ms      integer,
  execucoes       bigint not null default 0,
  falhas_seguidas integer not null default 0
);
revoke all on app.rotinas from public, sciadv_app;
grant select, insert, update on app.rotinas to sciadv_worker;

-- 121 e 125: configuração da instalação (vale para o computador servidor, não para um escritório):
-- cópia externa do backup e armazenamento dos anexos. Segredos cifrados pela API (cifra.ts).
create table if not exists app.config_instalacao (
  chave          text primary key,
  valor          jsonb not null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid
);
revoke all on app.config_instalacao from public, sciadv_app;
grant select, insert, update, delete on app.config_instalacao to sciadv_worker;

-- 130: andamentos de processos arquivados há anos ficam compactados numa linha só (jsonb, que o
-- Postgres comprime). Nada se perde: a tela do processo continua mostrando, e reativar o processo
-- devolve os andamentos para a tabela normal.
alter table app.escritorios add column if not exists compactar_apos_anos smallint default 5
  check (compactar_apos_anos is null or compactar_apos_anos between 1 and 50);

create table if not exists app.andamentos_compactados (
  processo_id   uuid primary key,
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  quantidade    integer not null,
  dados         jsonb not null,
  compactado_em timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
alter table app.andamentos_compactados enable row level security;
alter table app.andamentos_compactados force row level security;
drop policy if exists isolamento_escritorio on app.andamentos_compactados;
create policy isolamento_escritorio on app.andamentos_compactados
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Processo sigiloso: só quem enxerga o processo (a RLS de app.processos vale dentro da política).
drop policy if exists sigilo_interno on app.andamentos_compactados;
create policy sigilo_interno on app.andamentos_compactados as restrictive
  using (exists (select 1 from app.processos p where p.id = processo_id));
grant select, insert, delete on app.andamentos_compactados to sciadv_app, sciadv_worker;
grant select, insert, delete on app.andamentos to sciadv_worker;

create or replace function app.compactar_andamentos(p_processo uuid) returns integer
language plpgsql as $$
declare
  n integer;
begin
  select count(*) into n from app.andamentos where processo_id = p_processo;
  if n = 0 then return 0; end if;
  insert into app.andamentos_compactados (processo_id, escritorio_id, quantidade, dados)
  select p_processo, a.escritorio_id, count(*), jsonb_agg(to_jsonb(a) order by a.data_hora)
    from app.andamentos a where a.processo_id = p_processo group by a.escritorio_id
  on conflict (processo_id) do update
     set quantidade = app.andamentos_compactados.quantidade + excluded.quantidade,
         dados = app.andamentos_compactados.dados || excluded.dados,
         compactado_em = now();
  delete from app.andamentos where processo_id = p_processo;
  return n;
end $$;

create or replace function app.descompactar_andamentos(p_processo uuid) returns integer
language plpgsql as $$
declare
  d jsonb;
  n integer;
begin
  delete from app.andamentos_compactados where processo_id = p_processo returning dados into d;
  if d is null then return 0; end if;
  insert into app.andamentos select * from jsonb_populate_recordset(null::app.andamentos, d) on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function app.compactar_andamentos(uuid), app.descompactar_andamentos(uuid) from public;
grant execute on function app.compactar_andamentos(uuid) to sciadv_worker;
grant execute on function app.descompactar_andamentos(uuid) to sciadv_app, sciadv_worker;

-- Reativar um processo arquivado devolve os andamentos compactados.
create or replace function app.processo_reativado() returns trigger
language plpgsql as $$
begin
  perform app.descompactar_andamentos(new.id);
  return new;
end $$;
drop trigger if exists descompactar_ao_reativar on app.processos;
create trigger descompactar_ao_reativar after update of status on app.processos
  for each row when (old.status = 'arquivado' and new.status <> 'arquivado')
  execute function app.processo_reativado();
