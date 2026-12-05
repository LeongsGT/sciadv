-- Segurança e privacidade, terceira rodada (backlog 271 a 280).

-- 273: auditoria encadeada por hash. Cada registro guarda o hash do anterior do mesmo escritório:
-- mudar ou apagar um registro antigo quebra a cadeia, e a verificação aponta onde.
alter table audit.logs add column if not exists hash_anterior text;
alter table audit.logs add column if not exists hash text;
create index if not exists logs_cadeia on audit.logs (escritorio_id, id desc);

create or replace function audit.hash_registro(p_anterior text, l audit.logs) returns text
  language sql immutable
  set search_path = pg_catalog, audit
as $$
  select encode(sha256(convert_to(concat_ws('|', coalesce(p_anterior, ''), l.id::text, coalesce(l.escritorio_id::text, ''), coalesce(l.usuario_id::text, ''),
    coalesce(host(l.ip), ''), l.tabela, l.registro_id, l.operacao, coalesce(l.antes::text, ''), coalesce(l.depois::text, ''),
    coalesce(array_to_string(l.campos_alterados, ','), ''), extract(epoch from l.criado_em)::text), 'UTF8')), 'hex')
$$;

create or replace function audit.encadear() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, audit
as $$
begin
  -- Um registro por vez em cada escritório, para a cadeia não bifurcar.
  perform pg_advisory_xact_lock(hashtext('audit:' || coalesce(new.escritorio_id::text, '-')));
  select l.hash into new.hash_anterior from audit.logs l
   where l.escritorio_id is not distinct from new.escritorio_id order by l.id desc limit 1;
  new.hash := audit.hash_registro(new.hash_anterior, new);
  return new;
end $$;

-- Os registros que já existem entram na cadeia, na ordem em que foram gravados.
alter table audit.logs disable trigger logs_imutavel;
do $$
declare r audit.logs; v_ant text; v_esc uuid; v_primeiro boolean := true;
begin
  for r in select * from audit.logs where hash is null order by escritorio_id nulls first, id loop
    if v_primeiro or r.escritorio_id is distinct from v_esc then
      v_esc := r.escritorio_id; v_primeiro := false;
      select l.hash into v_ant from audit.logs l where l.escritorio_id is not distinct from v_esc and l.hash is not null order by l.id desc limit 1;
    end if;
    update audit.logs set hash_anterior = v_ant, hash = audit.hash_registro(v_ant, r) where id = r.id;
    v_ant := audit.hash_registro(v_ant, r);
  end loop;
end $$;
alter table audit.logs enable trigger logs_imutavel;
drop trigger if exists cadeia on audit.logs;
create trigger cadeia before insert on audit.logs for each row execute function audit.encadear();

/** Refaz a cadeia do escritório e diz se está íntegra e, se não, o primeiro registro que não confere. */
create or replace function audit.verificar_cadeia(p_escritorio uuid)
  returns table (registros bigint, integra boolean, primeiro_erro bigint, ultimo_hash text)
  language plpgsql stable security definer
  set search_path = pg_catalog, app, audit
as $$
declare r audit.logs; v_ant text; v_n bigint := 0; v_erro bigint;
begin
  if p_escritorio is distinct from app.tenant_atual() then raise exception 'Outro escritório' using errcode = '42501'; end if;
  for r in select * from audit.logs where escritorio_id = p_escritorio order by id loop
    v_n := v_n + 1;
    if v_erro is null and (r.hash_anterior is distinct from v_ant or r.hash is distinct from audit.hash_registro(v_ant, r)) then v_erro := r.id; end if;
    v_ant := r.hash;
  end loop;
  return query select v_n, v_erro is null, v_erro, v_ant;
end $$;
grant execute on function audit.verificar_cadeia(uuid) to sciadv_app;

-- 272: comportamento fora do padrão. Limites por escritório; o alerta vai aos sócios.
alter table app.escritorios add column if not exists alerta_comportamento jsonb not null
  default '{"documentos": 40, "processos": 80, "janelaMinutos": 10, "madrugadaInicio": 0, "madrugadaFim": 5}';

create or replace function audit.conferir_comportamento(p_escritorio uuid, p_usuario uuid, p_acao text) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
declare
  cfg jsonb;
  v_hora int;
  v_n int;
  v_nome text;
  v_motivo text;
  v_chave text;
begin
  if p_usuario is null or p_acao not in ('documento_aberto', 'processo_aberto', 'login') then return; end if;
  select e.alerta_comportamento, extract(hour from now() at time zone e.fuso_horario)::int into cfg, v_hora from app.escritorios e where e.id = p_escritorio;
  if cfg is null then return; end if;
  select nome into v_nome from app.usuarios where id = p_usuario;
  if p_acao = 'login' and v_hora >= (cfg->>'madrugadaInicio')::int and v_hora < (cfg->>'madrugadaFim')::int then
    v_motivo := format('%s entrou no SciAdv às %s h, fora do horário comum.', v_nome, v_hora);
    v_chave := 'comportamento:madrugada:' || p_usuario || ':' || current_date;
  elsif p_acao in ('documento_aberto', 'processo_aberto') then
    select count(*) into v_n from audit.logs l
     where l.escritorio_id = p_escritorio and l.usuario_id = p_usuario and l.operacao = 'EVENTO' and l.depois->>'acao' = p_acao
       and l.criado_em > now() - make_interval(mins => (cfg->>'janelaMinutos')::int);
    if v_n = (case when p_acao = 'documento_aberto' then (cfg->>'documentos')::int else (cfg->>'processos')::int end) then
      v_motivo := format('%s abriu %s %s em %s minutos.', v_nome, v_n, case when p_acao = 'documento_aberto' then 'documentos' else 'processos' end, cfg->>'janelaMinutos');
      v_chave := 'comportamento:' || p_acao || ':' || p_usuario || ':' || to_char(now(), 'YYYYMMDDHH24');
    end if;
  end if;
  if v_motivo is null then return; end if;
  insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
  select p_escritorio, u.id, 'alto', 'comportamento', 'Atividade fora do padrão', v_motivo || ' Confira na auditoria se foi a própria pessoa.', v_chave
    from app.usuarios u where u.escritorio_id = p_escritorio and u.ativo and u.papel = 'socio_admin' and u.id <> p_usuario
  on conflict do nothing;
end $$;

-- Eventos novos da auditoria: processo aberto, quebra do vidro, cofre, descarte, código de recuperação e exportação.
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
                    'codigos_recuperacao_gerados', 'auditoria_exportada', 'incidente_registrado') then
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

-- 274: acesso de emergência ("quebra do vidro") a processo sigiloso, por 24 horas.
alter table app.processo_acessos add column if not exists emergencia boolean not null default false;
alter table app.processo_acessos add column if not exists justificativa text;
alter table app.processo_acessos add column if not exists expira_em timestamptz;

drop policy if exists sigilo_interno on app.processos;
create policy sigilo_interno on app.processos as restrictive
  using (not sigiloso_interno
         or exists (select 1 from app.processo_acessos a
                     where a.processo_id = processos.id and a.usuario_id = app.usuario_atual()
                       and (a.expira_em is null or a.expira_em > now())));

create or replace function app.quebrar_vidro(p_numero text, p_justificativa text)
  returns table (processo_id uuid, expira_em timestamptz)
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
#variable_conflict use_column
declare v_proc record; v_ate timestamptz := now() + interval '24 hours'; v_nome text;
begin
  if app.papel_atual() is distinct from 'socio_admin' then raise exception 'Somente o sócio administrador usa o acesso de emergência.' using errcode = '42501'; end if;
  if p_justificativa is null or length(btrim(p_justificativa)) < 20 then
    raise exception 'Explique o motivo com pelo menos 20 letras: ele vai para o registro e para quem tem acesso ao processo.' using errcode = '22023';
  end if;
  select pr.id, pr.responsavel_id, pr.sigiloso_interno, app.cnj_formatar(pr.numero_cnj) numero into v_proc
    from app.processos pr where pr.escritorio_id = app.tenant_atual() and pr.numero_cnj = regexp_replace(p_numero, '\D', '', 'g');
  if not found then raise exception 'Processo não encontrado neste escritório.' using errcode = 'P0002'; end if;
  if not v_proc.sigiloso_interno then raise exception 'Este processo não é restrito: não precisa de acesso de emergência.' using errcode = '22023'; end if;
  insert into app.processo_acessos (escritorio_id, processo_id, usuario_id, concedido_por, emergencia, justificativa, expira_em)
  values (app.tenant_atual(), v_proc.id, app.usuario_atual(), app.usuario_atual(), true, btrim(p_justificativa), v_ate)
  on conflict (processo_id, usuario_id) do update set emergencia = true, justificativa = excluded.justificativa, expira_em = excluded.expira_em,
    concedido_por = excluded.concedido_por, concedido_em = now()
  where app.processo_acessos.expira_em is not null;
  select nome into v_nome from app.usuarios where id = app.usuario_atual();
  insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
  select app.tenant_atual(), u.id, 'critico', 'quebra_do_vidro', left('Acesso de emergência ao processo ' || v_proc.numero, 200),
         left(v_nome || ' abriu o processo restrito por 24 horas. Motivo: ' || btrim(p_justificativa), 1000), v_proc.id,
         'quebra_vidro:' || v_proc.id || ':' || to_char(now(), 'YYYYMMDDHH24MI')
    from app.usuarios u
   where u.escritorio_id = app.tenant_atual() and u.ativo and u.id <> app.usuario_atual()
     and (u.id = v_proc.responsavel_id or u.papel = 'socio_admin'
          or exists (select 1 from app.processo_acessos a where a.processo_id = v_proc.id and a.usuario_id = u.id and not a.emergencia))
  on conflict do nothing;
  perform audit.evento(app.tenant_atual(), app.usuario_atual(), 'quebra_do_vidro', jsonb_build_object('processo_id', v_proc.id, 'justificativa', btrim(p_justificativa)));
  return query select v_proc.id, v_ate;
end $$;
grant execute on function app.quebrar_vidro(text, text) to sciadv_app;

-- 276: cofre de credenciais (portais dos tribunais, certificados) com o registro de cada uso.
create table if not exists app.cofre (
  id               uuid primary key default gen_random_uuid(),
  escritorio_id    uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo             text not null check (tipo in ('tribunal', 'certificado', 'outro')),
  nome             text not null check (length(nome) between 2 and 120),
  usuario_login    text check (usuario_login is null or length(usuario_login) <= 200),
  endereco         text check (endereco is null or endereco ~ '^https?://'),
  segredo_cifrado  text,
  arquivo_chave    text,
  arquivo_nome     text,
  validade         date,
  autorizados      uuid[] not null default '{}',
  observacao       text check (observacao is null or length(observacao) <= 1000),
  criado_por       uuid not null default app.usuario_atual(),
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);
create table if not exists app.cofre_usos (
  id            bigint generated always as identity primary key,
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  cofre_id      uuid not null references app.cofre(id) on delete cascade,
  usuario_id    uuid not null default app.usuario_atual(),
  acao          text not null check (acao in ('ver_senha', 'baixar_certificado', 'alterado')),
  motivo        text not null check (length(motivo) between 3 and 300),
  em            timestamptz not null default now()
);

-- 277: retenção por tipo de documento e o registro de cada descarte.
create table if not exists app.retencao_documentos (
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  tipo          text not null,
  anos          smallint not null check (anos between 1 and 100),
  contar_de     text not null default 'criacao' check (contar_de in ('criacao', 'encerramento')),
  primary key (escritorio_id, tipo)
);
create table if not exists app.descartes (
  id            bigint generated always as identity primary key,
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  documento_id  uuid not null,
  nome_arquivo  text not null,
  tipo          text not null,
  sha256        text,
  criado_em     timestamptz not null,
  regra         text not null,
  descartado_por uuid not null default app.usuario_atual(),
  descartado_em timestamptz not null default now()
);

-- 278: códigos de recuperação da verificação em duas etapas (uso único).
create table if not exists auth.codigos_recuperacao (
  usuario_id uuid not null,
  hash       text not null,
  criado_em  timestamptz not null default now(),
  usado_em   timestamptz,
  primary key (usuario_id, hash)
);
revoke all on auth.codigos_recuperacao from public;

create or replace function auth.gerar_codigos_recuperacao(p_hashes text[]) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  if app.usuario_atual() is null then raise exception 'Sessão sem usuário' using errcode = '42501'; end if;
  delete from auth.codigos_recuperacao where usuario_id = app.usuario_atual();
  insert into auth.codigos_recuperacao (usuario_id, hash) select app.usuario_atual(), h from unnest(p_hashes) h;
end $$;

create or replace function auth.usar_codigo_recuperacao(p_hash text) returns integer
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare v_n integer;
begin
  update auth.codigos_recuperacao set usado_em = now() where usuario_id = app.usuario_atual() and hash = p_hash and usado_em is null;
  if not found then return -1; end if;
  select count(*) into v_n from auth.codigos_recuperacao where usuario_id = app.usuario_atual() and usado_em is null;
  return v_n;
end $$;

create or replace function auth.codigos_restantes() returns integer
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select count(*)::integer from auth.codigos_recuperacao where usuario_id = app.usuario_atual() and usado_em is null
$$;
grant execute on function auth.gerar_codigos_recuperacao(text[]), auth.usar_codigo_recuperacao(text), auth.codigos_restantes() to sciadv_app;

-- 279: política de senha e de sessão por papel (vazio = vale a do escritório).
create table if not exists app.politicas_papel (
  escritorio_id        uuid not null default app.tenant_atual() references app.escritorios(id),
  papel                app.papel not null,
  senha_minima         smallint check (senha_minima is null or senha_minima between 8 and 64),
  senha_validade_dias  smallint check (senha_validade_dias is null or senha_validade_dias between 30 and 365),
  exigir_2fa           boolean,
  inatividade_minutos  smallint check (inatividade_minutos is null or inatividade_minutos between 5 and 480),
  primary key (escritorio_id, papel)
);

create or replace function app.politica_senha_papel(p_escritorio uuid, p_papel app.papel)
  returns table (senha_minima smallint, senha_variada boolean)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select greatest(e.senha_minima, coalesce(pp.senha_minima, e.senha_minima))::smallint, e.senha_variada
    from app.escritorios e left join app.politicas_papel pp on pp.escritorio_id = e.id and pp.papel = p_papel
   where e.id = p_escritorio
$$;
grant execute on function app.politica_senha_papel(uuid, app.papel) to sciadv_app;

create or replace function app.politica_senha_por_email(p_email text)
  returns table (senha_minima smallint, senha_variada boolean)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select greatest(e.senha_minima, coalesce(pp.senha_minima, e.senha_minima))::smallint, e.senha_variada
    from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
    left join app.politicas_papel pp on pp.escritorio_id = e.id and pp.papel = u.papel
   where lower(u.email) = lower(p_email)
$$;

create or replace function auth.minha_seguranca()
  returns table (ativo boolean, sessoes_desde timestamptz, totp_ativo boolean, totp_pendente text,
                 senha_vencida boolean, precisa_2fa boolean, inatividade_minutos smallint,
                 passkeys integer, somente_leitura boolean, acesso_ate date)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.ativo and (u.acesso_ate is null or u.acesso_ate >= (now() at time zone e.fuso_horario)::date),
         c.sessoes_desde, c.totp_ativado_em is not null and c.totp_segredo is not null, c.totp_pendente,
         coalesce(coalesce(pp.senha_validade_dias, e.senha_validade_dias) is not null and c.senha_hash is not null
                  and coalesce(c.senha_definida_em, c.atualizado_em) < now() - make_interval(days => coalesce(pp.senha_validade_dias, e.senha_validade_dias)), false),
         coalesce(pp.exigir_2fa, e.exigir_2fa) and not coalesce(c.totp_ativado_em is not null and c.totp_segredo is not null, false)
           and not exists (select 1 from auth.passkeys k where k.usuario_id = u.id),
         coalesce(pp.inatividade_minutos, e.inatividade_minutos),
         (select count(*)::integer from auth.passkeys k where k.usuario_id = u.id),
         u.somente_leitura, u.acesso_ate
    from app.usuarios u
    join app.escritorios e on e.id = u.escritorio_id
    left join app.politicas_papel pp on pp.escritorio_id = e.id and pp.papel = u.papel
    left join auth.credenciais c on c.usuario_id = u.id
   where u.id = app.usuario_atual() and u.escritorio_id = app.tenant_atual()
$$;

-- 280: incidentes de segurança, com prazos e o que já foi comunicado; o encarregado de dados (DPO) do escritório.
alter table app.escritorios add column if not exists encarregado_nome text check (encarregado_nome is null or length(encarregado_nome) <= 120);
alter table app.escritorios add column if not exists encarregado_email text check (encarregado_email is null or encarregado_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
create table if not exists app.incidentes (
  id                    uuid primary key default gen_random_uuid(),
  escritorio_id         uuid not null default app.tenant_atual() references app.escritorios(id),
  titulo                text not null check (length(titulo) between 5 and 200),
  descricao             text not null check (length(descricao) between 10 and 5000),
  ocorrido_em           timestamptz,
  conhecido_em          timestamptz not null,
  dados_afetados        text[] not null default '{}',
  titulares_estimados   integer check (titulares_estimados is null or titulares_estimados >= 0),
  risco                 text not null check (risco in ('baixo', 'relevante')),
  medidas               text check (medidas is null or length(medidas) <= 5000),
  anpd_comunicada_em    timestamptz,
  titulares_comunicados_em timestamptz,
  encerrado_em          timestamptz,
  criado_por            uuid not null default app.usuario_atual(),
  criado_em             timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['cofre', 'cofre_usos', 'retencao_documentos', 'descartes', 'politicas_papel', 'incidentes'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update on app.%I to sciadv_app', t);
  end loop;
  foreach t in array array['cofre', 'retencao_documentos', 'politicas_papel', 'incidentes'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
  end loop;
end $$;
grant delete on app.cofre, app.retencao_documentos, app.politicas_papel to sciadv_app;
create trigger auditoria after insert or update or delete on app.cofre for each row execute function audit.registrar();
create trigger auditoria after insert or update or delete on app.incidentes for each row execute function audit.registrar();
-- Cofre: só o sócio e as pessoas autorizadas em cada item enxergam a linha.
drop policy if exists autorizados on app.cofre;
create policy autorizados on app.cofre as restrictive
  using (app.papel_atual() = 'socio_admin' or app.usuario_atual() = any (autorizados))
  with check (app.papel_atual() = 'socio_admin');
drop policy if exists autorizados on app.cofre_usos;
create policy autorizados on app.cofre_usos as restrictive
  using (app.papel_atual() = 'socio_admin' or usuario_id = app.usuario_atual()) with check (usuario_id = app.usuario_atual());
-- Retenção, política por papel e incidentes: sócio administrador (leitura também da coordenação nos incidentes).
drop policy if exists so_socio on app.retencao_documentos;
create policy so_socio on app.retencao_documentos as restrictive using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_socio on app.politicas_papel;
create policy so_socio on app.politicas_papel as restrictive using (true) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_gestao on app.incidentes;
create policy so_gestao on app.incidentes as restrictive using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.descartes;
create policy so_gestao on app.descartes as restrictive using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() = 'socio_admin');
revoke update on app.descartes, app.cofre_usos from sciadv_app;
