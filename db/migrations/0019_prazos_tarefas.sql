-- 0019_prazos_tarefas.sql
-- Calendário do escritório (feriados locais e portarias de suspensão, backlog 52 e 53),
-- comarca do processo, dupla conferência e reabertura de prazo (54, 57) e tarefas recorrentes (61).

-- Calendário do escritório -----------------------------------------------------------
-- O calendário de referência (ref.calendario_eventos) traz só o que é nacional e certo.
-- Feriados estaduais/municipais e portarias entram aqui, cadastrados pelo próprio escritório,
-- sempre com a fonte, porque um dia errado muda o vencimento.
create table if not exists app.calendario_escritorio (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  descricao       text not null check (length(descricao) between 3 and 300),
  efeito          ref.efeito_calendario not null,
  data_inicio     date not null,
  data_fim        date not null,
  abrangencia     text not null check (abrangencia in ('todos', 'uf', 'tribunal', 'comarca')),
  uf              app.uf,
  tribunal_id     smallint references ref.tribunais(id),
  comarca         text,                                -- nome da comarca/município, comparado sem acento e caixa
  fonte           text,                                -- lei, portaria, ato (com link se houver)
  criado_por      uuid not null,
  criado_em       timestamptz not null default now(),
  check (data_fim >= data_inicio),
  check (data_fim - data_inicio <= 400),
  check ((abrangencia = 'uf') = (uf is not null)),
  check (abrangencia not in ('tribunal', 'comarca') or tribunal_id is not null),
  check ((abrangencia = 'comarca') = (comarca is not null)),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index if not exists calendario_escritorio_periodo on app.calendario_escritorio (escritorio_id, data_inicio, data_fim);

alter table app.calendario_escritorio enable row level security;
alter table app.calendario_escritorio force row level security;
drop policy if exists isolamento_escritorio on app.calendario_escritorio;
create policy isolamento_escritorio on app.calendario_escritorio
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update, delete on app.calendario_escritorio to sciadv_app;
grant select on app.calendario_escritorio to sciadv_worker;
drop trigger if exists auditoria on app.calendario_escritorio;
create trigger auditoria after insert or update or delete on app.calendario_escritorio
  for each row execute function audit.registrar();

-- Comarca do processo (texto livre; também casa com o calendário do escritório).
alter table app.processos add column if not exists comarca text;

create or replace function app.normalizar(t text) returns text
  language sql immutable
as $$ select lower(translate(trim(coalesce(t, '')), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')) $$;

-- Eventos que valem para um processo: os de referência + os do escritório.
-- p_escritorio explícito para quem roda sem tenant (rotinas de sistema).
create or replace function app.eventos_calendario(p_tribunal_id smallint, p_comarca_id integer, p_comarca text,
                                                  p_de date, p_ate date, p_escritorio uuid default null)
  returns table (id text, descricao text, efeito ref.efeito_calendario, data_inicio date, data_fim date, origem text)
  language sql stable
as $$
  select e.id::text, e.descricao, e.efeito, e.data_inicio, e.data_fim, 'referencia'
    from ref.eventos_aplicaveis(p_tribunal_id, p_comarca_id, p_de, p_ate) e
  union all
  select 'esc-' || c.id, c.descricao, c.efeito, c.data_inicio, c.data_fim, 'escritorio'
    from app.calendario_escritorio c
   where c.escritorio_id = coalesce(p_escritorio, app.tenant_atual())
     and c.data_inicio <= p_ate and c.data_fim >= p_de
     and (   c.abrangencia = 'todos'
          or (c.abrangencia = 'uf' and c.uf = (select t.uf from ref.tribunais t where t.id = p_tribunal_id))
          or (c.abrangencia = 'tribunal' and c.tribunal_id = p_tribunal_id)
          or (c.abrangencia = 'comarca' and c.tribunal_id = p_tribunal_id
              and app.normalizar(c.comarca) = app.normalizar(p_comarca) and app.normalizar(p_comarca) <> ''))
   order by 4
$$;
grant execute on function app.eventos_calendario(smallint, integer, text, date, date, uuid), app.normalizar(text) to sciadv_app, sciadv_worker;

-- Prazos: dupla conferência e reabertura justificada ------------------------------------
alter table app.prazos
  add column if not exists conferido_por uuid,
  add column if not exists conferido_em timestamptz,
  add column if not exists reaberto_por uuid,
  add column if not exists reaberto_em timestamptz,
  add column if not exists justificativa_reabertura text;

-- Tarefas recorrentes: ao concluir, a API cria a próxima ocorrência.
alter table app.tarefas
  add column if not exists recorrencia text check (recorrencia is null or recorrencia in ('diaria', 'semanal', 'quinzenal', 'mensal')),
  add column if not exists recorrencia_ate date,
  add column if not exists recorrente_de_id uuid;

-- Modelos de esteira editáveis pelo escritório (backlog 63): até 8 etapas.
alter table app.esteira_modelo_etapas drop constraint if exists esteira_modelo_etapas_ordem_check;
alter table app.esteira_modelo_etapas add constraint esteira_modelo_etapas_ordem_check check (ordem between 1 and 8);
