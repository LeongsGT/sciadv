-- 0008_agenda.sql
-- Agenda e audiências (M7) e sincronização com Google Calendar.

create type app.tipo_evento as enum ('audiencia', 'reuniao', 'pericia', 'diligencia', 'sustentacao_oral', 'outro');
create type app.modalidade_evento as enum ('presencial', 'virtual', 'hibrida');

create table app.eventos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid,
  intimacao_id    uuid,                               -- quando criado a partir da triagem
  tipo            app.tipo_evento not null,
  titulo          text not null,
  inicio          timestamptz not null,
  fim             timestamptz not null,
  modalidade      app.modalidade_evento,
  endereco        text,
  link_sala       text check (link_sala is null or link_sala ~ '^https://'),
  observacoes     text,
  cancelado_em    timestamptz,
  criado_por      uuid not null,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (escritorio_id, id),
  check (fim > inicio),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, intimacao_id) references app.intimacoes(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index eventos_periodo on app.eventos (escritorio_id, inicio) where cancelado_em is null;
create trigger eventos_atualizado before update on app.eventos
  for each row execute function app.tocar_atualizado_em();

create table app.evento_participantes (
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  evento_id       uuid not null,
  usuario_id      uuid not null,
  google_event_id text,                               -- id do evento espelhado no calendário do participante
  primary key (evento_id, usuario_id),
  foreign key (escritorio_id, evento_id) references app.eventos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
create index evento_participantes_usuario on app.evento_participantes (usuario_id);

-- Conexão OAuth por usuário (RF-M7.3). Token cifrado pela aplicação com chave do KMS.
create table app.calendarios_externos (
  usuario_id      uuid primary key,
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  provedor        text not null default 'google' check (provedor in ('google')),
  calendario_id   text not null default 'primary',
  refresh_token_cifrado bytea not null,
  sync_token      text,                               -- sincronização incremental
  ultima_sync_em  timestamptz,
  status          text not null default 'ativo' check (status in ('ativo', 'revogado', 'erro')),
  erro            text,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- Horários ocupados vindos do Google, para avisar conflito ao agendar.
create table app.bloqueios_externos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id      uuid not null,
  id_externo      text not null,
  inicio          timestamptz not null,
  fim             timestamptz not null,
  unique (usuario_id, id_externo),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
create index bloqueios_externos_periodo on app.bloqueios_externos (usuario_id, inicio, fim);
