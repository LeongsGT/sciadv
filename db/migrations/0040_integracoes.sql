-- 0040_integracoes.sql
-- Diários que não estão no DJEN (backlog 45) e agenda do Google e do Outlook dentro do SciAdv (backlog 71).
--
-- Diários complementares: o escritório cadastra o diário (oficial do estado, do município, de um
-- tribunal que ainda publica fora do DJEN) com o endereço do PDF de cada edição, com a data no
-- meio (ex.: https://diario.exemplo.gov.br/{AAAA}/{MM}/{DD}.pdf). O SciAdv baixa a edição do dia,
-- lê o PDF e procura as OABs e os nomes monitorados; cada trecho encontrado vira intimação na
-- Central, como as do DJEN. Diário sem endereço fixo: a pessoa envia o PDF da edição.
--
-- Agenda externa: o caminho SciAdv → Google/Outlook já existe (link de assinatura iCal, 0024).
-- Aqui entra o caminho contrário: cada pessoa cola o endereço secreto iCal da agenda dela no
-- Google ou no Outlook; o SciAdv lê a cada 30 minutos e mostra os compromissos de lá como
-- horários ocupados (o título só para a própria pessoa), inclusive na disponibilidade da equipe.

-- --- Diários complementares ---------------------------------------------------------

create table if not exists app.diarios_complementares (
  id                 uuid primary key default gen_random_uuid(),
  escritorio_id      uuid not null default app.tenant_atual() references app.escritorios(id),
  nome               text not null check (length(nome) between 3 and 120),
  tribunal_sigla     text,                          -- para o calendário de feriados no cálculo da publicação
  url_modelo         text check (url_modelo is null or url_modelo ~ '^https?://'),
  ativo              boolean not null default true,
  ultima_leitura_em  timestamptz,
  falhas_seguidas    smallint not null default 0,
  ultimo_erro        text,
  criado_por         uuid not null,
  criado_em          timestamptz not null default now(),
  unique (escritorio_id, id),
  unique (escritorio_id, nome),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);

create table if not exists app.diario_edicoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null references app.escritorios(id),
  diario_id      uuid not null,
  data           date not null,
  origem         text not null check (origem in ('automatica', 'manual')),
  status         text not null check (status in ('lida', 'sem_edicao', 'erro')),
  paginas        integer,
  encontradas    integer not null default 0,
  erro           text,
  criado_em      timestamptz not null default now(),
  unique (diario_id, data),
  foreign key (escritorio_id, diario_id) references app.diarios_complementares(escritorio_id, id) on delete cascade
);

alter table app.intimacoes add column if not exists diario_id uuid;
do $$ begin
  alter table app.intimacoes add constraint intimacoes_diario_fk
    foreign key (escritorio_id, diario_id) references app.diarios_complementares(escritorio_id, id) on delete set null (diario_id);
exception when duplicate_object then null; end $$;

-- --- Agenda externa (iCal do Google ou do Outlook) -------------------------------------

create table if not exists app.agendas_externas (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id      uuid not null,
  provedor        text not null check (provedor in ('google', 'outlook', 'outro')),
  nome            text not null check (length(nome) between 2 and 80),
  url_cifrada     text not null,                    -- o endereço secreto dá acesso à agenda: guardado cifrado
  url_hash        text not null,                    -- para não cadastrar a mesma agenda duas vezes
  ativo           boolean not null default true,
  ultima_sync_em  timestamptz,
  eventos         integer not null default 0,
  falhas_seguidas smallint not null default 0,
  erro            text,
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, id),
  unique (usuario_id, url_hash),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

alter table app.bloqueios_externos add column if not exists agenda_id uuid;
alter table app.bloqueios_externos add column if not exists titulo text;
alter table app.bloqueios_externos add column if not exists local text;
alter table app.bloqueios_externos add column if not exists dia_inteiro boolean not null default false;
do $$ begin
  alter table app.bloqueios_externos add constraint bloqueios_agenda_fk
    foreign key (escritorio_id, agenda_id) references app.agendas_externas(escritorio_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
create index if not exists bloqueios_externos_agenda on app.bloqueios_externos (agenda_id);

-- --- RLS e permissões ---------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['diarios_complementares', 'diario_edicoes', 'agendas_externas', 'bloqueios_externos'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
end $$;

-- A agenda externa é de cada pessoa: só ela vê e mexe no cadastro (o endereço é secreto).
drop policy if exists so_dono on app.agendas_externas;
create policy so_dono on app.agendas_externas as restrictive
  using (usuario_id = app.usuario_atual()) with check (usuario_id = app.usuario_atual());

drop trigger if exists auditoria on app.diarios_complementares;
create trigger auditoria after insert or update or delete on app.diarios_complementares
  for each row execute function audit.registrar();
