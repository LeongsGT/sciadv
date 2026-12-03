-- 0043_ocr_portal_celular.sql
-- OCR de documentos digitalizados (backlog 80), portal do cliente (backlog 94) e app de celular com
-- notificações (backlog 15).

-- --- OCR -----------------------------------------------------------------------------------
alter table app.documentos drop constraint if exists documentos_texto_status_check;
alter table app.documentos add constraint documentos_texto_status_check
  check (texto_status is null or texto_status in ('extraido', 'sem_texto', 'erro', 'nao_suportado', 'ocr'));
alter table app.documentos add column if not exists ocr_em timestamptz;
create index if not exists documentos_ocr_pendente on app.documentos (criado_em)
  where ocr_em is null and texto_status in ('sem_texto', 'nao_suportado');

-- --- Portal do cliente ----------------------------------------------------------------------
-- O advogado gera um link (token longo e aleatório, guardado só como hash) para o cliente acompanhar
-- os próprios processos: andamentos, próximas audiências e os documentos marcados para ele.
-- Nunca aparecem: processo sigiloso, anotações internas, prazos, financeiro, outros clientes.
alter table app.documentos add column if not exists compartilhar_cliente boolean not null default false;

create table if not exists app.portal_acessos (
  id                uuid primary key default gen_random_uuid(),
  escritorio_id     uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id         uuid not null,
  token_hash        text not null unique,                 -- sha-256 do token; o token só aparece ao gerar
  expira_em         timestamptz not null,
  revogado_em       timestamptz,
  ultimo_acesso_em  timestamptz,
  acessos           integer not null default 0,
  criado_por        uuid not null,
  criado_em         timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index if not exists portal_acessos_pessoa on app.portal_acessos (pessoa_id);
alter table app.portal_acessos enable row level security;
alter table app.portal_acessos force row level security;
drop policy if exists isolamento_escritorio on app.portal_acessos;
create policy isolamento_escritorio on app.portal_acessos
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update on app.portal_acessos to sciadv_app;
drop trigger if exists auditoria on app.portal_acessos;
create trigger auditoria after insert or update or delete on app.portal_acessos
  for each row execute function audit.registrar();

create schema if not exists portal;
grant usage on schema portal to sciadv_app;

/** Link válido (não vencido, não revogado) → escritório e cliente. */
create or replace function portal.link(p_hash text)
  returns table (acesso_id uuid, escritorio_id uuid, pessoa_id uuid)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select a.id, a.escritorio_id, a.pessoa_id from app.portal_acessos a
   where a.token_hash = p_hash and a.revogado_em is null and a.expira_em > now()
$$;

/** Processos do cliente que o portal mostra (parte como cliente, não sigilosos). */
create or replace function portal.processos_do_cliente(p_escritorio uuid, p_pessoa uuid)
  returns setof uuid
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select distinct pr.id from app.processos pr
    join app.processo_partes pp on pp.processo_id = pr.id
   where pr.escritorio_id = p_escritorio and pp.pessoa_id = p_pessoa and pp.eh_cliente and not pr.sigiloso_interno
$$;

/** Tudo o que o cliente vê. Registra o acesso. Nulo se o link não vale. */
create or replace function portal.dados(p_hash text) returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  l record;
  v jsonb;
begin
  select * into l from portal.link(p_hash);
  if not found then return null; end if;
  update app.portal_acessos set ultimo_acesso_em = now(), acessos = acessos + 1 where id = l.acesso_id;
  perform audit.evento(l.escritorio_id, null, 'portal_acesso', jsonb_build_object('pessoa_id', l.pessoa_id, 'link', l.acesso_id));
  select jsonb_build_object(
    'escritorio', (select jsonb_build_object('nome', e.nome, 'cidade', e.cidade, 'uf', e.uf) from app.escritorios e where e.id = l.escritorio_id),
    'cliente', (select pe.nome from app.pessoas pe where pe.id = l.pessoa_id),
    'processos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', pr.id, 'numero_cnj', app.cnj_formatar(pr.numero_cnj), 'classe', pr.classe, 'assunto', pr.assunto,
        'orgao', pr.orgao_julgador, 'situacao', pr.status,
        'andamentos', coalesce((select jsonb_agg(jsonb_build_object('data', an.data_hora, 'descricao', an.descricao) order by an.data_hora desc)
                                  from (select * from app.andamentos an where an.processo_id = pr.id order by an.data_hora desc limit 30) an), '[]'::jsonb),
        'audiencias', coalesce((select jsonb_agg(jsonb_build_object('inicio', ev.inicio, 'titulo', ev.titulo, 'modalidade', ev.modalidade, 'endereco', ev.endereco) order by ev.inicio)
                                  from app.eventos ev where ev.processo_id = pr.id and ev.cancelado_em is null and ev.tipo = 'audiencia' and ev.inicio > now()), '[]'::jsonb)
      ) order by pr.criado_em desc)
      from app.processos pr where pr.id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id))), '[]'::jsonb),
    'documentos', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'nome', d.nome_arquivo, 'descricao', d.descricao, 'criado_em', d.criado_em,
                                                                'numero_cnj', app.cnj_formatar(pr.numero_cnj)) order by d.criado_em desc)
      from app.documentos d left join app.processos pr on pr.id = d.processo_id
     where d.escritorio_id = l.escritorio_id and d.excluido_em is null and d.compartilhar_cliente
       and (d.pessoa_id = l.pessoa_id or d.processo_id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id)))), '[]'::jsonb)
  ) into v;
  return v;
end $$;

/** Arquivo de um documento compartilhado com o cliente do link. */
create or replace function portal.documento(p_hash text, p_documento uuid)
  returns table (storage_key text, nome_arquivo text, mime_type text)
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  l record;
begin
  select * into l from portal.link(p_hash);
  if not found then return; end if;
  return query
    select d.storage_key, d.nome_arquivo, d.mime_type from app.documentos d
     where d.id = p_documento and d.escritorio_id = l.escritorio_id and d.excluido_em is null and d.compartilhar_cliente
       and (d.pessoa_id = l.pessoa_id or d.processo_id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id)));
  if found then
    perform audit.evento(l.escritorio_id, null, 'portal_documento', jsonb_build_object('pessoa_id', l.pessoa_id, 'documento_id', p_documento));
  end if;
end $$;
revoke all on function portal.link(text), portal.processos_do_cliente(uuid, uuid), portal.dados(text), portal.documento(text, uuid) from public;
grant execute on function portal.dados(text), portal.documento(text, uuid) to sciadv_app;

-- --- Celular: notificações (web push) ----------------------------------------------------
-- Chaves VAPID da instalação (a privada cifrada pela API) e inscrições de cada aparelho.
create table if not exists app.config_push (
  id                    boolean primary key default true check (id),
  vapid_publica         text not null,
  vapid_privada_cifrada text not null,
  criado_em             timestamptz not null default now()
);
revoke all on app.config_push from public;
grant select, insert on app.config_push to sciadv_app, sciadv_worker;

create table if not exists app.push_inscricoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  endpoint       text not null unique,
  p256dh         text not null,
  auth           text not null,
  aparelho       text,
  criado_em      timestamptz not null default now(),
  usado_em       timestamptz,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
alter table app.push_inscricoes enable row level security;
alter table app.push_inscricoes force row level security;
drop policy if exists isolamento_escritorio on app.push_inscricoes;
create policy isolamento_escritorio on app.push_inscricoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_dono on app.push_inscricoes;
create policy so_dono on app.push_inscricoes as restrictive
  using (usuario_id = app.usuario_atual()) with check (usuario_id = app.usuario_atual());
grant select, insert, update, delete on app.push_inscricoes to sciadv_app, sciadv_worker;

-- Alerta já avisado no celular.
alter table app.alertas add column if not exists push_em timestamptz;
create index if not exists alertas_push_pendente on app.alertas (criado_em) where push_em is null;

-- Acesso ao portal na trilha de auditoria (lista completa de eventos).
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado',
                    'portal_acesso', 'portal_documento') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  -- Acesso do cliente pelo portal não tem usuário: o registro é o cliente.
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
end $$;
