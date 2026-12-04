-- Clientes, atendimento e comunicação (backlog 181 a 190).
-- As páginas abertas ao público (pré-cadastro, portal, avaliação, agendamento e contato) passam
-- pela API com o papel do sistema e sempre dentro do escritório que o link (ou o endereço) indica.

-- 181: pré-cadastro que o cliente preenche por um link ----------------------------------------
create table if not exists app.pre_cadastros (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  token_hash      text not null unique,
  nome_sugerido   text check (nome_sugerido is null or length(nome_sugerido) <= 200),
  pessoa_id       uuid,                                  -- link para atualizar um cliente que já existe
  status          text not null default 'aberto' check (status in ('aberto', 'enviado', 'aprovado', 'cancelado')),
  dados           jsonb,                                  -- o que o cliente preencheu
  arquivos        jsonb not null default '[]',           -- [{nome, chave, mime, tamanho, sha256}]
  expira_em       timestamptz not null,
  enviado_em      timestamptz,
  aprovado_em     timestamptz,
  aprovado_por    uuid,
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id)
);

-- 182 e 184: mensagens com o cliente (portal e WhatsApp) ------------------------------------
create table if not exists app.mensagens_cliente (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  processo_id    uuid,
  canal          text not null check (canal in ('portal', 'whatsapp', 'email')),
  direcao        text not null check (direcao in ('entrada', 'saida')),
  texto          text not null check (length(texto) between 1 and 5000),
  autor_id       uuid,                                   -- quem do escritório escreveu (saída)
  externo_id     text,                                   -- id da mensagem no WhatsApp
  erro           text,
  lida_em        timestamptz,
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id)
);
create index if not exists mensagens_cliente_pessoa on app.mensagens_cliente (pessoa_id, criado_em desc);
create index if not exists mensagens_cliente_nao_lidas on app.mensagens_cliente (escritorio_id) where direcao = 'entrada' and lida_em is null;
create unique index if not exists mensagens_cliente_externo on app.mensagens_cliente (canal, externo_id) where externo_id is not null;

alter table app.config_whatsapp add column if not exists app_secret_cifrado text;
alter table app.config_whatsapp add column if not exists verify_token text check (verify_token is null or length(verify_token) between 16 and 100);

-- Documento enviado pelo próprio cliente (portal ou pré-cadastro).
alter table app.documentos add column if not exists enviado_pelo_cliente boolean not null default false;

-- 183: avisos ao cliente sobre andamentos importantes, que o advogado aprova antes de sair -----
create table if not exists app.avisos_cliente (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid not null,
  pessoa_id      uuid not null,
  andamento_id   uuid,
  marco          text not null,
  texto          text not null check (length(texto) between 10 and 3000),
  status         text not null default 'rascunho' check (status in ('rascunho', 'enviado', 'descartado')),
  canais         text[] not null default '{}',
  pedir_avaliacao boolean not null default false,
  decidido_por   uuid,
  decidido_em    timestamptz,
  criado_em      timestamptz not null default now(),
  unique (andamento_id, pessoa_id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

-- 185: pesquisa de satisfação (NPS) -------------------------------------------------------
create table if not exists app.pesquisas_nps (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  processo_id    uuid,
  marco          text,
  token_hash     text not null unique,
  enviada_em     timestamptz not null default now(),
  expira_em      timestamptz not null default now() + interval '60 days',
  respondida_em  timestamptz,
  nota           smallint check (nota is null or nota between 0 and 10),
  comentario     text check (comentario is null or length(comentario) <= 2000),
  criado_por     uuid,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id)
);

-- 186: datas importantes do cliente (o aniversário já está no cadastro) -----------------------
create table if not exists app.datas_cliente (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  titulo         text not null check (length(titulo) between 2 and 120),
  data           date not null,
  anual          boolean not null default true,
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

-- 187: agenda aberta para o cliente marcar atendimento --------------------------------------
create table if not exists app.agenda_publica (
  usuario_id        uuid primary key,
  escritorio_id     uuid not null default app.tenant_atual() references app.escritorios(id),
  ativa             boolean not null default false,
  titulo            text not null default 'Atendimento' check (length(titulo) between 3 and 80),
  duracao_min       smallint not null default 60 check (duracao_min between 15 and 240),
  dias_semana       smallint[] not null default '{1,2,3,4,5}',   -- 0 = domingo
  hora_inicio       time not null default '09:00',
  hora_fim          time not null default '18:00',
  antecedencia_horas smallint not null default 24 check (antecedencia_horas between 0 and 720),
  janela_dias       smallint not null default 30 check (janela_dias between 1 and 120),
  modalidade        text not null default 'virtual' check (modalidade in ('presencial', 'virtual', 'hibrida')),
  check (hora_fim > hora_inicio),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- 187 e 188: página pública do escritório (contato e agendamento) ----------------------------
alter table app.escritorios add column if not exists pagina_publica jsonb;
create unique index if not exists escritorios_pagina_slug on app.escritorios ((pagina_publica->>'slug')) where pagina_publica->>'slug' is not null;

-- 190: gravação e transcrição do atendimento (com o consentimento registrado) -----------------
alter table app.atendimentos add column if not exists gravacao_documento_id uuid;
alter table app.atendimentos add column if not exists transcricao text check (transcricao is null or length(transcricao) <= 200000);
alter table app.atendimentos add column if not exists consentimento jsonb;   -- {em, por, como}

-- RLS ---------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['pre_cadastros', 'mensagens_cliente', 'avisos_cliente', 'pesquisas_nps', 'datas_cliente', 'agenda_publica'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update on app.%I to sciadv_app', t);
  end loop;
  foreach t in array array['mensagens_cliente', 'avisos_cliente', 'pesquisas_nps'] loop
    execute format('drop policy if exists sigilo_interno on app.%I', t);
    execute format('create policy sigilo_interno on app.%I as restrictive using (processo_id is null or exists (select 1 from app.processos p where p.id = %I.processo_id))', t, t);
  end loop;
end $$;
grant delete on app.datas_cliente to sciadv_app;
-- Cada pessoa mexe só na própria agenda pública; a gestão vê todas.
drop policy if exists dono_ou_gestao on app.agenda_publica;
create policy dono_ou_gestao on app.agenda_publica as restrictive
  using (usuario_id = app.usuario_atual() or app.papel_atual() in ('socio_admin', 'coordenador'))
  with check (usuario_id = app.usuario_atual());
