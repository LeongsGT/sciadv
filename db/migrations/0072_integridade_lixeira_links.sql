-- 0072_integridade_lixeira_links.sql
-- Integridade, lixeira, duplicados, exportação de processo e link com senha (backlog 427, 428, 429, 433 e 434).

-- 1. Lixeira por coluna (428) ------------------------------------------------------------------
-- Decisão de projeto: lixeira por coluna (excluido_em / excluido_por) mantém FKs e RLS intactas;
-- uma tabela separada em jsonb perderia as duas. app.documentos já tem essas colunas.
alter table app.escritorios
  add column if not exists lixeira_dias smallint not null default 30 check (lixeira_dias between 7 and 365);

alter table app.processos
  add column if not exists excluido_em timestamptz,
  add column if not exists excluido_por uuid;

alter table app.pessoas
  add column if not exists excluido_em timestamptz,
  add column if not exists excluido_por uuid;

alter table app.lancamentos
  add column if not exists excluido_em timestamptz,
  add column if not exists excluido_por uuid;

create index if not exists processos_lixeira on app.processos (escritorio_id, excluido_em desc) where excluido_em is not null;
create index if not exists pessoas_lixeira on app.pessoas (escritorio_id, excluido_em desc) where excluido_em is not null;
create index if not exists lancamentos_lixeira on app.lancamentos (escritorio_id, excluido_em desc) where excluido_em is not null;
create index if not exists documentos_lixeira on app.documentos (escritorio_id, excluido_em desc) where excluido_em is not null;

-- 2. Mesclagens de duplicados (429) ------------------------------------------------------------
-- Guarda exatamente quais linhas de quais tabelas foram movidas do cadastro secundário para o
-- principal, permitindo reverter a mesclagem sem perder histórico.
create table if not exists app.mesclagens (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo          text not null check (tipo in ('pessoa', 'processo')),
  principal_id  uuid not null,
  secundario_id uuid not null,
  movidos       jsonb not null default '[]' check (jsonb_typeof(movidos) = 'array'),
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  revertida_em  timestamptz,
  revertida_por uuid,
  check (principal_id <> secundario_id),
  unique (escritorio_id, id)
);

-- 3. Link de documento com prazo e senha (434) -------------------------------------------------
-- O token nunca é guardado em texto aberto (só sha-256); a senha usa scrypt.
create table if not exists app.documento_links (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  documento_id    uuid not null,
  token_hash      text not null unique,
  senha_hash      text,
  destinatario    text check (destinatario is null or length(trim(destinatario)) between 2 and 200),
  expira_em       timestamptz not null,
  revogado_em     timestamptz,
  acessos         integer not null default 0,
  ultimo_acesso_em timestamptz,
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete cascade
);

create index if not exists documento_links_por_doc on app.documento_links (escritorio_id, documento_id, criado_em desc);

create table if not exists app.documento_link_acessos (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  link_id       uuid not null,
  aberto_em     timestamptz not null default now(),
  ip            inet,
  agente        text check (agente is null or length(agente) <= 400),
  quem          text check (quem is null or length(trim(quem)) <= 200),
  sucesso       boolean not null default true,
  foreign key (escritorio_id, link_id) references app.documento_links(escritorio_id, id) on delete cascade
);

create index if not exists documento_link_acessos_por_link on app.documento_link_acessos (escritorio_id, link_id, aberto_em desc);

-- 4. RLS, permissões e auditoria ---------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['mesclagens', 'documento_links', 'documento_link_acessos'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
  foreach t in array array['mesclagens', 'documento_links'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- Mesclagem é ato de gestão: todo mundo lê o histórico, só gestão mescla/reverte/apaga.
drop policy if exists so_gestao on app.mesclagens;
create policy so_gestao on app.mesclagens as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao_apagar on app.mesclagens;
create policy so_gestao_apagar on app.mesclagens as restrictive for delete
  using (app.papel_atual() in ('socio_admin', 'coordenador'));

-- 5. Funções no schema portal para o link de documento com senha (434) -------------------------
create schema if not exists portal;
grant usage on schema portal to sciadv_app, sciadv_worker;

/** Metadados públicos do link (nunca devolve storage_key nem senha_hash). */
create or replace function portal.doc_link_info(p_hash text) returns jsonb
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select jsonb_build_object(
    'id', l.id,
    'destinatario', l.destinatario,
    'exige_senha', l.senha_hash is not null,
    'expira_em', l.expira_em,
    'vencido', l.expira_em <= now(),
    'revogado', l.revogado_em is not null,
    'escritorio', (select jsonb_build_object('nome', e.nome, 'cidade', e.cidade, 'uf', e.uf) from app.escritorios e where e.id = l.escritorio_id),
    'documento', jsonb_build_object('nome', d.nome_arquivo, 'descricao', d.descricao, 'mime_type', d.mime_type, 'tamanho_bytes', d.tamanho_bytes)
  )
    from app.documento_links l
    join app.documentos d on d.id = l.documento_id and d.escritorio_id = l.escritorio_id and d.excluido_em is null
   where l.token_hash = p_hash
$$;

/** Dados internos do link ativo (para a API conferir a senha em scrypt e ler o arquivo). */
create or replace function portal.doc_link_alvo(p_hash text)
  returns table (link_id uuid, escritorio_id uuid, documento_id uuid, storage_key text, nome_arquivo text, mime_type text, senha_hash text)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select l.id, l.escritorio_id, l.documento_id, d.storage_key, d.nome_arquivo, d.mime_type, l.senha_hash
    from app.documento_links l
    join app.documentos d on d.id = l.documento_id and d.escritorio_id = l.escritorio_id and d.excluido_em is null
   where l.token_hash = p_hash and l.revogado_em is null and l.expira_em > now()
$$;

/** Registra uma tentativa ou abertura do link de documento. */
create or replace function portal.doc_link_registrar(
  p_link_id uuid, p_ip inet, p_agente text, p_quem text, p_sucesso boolean
) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  l record;
begin
  select id, escritorio_id, documento_id into l from app.documento_links where id = p_link_id;
  if not found then return; end if;
  insert into app.documento_link_acessos (escritorio_id, link_id, ip, agente, quem, sucesso)
  values (l.escritorio_id, l.id, p_ip, nullif(left(coalesce(p_agente, ''), 400), ''), nullif(left(trim(coalesce(p_quem, '')), 200), ''), p_sucesso);
  if p_sucesso then
    update app.documento_links set acessos = acessos + 1, ultimo_acesso_em = now() where id = l.id;
    perform audit.evento(l.escritorio_id, null, 'documento_link_aberto', jsonb_build_object(
      'link_id', l.id, 'documento_id', l.documento_id, 'quem', nullif(trim(coalesce(p_quem, '')), '')
    ));
  end if;
end $$;

revoke all on function
  portal.doc_link_info(text),
  portal.doc_link_alvo(text),
  portal.doc_link_registrar(uuid, inet, text, text, boolean)
from public;

grant execute on function
  portal.doc_link_info(text),
  portal.doc_link_alvo(text),
  portal.doc_link_registrar(uuid, inet, text, text, boolean)
to sciadv_app, sciadv_worker;

-- 6. Eventos de auditoria novos (lista fechada reescrita) --------------------------------------
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado',
                    'portal_acesso', 'portal_documento',
                    'documento_aberto', 'sessao_encerrada', 'login_suspeito', 'passkey_adicionada', 'passkey_removida',
                    'titular_relatorio', 'titular_eliminado', 'guarda_eliminada', 'somente_leitura_recusado',
                    'documento_ia', 'documento_assinado_icp',
                    'processo_aberto', 'quebra_do_vidro', 'cofre_uso', 'documento_descartado', 'codigo_recuperacao_usado',
                    'codigos_recuperacao_gerados', 'auditoria_exportada', 'incidente_registrado',
                    -- Áreas do direito (backlog 361 a 385)
                    'acordo_descumprido', 'cumprimento_aberto', 'lote_para_protocolo', 'triagem_aplicada',
                    -- Cliente empresa (backlog 386 a 400)
                    'aprovacao_cliente',
                    -- Documentos, arquivo e protocolo (backlog 419 a 434)
                    'documento_assinado_sciadv', 'documento_validado', 'procuracao_revogada',
                    'pasta_emprestada', 'malote_extraviado', 'assinatura_recusada',
                    'duplicado_mesclado', 'mesclagem_revertida', 'documento_link_aberto',
                    'exportacao_processo', 'item_restaurado') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
  perform audit.conferir_comportamento(p_escritorio, coalesce(app.usuario_atual(), p_usuario), p_acao);
end $$;
