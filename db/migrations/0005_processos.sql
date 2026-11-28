-- 0005_processos.sql
-- Pessoas (clientes e partes), processos, vínculos, acesso a sigilosos e documentos.

create type app.tipo_pessoa as enum ('fisica', 'juridica');

create table app.pessoas (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo            app.tipo_pessoa not null,
  nome            text not null,
  documento       text check (documento ~ '^([0-9]{11}|[0-9]{14})$'),   -- CPF ou CNPJ só dígitos
  email           text,
  telefone        text,
  eh_cliente      boolean not null default false,
  observacoes     text,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (escritorio_id, id)
);
create unique index pessoas_documento on app.pessoas (escritorio_id, documento) where documento is not null;
create index pessoas_nome on app.pessoas (escritorio_id, lower(nome));
create trigger pessoas_atualizado before update on app.pessoas
  for each row execute function app.tocar_atualizado_em();

create type app.area_direito as enum
  ('civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia',
   'consumidor', 'administrativo', 'empresarial', 'outra');
create type app.status_processo as enum ('ativo', 'suspenso', 'arquivado');
create type app.origem_cadastro as enum ('oab', 'cnj', 'csv', 'manual');

create table app.processos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  numero_cnj      app.numero_cnj not null,
  tribunal_id     smallint references ref.tribunais(id),
  comarca_id      integer references ref.comarcas(id),
  orgao_julgador  text,
  classe          text,
  assunto         text,
  valor_causa     numeric(15, 2),
  area            app.area_direito,
  fase            text,                               -- livre no MVP: conhecimento, recursal, execução...
  status          app.status_processo not null default 'ativo',
  responsavel_id  uuid,
  sigiloso_interno boolean not null default false,    -- visível só para app.processo_acessos (RF-M3.6)
  monitorado      boolean not null default true,      -- RF-M2.3
  origem          app.origem_cadastro not null,
  tags            text[] not null default '{}',
  -- Origem de cada metadado: {"classe":"tribunal","valor_causa":"manual"} (RF-M3.1)
  origem_campos   jsonb not null default '{}',
  ultima_movimentacao_em timestamptz,
  criado_por      uuid,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (escritorio_id, numero_cnj),
  unique (escritorio_id, id),
  foreign key (escritorio_id, responsavel_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index processos_responsavel on app.processos (escritorio_id, responsavel_id) where status = 'ativo';
create index processos_tags on app.processos using gin (tags);
create trigger processos_atualizado before update on app.processos
  for each row execute function app.tocar_atualizado_em();

-- Usuários designados para processos marcados como sigiloso interno.
create table app.processo_acessos (
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid not null,
  usuario_id      uuid not null,
  concedido_por   uuid,
  concedido_em    timestamptz not null default now(),
  primary key (processo_id, usuario_id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);

create type app.polo as enum ('ativo', 'passivo', 'terceiro');

create table app.processo_partes (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid not null,
  pessoa_id       uuid,                               -- preenchido quando a parte é cliente cadastrado
  nome            text not null,                      -- como consta no tribunal
  documento       text,
  polo            app.polo not null,
  eh_cliente      boolean not null default false,
  advogados       jsonb not null default '[]',        -- [{nome, oab, uf}] conforme o tribunal
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id)
);
create index processo_partes_processo on app.processo_partes (processo_id);
create index processo_partes_pessoa on app.processo_partes (pessoa_id) where pessoa_id is not null;

create type app.tipo_relacao as enum ('incidente', 'recurso', 'cumprimento_sentenca', 'apenso', 'outro');

-- Vínculo manual entre processos (RF-M3.5): processo_id = principal.
create table app.processo_relacoes (
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid not null,
  relacionado_id  uuid not null,
  tipo            app.tipo_relacao not null,
  criado_em       timestamptz not null default now(),
  primary key (processo_id, relacionado_id),
  check (processo_id <> relacionado_id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, relacionado_id) references app.processos(escritorio_id, id) on delete cascade
);

-- Cópia, por escritório, das movimentações capturadas em ingest.movimentacoes (timeline, RF-M3.2).
create table app.andamentos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid not null,
  movimentacao_id bigint references ingest.movimentacoes(id),
  data_hora       timestamptz not null,
  codigo_tpu      integer,
  descricao       text not null,
  complemento     text,
  eh_decisao      boolean not null default false,     -- alimenta o filtro "Decisões"
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, movimentacao_id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
create index andamentos_timeline on app.andamentos (processo_id, data_hora desc);

-- Documentos (RF-M3.4) e comprovantes de protocolo (RF-M5.7). Arquivo no S3; aqui só metadados.
create type app.tipo_documento as enum
  ('comprovante_protocolo', 'peca', 'decisao', 'procuracao', 'documento_cliente', 'outro');

create table app.documentos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid,
  tipo            app.tipo_documento not null,
  nome_arquivo    text not null,
  storage_key     text not null unique,               -- chave no bucket; acesso só por URL assinada
  mime_type       text not null,
  tamanho_bytes   bigint not null check (tamanho_bytes between 1 and 52428800),  -- até 50 MB
  sha256          char(64) not null,
  enviado_por     uuid not null,
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, enviado_por) references app.usuarios(escritorio_id, id)
);
create index documentos_processo on app.documentos (processo_id, criado_em desc);
