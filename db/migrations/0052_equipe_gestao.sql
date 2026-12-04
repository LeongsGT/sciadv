-- Equipe e gestão (backlog 191 a 200).

-- 191: ausências e férias ---------------------------------------------------------------------
create table if not exists app.ausencias (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  inicio         date not null,
  fim            date not null,
  motivo         text not null default 'ferias' check (motivo in ('ferias', 'licenca', 'saude', 'curso', 'outro')),
  substituto_id  uuid,
  observacao     text check (observacao is null or length(observacao) <= 500),
  cancelada_em   timestamptz,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  check (fim >= inicio),
  check (substituto_id is null or substituto_id <> usuario_id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, substituto_id) references app.usuarios(escritorio_id, id)
);
create index if not exists ausencias_periodo on app.ausencias (usuario_id, inicio, fim) where cancelada_em is null;

/** Ausência que cobre o dia (a de hoje, ou a do vencimento do prazo). */
create or replace function app.ausencia_no_dia(p_usuario uuid, p_dia date)
  returns table (id uuid, substituto_id uuid)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select a.id, a.substituto_id from app.ausencias a
   where a.usuario_id = p_usuario and a.cancelada_em is null and p_dia between a.inicio and a.fim
   order by a.criado_em desc limit 1
$$;

/**
 * Quem está fora não recebe prazo nem tarefa: o responsável vira o substituto da ausência. Sem
 * substituto, a atribuição segue e a gestão recebe um aviso para redistribuir.
 */
create or replace function app.desviar_ausente() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  a record;
  hoje date;
  dia_alvo date;
begin
  if new.responsavel_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.responsavel_id is not distinct from old.responsavel_id then return new; end if;
  select (now() at time zone e.fuso_horario)::date into hoje from app.escritorios e where e.id = new.escritorio_id;
  dia_alvo := case when tg_table_name = 'prazos' then (to_jsonb(new)->>'data_vencimento')::date
                   else coalesce((to_jsonb(new)->>'data_interna')::timestamptz::date, hoje) end;
  select * into a from app.ausencia_no_dia(new.responsavel_id, hoje);
  if not found and dia_alvo is not null and dia_alvo >= hoje then
    select * into a from app.ausencia_no_dia(new.responsavel_id, dia_alvo);
  end if;
  if a.id is null then return new; end if;
  if a.substituto_id is not null then
    new.responsavel_id := a.substituto_id;
    return new;
  end if;
  insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
  select new.escritorio_id, u.id, 'alto', 'atribuido_ausente',
         'Atribuído a quem está ausente: ' || (select nome from app.usuarios where id = new.responsavel_id),
         case when tg_table_name = 'prazos' then 'Prazo: ' else 'Tarefa: ' end || coalesce(to_jsonb(new)->>'descricao', to_jsonb(new)->>'titulo', ''),
         new.processo_id, 'ausente:' || tg_table_name || ':' || new.id
    from app.usuarios u
   where u.escritorio_id = new.escritorio_id and u.ativo and u.papel in ('socio_admin', 'coordenador')
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists desviar_ausente on app.prazos;
create trigger desviar_ausente before insert or update of responsavel_id on app.prazos
  for each row execute function app.desviar_ausente();
drop trigger if exists desviar_ausente on app.tarefas;
create trigger desviar_ausente before insert or update of responsavel_id on app.tarefas
  for each row execute function app.desviar_ausente();

-- 193 e 194: carteira por área e correspondente externo ------------------------------------------
alter table app.usuarios add column if not exists areas app.area_direito[];                 -- nulo = todas
alter table app.usuarios add column if not exists so_atribuidos boolean not null default false; -- só processos em que é responsável ou tem acesso
alter table app.usuarios add column if not exists externo boolean not null default false;      -- correspondente de fora do escritório

/** Restrições de quem está usando (lidas sem passar pela RLS de usuários). */
create or replace function app.restricao_atual()
  returns table (areas app.area_direito[], so_atribuidos boolean)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select u.areas, u.so_atribuidos or u.externo from app.usuarios u where u.id = app.usuario_atual()
$$;

/** O processo está na carteira de quem está usando? Responsável e quem tem acesso explícito sempre veem. */
create or replace function app.processo_na_carteira(p_id uuid, p_responsavel uuid, p_area app.area_direito)
  returns boolean
  language plpgsql stable security definer
  set search_path = pg_catalog, app
as $$
declare r record;
begin
  if app.usuario_atual() is null then return true; end if;
  select * into r from app.restricao_atual();
  if not found or (r.areas is null and not r.so_atribuidos) then return true; end if;
  if p_responsavel = app.usuario_atual() then return true; end if;
  if exists (select 1 from app.processo_acessos a where a.processo_id = p_id and a.usuario_id = app.usuario_atual()) then return true; end if;
  if r.so_atribuidos then return false; end if;
  return p_area is null or p_area = any(r.areas);
end $$;
grant execute on function app.restricao_atual(), app.processo_na_carteira(uuid, uuid, app.area_direito) to sciadv_app;

drop policy if exists carteira on app.processos;
-- O "(select ...)" sem referência à linha roda uma vez por consulta: quem não tem restrição não paga nada.
create policy carteira on app.processos as restrictive
  using ((select not coalesce(r.so_atribuidos or r.areas is not null, false) from app.restricao_atual() r right join (select 1) x on true)
         or app.processo_na_carteira(id, responsavel_id, area));

-- Correspondente e "só os atribuídos": clientes e intimações sem processo também ficam de fora.
drop policy if exists carteira on app.pessoas;
create policy carteira on app.pessoas as restrictive
  using (not coalesce((select so_atribuidos from app.restricao_atual()), false)
         or criado_por = app.usuario_atual()
         or exists (select 1 from app.processo_partes pp join app.processos pr on pr.id = pp.processo_id where pp.pessoa_id = pessoas.id));
drop policy if exists carteira on app.intimacoes;
create policy carteira on app.intimacoes as restrictive
  using (not coalesce((select so_atribuidos from app.restricao_atual()), false) or processo_id is not null);

-- 196: trilhas de treinamento -----------------------------------------------------------------
create table if not exists app.treinamento_progresso (
  usuario_id     uuid not null default app.usuario_atual(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  passo          text not null check (length(passo) between 1 and 80),
  concluido_em   timestamptz not null default now(),
  primary key (usuario_id, passo),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- 198: alertas no Teams e no Slack --------------------------------------------------------------
create table if not exists app.webhooks_chat (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo           text not null check (tipo in ('slack', 'teams')),
  nome           text not null check (length(nome) between 2 and 80),
  url_cifrada    text not null,
  niveis         text[] not null default '{critico,alto}',
  ativo          boolean not null default true,
  ultimo_envio   timestamptz,
  ultimo_erro    text,
  criado_em      timestamptz not null default now()
);
alter table app.alertas add column if not exists chat_em timestamptz;
create index if not exists alertas_chat_pendente on app.alertas (criado_em) where chat_em is null;

-- 199: chaves da API pública ---------------------------------------------------------------------
create table if not exists app.chaves_api (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(nome) between 2 and 80),
  prefixo        text not null unique check (prefixo ~ '^[a-z0-9]{8}$'),
  hash           text not null,
  escrita        boolean not null default false,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  ultimo_uso     timestamptz,
  usos           bigint not null default 0,
  revogada_em    timestamptz,
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);

-- 195: filiais na mesma instalação ----------------------------------------------------------------
alter table app.escritorios add column if not exists grupo_id uuid;

-- 200: histórico das importações ---------------------------------------------------------------
create table if not exists app.importacoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo           text not null check (tipo in ('processos', 'prazos', 'financeiro', 'documentos')),
  arquivo        text not null,
  resumo         jsonb not null,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now()
);

-- RLS ------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['ausencias', 'treinamento_progresso', 'webhooks_chat', 'chaves_api', 'importacoes'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update on app.%I to sciadv_app', t);
  end loop;
  foreach t in array array['webhooks_chat', 'chaves_api'] loop
    execute format('drop policy if exists so_socio on app.%I', t);
    execute format($p$create policy so_socio on app.%I as restrictive using (app.papel_atual() = 'socio_admin') with check (app.papel_atual() = 'socio_admin')$p$, t);
  end loop;
end $$;
grant delete on app.treinamento_progresso, app.webhooks_chat to sciadv_app;
drop policy if exists proprio on app.treinamento_progresso;
create policy proprio on app.treinamento_progresso as restrictive
  using (usuario_id = app.usuario_atual() or app.papel_atual() in ('socio_admin', 'coordenador'))
  with check (usuario_id = app.usuario_atual());
drop trigger if exists auditoria on app.ausencias;
create trigger auditoria after insert or update or delete on app.ausencias for each row execute function audit.registrar();
drop trigger if exists auditoria on app.chaves_api;
create trigger auditoria after insert or update or delete on app.chaves_api for each row execute function audit.registrar();
