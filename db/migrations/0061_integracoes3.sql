-- Integrações, terceira rodada (backlog 281 a 290).

-- 281: e-mail no processo. Cada processo ganha um código; o e-mail para "caixa+código@domínio" (ou com
-- "[P-código]" no assunto) vai para os documentos do processo, com os anexos.
alter table app.processos add column if not exists codigo_email text check (codigo_email is null or codigo_email ~ '^[a-z2-9]{6}$');
create unique index if not exists processos_codigo_email on app.processos (escritorio_id, codigo_email) where codigo_email is not null;
alter table app.config_caixa_intimacoes add column if not exists processos_por_email boolean not null default true;
alter table app.config_caixa_intimacoes add column if not exists emails_arquivados integer not null default 0;
alter type app.tipo_documento add value if not exists 'email';

-- 283 e 286: webhooks de saída, assinados com HMAC, com fila de entregas e novas tentativas.
create table if not exists app.webhooks (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  nome            text not null check (length(nome) between 2 and 80),
  url             text not null check (url ~ '^https?://' and length(url) <= 500),
  eventos         text[] not null check (cardinality(eventos) between 1 and 10),
  segredo_cifrado text not null,
  origem          text not null default 'tela' check (origem in ('tela', 'api')),
  ativo           boolean not null default true,
  falhas_seguidas integer not null default 0,
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now()
);
create table if not exists app.webhook_entregas (
  id                  bigint generated always as identity primary key,
  escritorio_id       uuid not null references app.escritorios(id),
  webhook_id          uuid not null references app.webhooks(id) on delete cascade,
  evento              text not null,
  chave               text not null,
  payload             jsonb not null,
  situacao            text not null default 'pendente' check (situacao in ('pendente', 'entregue', 'falhou')),
  tentativas          integer not null default 0,
  proxima_tentativa_em timestamptz not null default now(),
  resposta_status     integer,
  erro                text,
  entregue_em         timestamptz,
  criado_em           timestamptz not null default now(),
  unique (webhook_id, chave)
);
create index if not exists webhook_entregas_fila on app.webhook_entregas (proxima_tentativa_em) where situacao = 'pendente';

/** Põe o evento na fila de cada webhook ativo do escritório que o assina (uma vez por chave). */
create or replace function app.emitir_evento(p_escritorio uuid, p_evento text, p_chave text, p_dados jsonb) returns void
  language sql security definer
  set search_path = pg_catalog, app
as $$
  insert into app.webhook_entregas (escritorio_id, webhook_id, evento, chave, payload)
  select w.escritorio_id, w.id, p_evento, p_chave,
         jsonb_build_object('evento', p_evento, 'id', p_chave, 'criado_em', now(), 'dados', p_dados)
    from app.webhooks w where w.escritorio_id = p_escritorio and w.ativo and p_evento = any (w.eventos)
  on conflict (webhook_id, chave) do nothing
$$;

create or replace function app.webhook_intimacao() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
begin
  perform app.emitir_evento(new.escritorio_id, 'intimacao.nova', 'intimacao:' || new.id, jsonb_build_object(
    'intimacao_id', new.id, 'processo_id', new.processo_id, 'numero', app.cnj_formatar(new.numero_cnj), 'orgao', new.orgao,
    'tipo', new.tipo_comunicacao, 'disponibilizada_em', new.data_disponibilizacao));
  return new;
end $$;
drop trigger if exists webhook on app.intimacoes;
create trigger webhook after insert on app.intimacoes for each row execute function app.webhook_intimacao();

create or replace function app.webhook_pagamento() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
begin
  if new.natureza = 'receita' and new.pago_em is not null and (tg_op = 'INSERT' or old.pago_em is null) then
    perform app.emitir_evento(new.escritorio_id, 'pagamento.recebido', 'pagamento:' || new.id || ':' || new.pago_em, jsonb_build_object(
      'lancamento_id', new.id, 'descricao', new.descricao, 'valor', new.valor_pago, 'pago_em', new.pago_em, 'forma', new.forma_pagamento,
      'cliente', (select p.nome from app.pessoas p where p.id = new.pessoa_id), 'processo_id', new.processo_id));
  end if;
  return new;
end $$;
drop trigger if exists webhook on app.lancamentos;
create trigger webhook after insert or update of pago_em on app.lancamentos for each row execute function app.webhook_pagamento();

-- 288: rastreio de cartas e AR dos Correios no processo.
create table if not exists app.objetos_postais (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id   uuid not null,
  codigo        text not null check (codigo ~ '^[A-Z]{2}[0-9]{9}[A-Z]{2}$'),
  descricao     text not null check (length(descricao) between 2 and 200),
  situacao      text,
  entregue_em   timestamptz,
  eventos       jsonb not null default '[]',
  consultado_em timestamptz,
  erro          text,
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  unique (escritorio_id, codigo),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id)
);
alter table app.escritorios add column if not exists correios jsonb;

-- 289: ligações do sistema de telefonia viram atendimento do cliente.
alter table app.atendimentos add column if not exists origem text check (origem is null or origem in ('telefonia'));
alter table app.atendimentos add column if not exists duracao_segundos integer check (duracao_segundos is null or duracao_segundos >= 0);
alter table app.atendimentos add column if not exists id_externo text;
create unique index if not exists atendimentos_externo on app.atendimentos (escritorio_id, id_externo) where id_externo is not null;

-- 290: boletim por e-mail para quem consentiu (LGPD: consentimento com data e origem; sair a qualquer hora).
alter table app.pessoas add column if not exists boletim_consentido_em timestamptz;
alter table app.pessoas add column if not exists boletim_origem text check (boletim_origem is null or boletim_origem in ('escritorio', 'portal'));
alter table app.pessoas add column if not exists boletim_saiu_em timestamptz;
alter table app.pessoas add column if not exists boletim_token text;
create unique index if not exists pessoas_boletim_token on app.pessoas (boletim_token) where boletim_token is not null;
create table if not exists app.boletins (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  assunto       text not null check (length(assunto) between 3 and 150),
  corpo         text not null check (length(corpo) between 10 and 20000),
  enviado_em    timestamptz,
  destinatarios integer,
  falhas        integer,
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now()
);

/** Descadastro do boletim pelo link do e-mail (sem login). */
create or replace function app.sair_do_boletim(p_token text) returns text
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare v_nome text;
begin
  update app.pessoas set boletim_saiu_em = now() where boletim_token = p_token and boletim_saiu_em is null returning nome into v_nome;
  if v_nome is null then select nome into v_nome from app.pessoas where boletim_token = p_token; end if;
  return v_nome;
end $$;
grant execute on function app.sair_do_boletim(text) to sciadv_app;

do $$
declare t text;
begin
  foreach t in array array['webhooks', 'webhook_entregas', 'objetos_postais', 'boletins'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update on app.%I to sciadv_worker', t);
  end loop;
end $$;
drop policy if exists sigilo_interno on app.objetos_postais;
create policy sigilo_interno on app.objetos_postais as restrictive using (exists (select 1 from app.processos p where p.id = processo_id));
drop policy if exists so_gestao on app.webhooks;
create policy so_gestao on app.webhooks as restrictive using (app.usuario_atual() is null or app.papel_atual() in ('socio_admin', 'coordenador'))
  with check (app.usuario_atual() is null or app.papel_atual() in ('socio_admin', 'coordenador'));
drop trigger if exists auditoria on app.webhooks;
create trigger auditoria after insert or update or delete on app.webhooks for each row execute function audit.registrar();
