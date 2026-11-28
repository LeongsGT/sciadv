-- 0007_tarefas.sql
-- Delegação, esteiras e comentários (M6).

-- Modelos de esteira (RF-M6.3). Cada escritório recebe cópia dos 6 modelos prontos ao ser criado
-- e pode editar os seus.
create table app.esteira_modelos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  codigo          text not null,                      -- 'contestacao', 'recurso', 'manifestacao'...
  nome            text not null,
  ativo           boolean not null default true,
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, codigo),
  unique (escritorio_id, id)
);

create type app.status_tarefa as enum
  ('bloqueada', 'a_fazer', 'em_elaboracao', 'em_revisao', 'aguardando_protocolo', 'concluida', 'cancelada');

create table app.esteira_modelo_etapas (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  modelo_id       uuid not null,
  ordem           smallint not null check (ordem between 1 and 4),   -- 2 a 4 etapas no MVP
  titulo          text not null,                      -- 'Reunir documentos com o cliente'
  papel_sugerido  app.papel,
  dias_uteis_antes_do_fatal smallint not null check (dias_uteis_antes_do_fatal >= 0),
  status_inicial  app.status_tarefa not null default 'a_fazer',
  checklist       jsonb not null default '[]',
  unique (modelo_id, ordem),
  foreign key (escritorio_id, modelo_id) references app.esteira_modelos(escritorio_id, id) on delete cascade
);

-- Instância de esteira ligada a um prazo.
create table app.esteiras (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  modelo_id       uuid,
  prazo_id        uuid,
  processo_id     uuid not null,
  criado_em       timestamptz not null default now(),
  concluida_em    timestamptz,
  unique (escritorio_id, id),
  foreign key (escritorio_id, modelo_id) references app.esteira_modelos(escritorio_id, id),
  foreign key (escritorio_id, prazo_id) references app.prazos(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id)
);

create table app.tarefas (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid,
  prazo_id        uuid,
  prazo_marco_id  uuid references app.prazo_marcos(id),
  esteira_id      uuid,
  etapa_ordem     smallint,
  depende_de_id   uuid,                               -- etapa anterior da esteira
  titulo          text not null,
  descricao       text,
  responsavel_id  uuid,                               -- nulo = fila "Sem responsável" (RF-M1.4)
  revisor_id      uuid,
  status          app.status_tarefa not null default 'a_fazer',
  prioridade      smallint not null default 2 check (prioridade between 1 and 4),  -- 1 = mais urgente
  data_interna    timestamptz,                        -- quando deve ficar pronta
  checklist       jsonb not null default '[]',        -- [{texto, feito}]
  posicao_kanban  double precision not null default 0, -- ordenação manual dentro da coluna
  devolucoes      smallint not null default 0,        -- RF-M6.4
  estimativa_horas numeric(5, 1),
  concluida_em    timestamptz,
  criado_por      uuid not null,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (escritorio_id, id),
  check ((esteira_id is null) = (etapa_ordem is null)),
  check ((status = 'concluida') = (concluida_em is not null)),
  check (depende_de_id is distinct from id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, prazo_id) references app.prazos(escritorio_id, id),
  foreign key (escritorio_id, esteira_id) references app.esteiras(escritorio_id, id),
  foreign key (escritorio_id, depende_de_id) references app.tarefas(escritorio_id, id),
  foreign key (escritorio_id, responsavel_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, revisor_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index tarefas_responsavel on app.tarefas (escritorio_id, responsavel_id, data_interna)
  where status not in ('concluida', 'cancelada');
create index tarefas_kanban on app.tarefas (escritorio_id, status, posicao_kanban);
create index tarefas_processo on app.tarefas (processo_id);
create index tarefas_dependentes on app.tarefas (depende_de_id) where depende_de_id is not null;
create trigger tarefas_atualizado before update on app.tarefas
  for each row execute function app.tocar_atualizado_em();

-- Ao concluir uma etapa, libera a próxima da esteira (bloqueada → a_fazer).
-- O worker de notificação avisa o novo responsável a partir do evento tarefa.concluida.
create or replace function app.liberar_proxima_etapa() returns trigger
  language plpgsql
as $$
begin
  if new.status = 'concluida' and old.status is distinct from 'concluida' then
    update app.tarefas
       set status = 'a_fazer'
     where depende_de_id = new.id
       and status = 'bloqueada';
  end if;
  return null;
end $$;

create trigger tarefas_liberar_etapa after update of status on app.tarefas
  for each row execute function app.liberar_proxima_etapa();

-- Comentários com @menção (RF-M6.5), em tarefa ou processo.
create table app.comentarios (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  tarefa_id       uuid,
  processo_id     uuid,
  autor_id        uuid not null,
  corpo           text not null check (length(corpo) between 1 and 10000),
  mencoes         uuid[] not null default '{}',
  editado_em      timestamptz,
  criado_em       timestamptz not null default now(),
  check (num_nonnulls(tarefa_id, processo_id) = 1),
  foreign key (escritorio_id, tarefa_id) references app.tarefas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, autor_id) references app.usuarios(escritorio_id, id)
);
create index comentarios_tarefa on app.comentarios (tarefa_id, criado_em) where tarefa_id is not null;
create index comentarios_processo on app.comentarios (processo_id, criado_em) where processo_id is not null;
