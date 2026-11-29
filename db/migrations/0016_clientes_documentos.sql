-- 0016_clientes_documentos.sql
-- Cadastro completo de clientes (backlog 23, 24, 27) e documentos do processo e do cliente (75).

-- Pessoas: qualificação (para procuração e contrato), endereço e situação.
alter table app.pessoas
  add column if not exists rg text,
  add column if not exists nascimento date,
  add column if not exists nacionalidade text,
  add column if not exists estado_civil text,
  add column if not exists profissao text,
  add column if not exists representante text,           -- pessoa jurídica: quem assina
  add column if not exists whatsapp text,
  add column if not exists cep text check (cep is null or cep ~ '^[0-9]{8}$'),
  add column if not exists logradouro text,
  add column if not exists numero text,
  add column if not exists complemento text,
  add column if not exists bairro text,
  add column if not exists cidade text,
  add column if not exists uf app.uf,
  add column if not exists ativo boolean not null default true,
  add column if not exists criado_por uuid;

-- Atendimentos: ligação, reunião, WhatsApp, e-mail... com data, canal e quem atendeu.
do $$ begin
  create type app.canal_atendimento as enum ('presencial', 'telefone', 'whatsapp', 'email', 'videochamada', 'outro');
exception when duplicate_object then null; end $$;

create table if not exists app.atendimentos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id       uuid not null,
  processo_id     uuid,
  canal           app.canal_atendimento not null,
  data_hora       timestamptz not null default now(),
  resumo          text not null check (length(resumo) between 3 and 5000),
  atendido_por    uuid not null,
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, atendido_por) references app.usuarios(escritorio_id, id)
);
create index if not exists atendimentos_pessoa on app.atendimentos (pessoa_id, data_hora desc);

alter table app.atendimentos enable row level security;
alter table app.atendimentos force row level security;
drop policy if exists isolamento_escritorio on app.atendimentos;
create policy isolamento_escritorio on app.atendimentos
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.atendimentos;
create policy sigilo_interno on app.atendimentos as restrictive
  using (processo_id is null or exists (select 1 from app.processos p where p.id = atendimentos.processo_id));
grant select, insert, update, delete on app.atendimentos to sciadv_app;
grant select, insert, update on app.atendimentos to sciadv_worker;

-- Documentos: também do cliente (sem processo), descrição e exclusão reversível.
alter type app.tipo_documento add value if not exists 'contrato';
alter type app.tipo_documento add value if not exists 'documento_pessoal';

alter table app.documentos
  add column if not exists pessoa_id uuid,
  add column if not exists descricao text,
  add column if not exists excluido_em timestamptz,
  add column if not exists excluido_por uuid;

do $$ begin
  alter table app.documentos
    add constraint documentos_pessoa_fk foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id);
exception when duplicate_object then null; end $$;
create index if not exists documentos_pessoa on app.documentos (pessoa_id, criado_em desc);
