-- 0020_intimacoes_processos.sql
-- Captura por nome (backlog 44), saúde da captura (49), encerramento e resultado do processo (40),
-- risco e provisão (43) e filtros salvos da lista de processos (36).

-- Nomes monitorados no DJEN: advogado (nomeAdvogado) ou parte/sociedade (nomeParte).
-- O que chega só pelo nome entra como "verificar" (possível homônimo).
create table if not exists app.nomes_monitorados (
  id                       uuid primary key default gen_random_uuid(),
  escritorio_id            uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo                     text not null check (tipo in ('advogado', 'parte')),
  nome                     text not null check (length(nome) between 5 and 200),
  monitorar                boolean not null default true,
  ultima_captura_em        timestamptz,
  ultima_captura_resultado text,
  falhas_seguidas          smallint not null default 0,
  criado_por               uuid not null,
  criado_em                timestamptz not null default now(),
  unique (escritorio_id, tipo, nome),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
alter table app.nomes_monitorados enable row level security;
alter table app.nomes_monitorados force row level security;
drop policy if exists isolamento_escritorio on app.nomes_monitorados;
create policy isolamento_escritorio on app.nomes_monitorados
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update, delete on app.nomes_monitorados to sciadv_app;
grant select, insert, update on app.nomes_monitorados to sciadv_worker;

alter table app.intimacoes add column if not exists nome_monitorado_id uuid references app.nomes_monitorados(id) on delete set null;

-- Falhas seguidas da captura por OAB: a partir de 3, a gestão é avisada.
alter table app.oabs add column if not exists falhas_seguidas smallint not null default 0;

-- Encerramento do processo e avaliação de risco.
alter table app.processos
  add column if not exists resultado text check (resultado is null or resultado in
    ('procedente', 'parcialmente_procedente', 'improcedente', 'acordo', 'extinto_sem_merito', 'desistencia', 'outro')),
  add column if not exists encerrado_em date,
  add column if not exists motivo_encerramento text,
  add column if not exists risco text check (risco is null or risco in ('provavel', 'possivel', 'remoto')),
  add column if not exists valor_provisionado numeric(15, 2) check (valor_provisionado is null or valor_provisionado >= 0);

-- Filtros salvos da lista de processos, por pessoa.
create table if not exists app.filtros_salvos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id      uuid not null default app.usuario_atual(),
  tela            text not null default 'processos',
  nome            text not null check (length(nome) between 2 and 60),
  consulta        text not null check (length(consulta) <= 1000),
  criado_em       timestamptz not null default now(),
  unique (usuario_id, tela, nome),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
alter table app.filtros_salvos enable row level security;
alter table app.filtros_salvos force row level security;
drop policy if exists isolamento_escritorio on app.filtros_salvos;
create policy isolamento_escritorio on app.filtros_salvos
  using (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual())
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update, delete on app.filtros_salvos to sciadv_app;
