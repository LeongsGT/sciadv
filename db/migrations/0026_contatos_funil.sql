-- 0026_contatos_funil.sql
-- Clientes e contatos (backlog 25, 28, 29, 30, 31): contatos reutilizáveis (parte contrária, advogado
-- adverso, perito, testemunha, correspondente), envolvidos no processo, chave de nome para o conflito
-- de interesses e o funil de captação.

-- 1. Contatos -----------------------------------------------------------------------
-- Contato é uma pessoa que não é cliente (eh_cliente = false). Um cliente também pode ter categorias.
alter table app.pessoas
  add column if not exists categorias text[] not null default '{}',
  add column if not exists oab text check (oab is null or oab ~ '^[0-9]{1,7}[A-Z]?/[A-Z]{2}$');
do $$ begin
  alter table app.pessoas add constraint pessoas_categorias_validas
    check (categorias <@ array['parte_contraria', 'advogado_adverso', 'perito', 'testemunha', 'correspondente', 'outro']::text[]);
exception when duplicate_object then null; end $$;

-- Quem mais atua no processo além das partes: advogado da outra parte, perito, testemunha, correspondente.
create table if not exists app.processo_contatos (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  pessoa_id      uuid not null,
  papel          text not null check (papel in ('advogado_adverso', 'perito', 'testemunha', 'correspondente', 'outro')),
  observacao     text check (observacao is null or length(observacao) <= 300),
  criado_em      timestamptz not null default now(),
  primary key (processo_id, pessoa_id, papel),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id)
);
alter table app.processo_contatos enable row level security;
alter table app.processo_contatos force row level security;
drop policy if exists isolamento_escritorio on app.processo_contatos;
create policy isolamento_escritorio on app.processo_contatos
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.processo_contatos;
create policy sigilo_interno on app.processo_contatos as restrictive
  using (exists (select 1 from app.processos p where p.id = processo_contatos.processo_id));
grant select, insert, update, delete on app.processo_contatos to sciadv_app;
grant select on app.processo_contatos to sciadv_worker;

-- 2. Conflito de interesses (backlog 30) -----------------------------------------------
-- Nome comparável: sem acento, minúsculo, só letras e números, sem sufixos societários.
create or replace function app.nome_chave(t text) returns text
  language sql immutable parallel safe
as $$
  select nullif(regexp_replace(
           regexp_replace(app.sem_acento(t), '\m(ltda|me|epp|eireli|s ?a|s/a|sa|cia|companhia)\M', ' ', 'g'),
           '[^a-z0-9]+', '', 'g'), '')
$$;
create index if not exists pessoas_nome_chave on app.pessoas (escritorio_id, app.nome_chave(nome));
create index if not exists partes_nome_chave on app.processo_partes (escritorio_id, app.nome_chave(nome));
create index if not exists partes_documento on app.processo_partes (escritorio_id, documento) where documento is not null;

-- 3. Funil de captação (backlog 31) -----------------------------------------------------
create table if not exists app.oportunidades (
  id               uuid primary key default gen_random_uuid(),
  escritorio_id    uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id        uuid not null,
  titulo           text not null check (length(trim(titulo)) between 3 and 200),
  area             app.area_direito,
  origem           text check (origem is null or origem in ('indicacao', 'site', 'redes_sociais', 'cliente_antigo', 'parceiro', 'evento', 'outro')),
  etapa            text not null default 'lead' check (etapa in ('lead', 'proposta', 'fechado', 'perdido')),
  valor_estimado   numeric(14, 2) check (valor_estimado is null or valor_estimado >= 0),
  responsavel_id   uuid,
  proximo_contato  date,
  observacoes      text check (observacoes is null or length(observacoes) <= 5000),
  motivo_perda     text check (motivo_perda is null or length(motivo_perda) <= 500),
  fechado_em       timestamptz,
  criado_por       uuid not null default app.usuario_atual(),
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, responsavel_id) references app.usuarios(escritorio_id, id)
);
create index if not exists oportunidades_etapa on app.oportunidades (escritorio_id, etapa, atualizado_em desc);
drop trigger if exists oportunidades_atualizado on app.oportunidades;
create trigger oportunidades_atualizado before update on app.oportunidades for each row execute function app.tocar_atualizado_em();
drop trigger if exists auditoria on app.oportunidades;
create trigger auditoria after insert or update or delete on app.oportunidades for each row execute function audit.registrar();
alter table app.oportunidades enable row level security;
alter table app.oportunidades force row level security;
drop policy if exists isolamento_escritorio on app.oportunidades;
create policy isolamento_escritorio on app.oportunidades
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update on app.oportunidades to sciadv_app;
revoke delete on app.oportunidades from sciadv_app;
grant select on app.oportunidades to sciadv_worker;
