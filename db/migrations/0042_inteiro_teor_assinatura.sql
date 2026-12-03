-- 0042_inteiro_teor_assinatura.sql
-- Inteiro teor em PDF das publicações (backlog 50) e assinatura eletrônica dos contratos (backlog 79).
--
-- Inteiro teor: muitas comunicações do DJEN trazem só um resumo e o link do documento no tribunal.
-- O SciAdv baixa o link; se for PDF, guarda o arquivo nos documentos do processo e o texto na
-- intimação (para ler na tela e para o cálculo sugerido). Link que pede login fica "indisponível",
-- e a pessoa pode enviar o PDF baixado à mão.
--
-- Assinatura: o contrato (PDF nos documentos) vai para a ZapSign, que manda o link a cada signatário
-- e guarda as evidências (IP, data, hora, selfie/rubrica conforme o plano). Quando todos assinam, o
-- PDF assinado volta para os documentos. Assinatura feita fora (cartório, papel, outro serviço) é
-- registrada com o PDF assinado.

alter table app.intimacoes add column if not exists inteiro_teor text;
alter table app.intimacoes add column if not exists inteiro_teor_status text
  check (inteiro_teor_status is null or inteiro_teor_status in ('obtido', 'indisponivel', 'erro'));
alter table app.intimacoes add column if not exists inteiro_teor_mensagem text;
alter table app.intimacoes add column if not exists inteiro_teor_em timestamptz;
alter table app.intimacoes add column if not exists inteiro_teor_documento_id uuid;
do $$ begin
  alter table app.intimacoes add constraint intimacoes_inteiro_teor_doc_fk
    foreign key (escritorio_id, inteiro_teor_documento_id) references app.documentos(escritorio_id, id) on delete set null (inteiro_teor_documento_id);
exception when duplicate_object then null; end $$;
create index if not exists intimacoes_inteiro_teor_pendente on app.intimacoes (criado_em) where inteiro_teor_status is null;

create table if not exists app.config_assinatura (
  escritorio_id          uuid primary key default app.tenant_atual() references app.escritorios(id),
  zapsign_token_cifrado  text,
  ambiente               text not null default 'producao' check (ambiente in ('sandbox', 'producao')),
  atualizado_em          timestamptz not null default now()
);

create table if not exists app.assinaturas (
  id                     uuid primary key default gen_random_uuid(),
  escritorio_id          uuid not null default app.tenant_atual() references app.escritorios(id),
  documento_id           uuid not null,
  provedor               text not null check (provedor in ('zapsign', 'manual')),
  externo_token          text,
  status                 text not null default 'pendente' check (status in ('pendente', 'assinado', 'recusado', 'cancelado')),
  signatarios            jsonb not null default '[]',    -- [{nome, email, telefone, status, link, assinado_em}]
  documento_assinado_id  uuid,
  assinado_em            timestamptz,
  consultado_em          timestamptz,
  criado_por             uuid not null,
  criado_em              timestamptz not null default now(),
  atualizado_em          timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id),
  foreign key (escritorio_id, documento_assinado_id) references app.documentos(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index if not exists assinaturas_documento on app.assinaturas (documento_id);
create index if not exists assinaturas_pendentes on app.assinaturas (escritorio_id) where status = 'pendente' and provedor = 'zapsign';
drop trigger if exists assinaturas_atualizado on app.assinaturas;
create trigger assinaturas_atualizado before update on app.assinaturas
  for each row execute function app.tocar_atualizado_em();
drop trigger if exists auditoria on app.assinaturas;
create trigger auditoria after insert or update or delete on app.assinaturas
  for each row execute function audit.registrar();

do $$
declare t text;
begin
  foreach t in array array['config_assinatura', 'assinaturas'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update on app.%I to sciadv_app, sciadv_worker', t);
  end loop;
end $$;
grant delete on app.config_assinatura to sciadv_app;
-- A chave da ZapSign só a gestão vê; quem grava é o sócio (conferido na API).
drop policy if exists so_gestao on app.config_assinatura;
create policy so_gestao on app.config_assinatura as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
-- Assinatura segue a visibilidade do documento (sigilo do processo).
drop policy if exists sigilo_interno on app.assinaturas;
create policy sigilo_interno on app.assinaturas as restrictive
  using (exists (select 1 from app.documentos d where d.id = assinaturas.documento_id));

-- O inteiro teor baixado sozinho e o contrato assinado que volta da ZapSign entram nos documentos
-- pela rotina do sistema.
grant select, insert on app.documentos to sciadv_worker;

-- Qualquer pessoa sabe se a assinatura eletrônica está ligada (sem ver o token).
create or replace function app.assinatura_configurada() returns boolean
  language sql stable security definer
  set search_path = pg_catalog, app
as $$ select exists (select 1 from app.config_assinatura where escritorio_id = app.tenant_atual() and zapsign_token_cifrado is not null) $$;
grant execute on function app.assinatura_configurada() to sciadv_app;
