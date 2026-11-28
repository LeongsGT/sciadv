-- 0009_alertas.sql
-- Alertas multicanal, ciência e escalonamento (M8).

create type app.nivel_alerta as enum ('critico', 'alto', 'medio', 'informativo');
create type app.canal_alerta as enum ('email', 'whatsapp', 'push', 'sino');
create type app.status_entrega as enum ('pendente', 'enviada', 'entregue', 'lida', 'falhou', 'suprimida');

create table app.alertas (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  destinatario_id uuid not null,
  nivel           app.nivel_alerta not null,
  tipo            text not null,                      -- 'prazo_fatal_24h', 'nova_intimacao', 'tarefa_devolvida', 'audiencia_2h'...
  titulo          text not null,
  corpo           text not null,
  -- Objeto de origem (no máximo um)
  processo_id     uuid,
  prazo_id        uuid,
  tarefa_id       uuid,
  intimacao_id    uuid,
  evento_id       uuid,
  chave_dedup     text not null,                      -- evita alerta repetido: 'prazo_fatal_24h:<prazo_id>'
  -- Escalonamento (RF-M8.4)
  escalado_de_id  uuid references app.alertas(id),
  nivel_escalonamento smallint not null default 0,    -- 0 = responsável, 1 = coordenador, 2 = sócio
  escalonar_em    timestamptz,                        -- quando escalar se não houver ciência
  escalonado_em   timestamptz,
  ciente_em       timestamptz,                        -- RF-M8.3
  ciente_via      app.canal_alerta,
  lido_em         timestamptz,
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, destinatario_id, chave_dedup),
  check (num_nonnulls(prazo_id, tarefa_id, intimacao_id, evento_id) <= 1),
  check (nivel in ('critico', 'alto') or escalonar_em is null),
  foreign key (escritorio_id, destinatario_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, prazo_id) references app.prazos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, tarefa_id) references app.tarefas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, intimacao_id) references app.intimacoes(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, evento_id) references app.eventos(escritorio_id, id) on delete cascade
);
-- Sino do usuário
create index alertas_usuario on app.alertas (destinatario_id, criado_em desc);
-- Varredura do escalonador a cada 15 minutos
create index alertas_a_escalar on app.alertas (escalonar_em)
  where ciente_em is null and escalonado_em is null and escalonar_em is not null;

create table app.alerta_entregas (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  alerta_id       uuid not null references app.alertas(id) on delete cascade,
  canal           app.canal_alerta not null,
  status          app.status_entrega not null default 'pendente',
  agendada_para   timestamptz not null default now(),  -- adiada pelo horário de silêncio ou pelo boletim das 08h
  id_provedor     text,                                -- wamid do WhatsApp, message-id do e-mail
  tentativas      smallint not null default 0,
  erro            text,
  enviada_em      timestamptz,
  atualizada_em   timestamptz not null default now(),
  unique (alerta_id, canal)
);
create index alerta_entregas_fila on app.alerta_entregas (agendada_para) where status = 'pendente';
create index alerta_entregas_provedor on app.alerta_entregas (id_provedor) where id_provedor is not null;

-- Preferência de canal por nível (RF-M8.2). Alerta crítico não pode ser desligado.
create table app.preferencias_alerta (
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id      uuid not null,
  nivel           app.nivel_alerta not null,
  canal           app.canal_alerta not null,
  ativo           boolean not null,
  primary key (usuario_id, nivel, canal),
  check (nivel <> 'critico' or ativo),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- Inscrições de Web Push por navegador.
create table app.inscricoes_push (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id      uuid not null,
  endpoint        text not null unique,
  chave_p256dh    text not null,
  chave_auth      text not null,
  user_agent      text,
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
