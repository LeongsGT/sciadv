-- 0022_seguranca.sql
-- Segurança e acesso (backlog 16, 17, 18, 20, 22):
--   * perfis de permissão configuráveis por papel (o sócio administrador sempre pode tudo);
--   * política do escritório: senha (tamanho, variedade, validade), 2FA obrigatório, inatividade;
--   * dois fatores (TOTP) e encerramento de sessões em outros dispositivos;
--   * eventos de acesso (login, 2FA, sessões) na trilha de auditoria.

-- 1. Permissões ----------------------------------------------------------------

-- Padrão de cada papel quando o escritório não configurou nada.
create or replace function app.permissao_padrao(p_papel app.papel, p_permissao text) returns boolean
  language sql immutable
as $$
  select case
    when p_papel = 'socio_admin' then true
    when p_permissao in ('dar_baixa', 'triar_intimacoes') then true
    when p_permissao = 'excluir' then p_papel in ('coordenador', 'associado')
    when p_permissao in ('financeiro', 'sigilo', 'auditoria') then p_papel = 'coordenador'
    else false
  end
$$;

create table if not exists app.permissoes_papel (
  id             uuid not null default gen_random_uuid() unique,
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  papel          app.papel not null check (papel <> 'socio_admin'),
  permissao      text not null check (permissao in ('financeiro', 'dar_baixa', 'triar_intimacoes', 'excluir', 'sigilo', 'auditoria')),
  permitido      boolean not null,
  atualizado_em  timestamptz not null default now(),
  primary key (escritorio_id, papel, permissao)
);
alter table app.permissoes_papel enable row level security;
alter table app.permissoes_papel force row level security;
drop policy if exists isolamento_escritorio on app.permissoes_papel;
create policy isolamento_escritorio on app.permissoes_papel
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Todos leem (a tela precisa saber o que mostrar); só o sócio administrador altera.
drop policy if exists so_socio on app.permissoes_papel;
create policy so_socio on app.permissoes_papel as restrictive for all
  using (true) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_socio_apaga on app.permissoes_papel;
grant select, insert, update on app.permissoes_papel to sciadv_app;
revoke delete on app.permissoes_papel from sciadv_app;
grant select on app.permissoes_papel to sciadv_worker;
drop trigger if exists auditoria on app.permissoes_papel;
create trigger auditoria after insert or update or delete on app.permissoes_papel
  for each row execute function audit.registrar();

-- A pessoa da sessão pode? (SECURITY DEFINER para valer igual dentro de políticas RLS.)
create or replace function app.pode(p_permissao text) returns boolean
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select case
    when app.papel_atual() is null then false
    when app.papel_atual() = 'socio_admin' then true
    else coalesce(
      (select pp.permitido from app.permissoes_papel pp
        where pp.escritorio_id = app.tenant_atual() and pp.papel = app.papel_atual() and pp.permissao = p_permissao),
      app.permissao_padrao(app.papel_atual(), p_permissao))
  end
$$;
grant execute on function app.pode(text), app.permissao_padrao(app.papel, text) to sciadv_app, sciadv_worker;

-- Financeiro: deixa de ser "só sócio e coordenação" fixo e passa a seguir a permissão.
do $$
declare t text;
begin
  foreach t in array array['contratos_honorarios', 'lancamentos'] loop
    execute format('drop policy if exists so_gestao on app.%I', t);
    execute format($p$create policy so_gestao on app.%I as restrictive using (app.pode('financeiro')) with check (app.pode('financeiro'))$p$, t);
  end loop;
end $$;

-- Auditoria: leitura por permissão (padrão: sócio e coordenação, como antes).
drop policy if exists leitura_gestores on audit.logs;
create policy leitura_gestores on audit.logs for select
  using (escritorio_id = app.tenant_atual() and app.pode('auditoria'));

-- 2. Política do escritório -----------------------------------------------------
alter table app.escritorios
  add column if not exists senha_minima         smallint not null default 8 check (senha_minima between 8 and 64),
  add column if not exists senha_variada        boolean  not null default false,   -- letras e números
  add column if not exists senha_validade_dias  smallint check (senha_validade_dias between 30 and 365),
  add column if not exists exigir_2fa           boolean  not null default false,
  add column if not exists inatividade_minutos  smallint check (inatividade_minutos between 5 and 480);

-- Regras de senha de um escritório (usada também sem sessão, no convite).
create or replace function app.politica_senha(p_escritorio uuid)
  returns table (senha_minima smallint, senha_variada boolean)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select e.senha_minima, e.senha_variada from app.escritorios e where e.id = p_escritorio
$$;
create or replace function app.politica_senha_por_email(p_email text)
  returns table (senha_minima smallint, senha_variada boolean)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select e.senha_minima, e.senha_variada
    from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
   where lower(u.email) = lower(p_email)
$$;
grant execute on function app.politica_senha(uuid), app.politica_senha_por_email(text) to sciadv_app;

-- 3. Credenciais: 2FA, sessões e data da senha ---------------------------------
alter table auth.credenciais
  add column if not exists totp_segredo       text,         -- cifrado pela API (AES-256-GCM)
  add column if not exists totp_pendente      text,         -- gerado, aguardando o primeiro código
  add column if not exists totp_ultimo_passo  bigint,       -- impede reaproveitar o mesmo código
  add column if not exists sessoes_desde      timestamptz,  -- sessões emitidas antes disto não valem
  add column if not exists senha_definida_em  timestamptz;
update auth.credenciais set senha_definida_em = atualizado_em where senha_definida_em is null and senha_hash is not null;

drop function if exists auth.dados_login(text);
create function auth.dados_login(p_email text)
  returns table (usuario_id uuid, escritorio_id uuid, papel app.papel, ativo boolean,
                 senha_hash text, totp_ativo boolean, totp_segredo text, bloqueado_ate timestamptz)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.id, u.escritorio_id, u.papel, u.ativo, c.senha_hash,
         c.totp_ativado_em is not null and c.totp_segredo is not null, c.totp_segredo, c.bloqueado_ate
    from app.usuarios u
    left join auth.credenciais c on c.usuario_id = u.id
   where lower(u.email) = lower(p_email)
$$;
grant execute on function auth.dados_login(text) to sciadv_app;

-- Estado de segurança da pessoa da sessão (para o guard e para a tela).
create or replace function auth.minha_seguranca()
  returns table (ativo boolean, sessoes_desde timestamptz, totp_ativo boolean, totp_pendente text,
                 senha_vencida boolean, precisa_2fa boolean, inatividade_minutos smallint)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.ativo, c.sessoes_desde, c.totp_ativado_em is not null and c.totp_segredo is not null, c.totp_pendente,
         coalesce(e.senha_validade_dias is not null and c.senha_hash is not null
                  and coalesce(c.senha_definida_em, c.atualizado_em) < now() - make_interval(days => e.senha_validade_dias), false),
         e.exigir_2fa and not coalesce(c.totp_ativado_em is not null and c.totp_segredo is not null, false),
         e.inatividade_minutos
    from app.usuarios u
    join app.escritorios e on e.id = u.escritorio_id
    left join auth.credenciais c on c.usuario_id = u.id
   where u.id = app.usuario_atual() and u.escritorio_id = app.tenant_atual()
$$;

-- Evento de segurança na trilha de auditoria (login, 2FA, sessões).
alter table audit.logs drop constraint if exists logs_operacao_check;
alter table audit.logs add constraint logs_operacao_check check (operacao in ('INSERT', 'UPDATE', 'DELETE', 'EVENTO'));
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso', p_usuario::text, 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
end $$;

-- Exige sessão e: a própria pessoa, ou sócio administrador do mesmo escritório.
create or replace function auth.exigir_si_ou_socio(p_usuario uuid) returns void
  language plpgsql stable security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  if app.usuario_atual() is null or app.tenant_atual() is null then
    raise exception 'Sessão sem usuário' using errcode = '42501';
  end if;
  if not exists (select 1 from app.usuarios u where u.id = p_usuario and u.escritorio_id = app.tenant_atual()) then
    raise exception 'Usuário não encontrado neste escritório' using errcode = '42501';
  end if;
  if p_usuario <> app.usuario_atual() and app.papel_atual() is distinct from 'socio_admin' then
    raise exception 'Somente sócio administrador pode fazer isso por outra pessoa' using errcode = '42501';
  end if;
end $$;

-- 2FA: gera (pendente), confirma com o primeiro código, desliga.
create or replace function auth.totp_preparar(p_segredo text) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  perform auth.exigir_si_ou_socio(app.usuario_atual());
  insert into auth.credenciais (usuario_id, totp_pendente) values (app.usuario_atual(), p_segredo)
  on conflict (usuario_id) do update set totp_pendente = excluded.totp_pendente;
end $$;

create or replace function auth.totp_confirmar(p_passo bigint) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  perform auth.exigir_si_ou_socio(app.usuario_atual());
  update auth.credenciais set totp_segredo = totp_pendente, totp_pendente = null, totp_ativado_em = now(), totp_ultimo_passo = p_passo
   where usuario_id = app.usuario_atual() and totp_pendente is not null;
  if not found then raise exception 'Gere o código QR antes de confirmar' using errcode = '22023'; end if;
  perform audit.evento(app.tenant_atual(), app.usuario_atual(), '2fa_ligado');
end $$;

create or replace function auth.totp_desligar(p_usuario uuid) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  perform auth.exigir_si_ou_socio(p_usuario);
  update auth.credenciais set totp_segredo = null, totp_pendente = null, totp_ativado_em = null, totp_ultimo_passo = null
   where usuario_id = p_usuario;
  perform audit.evento(app.tenant_atual(), p_usuario, '2fa_desligado');
end $$;

-- Segredo da pessoa da sessão (para conferir o código ao desligar ou ao confirmar).
create or replace function auth.meu_totp() returns table (segredo text, pendente text, ultimo_passo bigint)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select c.totp_segredo, c.totp_pendente, c.totp_ultimo_passo from auth.credenciais c where c.usuario_id = app.usuario_atual()
$$;

-- Registra o passo usado no login; devolve false se o código já foi usado.
create or replace function auth.totp_usar_passo(p_passo bigint) returns boolean
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  update auth.credenciais set totp_ultimo_passo = p_passo
   where usuario_id = app.usuario_atual() and (totp_ultimo_passo is null or totp_ultimo_passo < p_passo);
  return found;
end $$;

-- Encerra as sessões abertas (a pessoa recebe um token novo para continuar neste dispositivo).
-- p_desde vem do relógio da API, o mesmo que carimba os tokens.
create or replace function auth.encerrar_sessoes(p_usuario uuid, p_desde timestamptz default now()) returns timestamptz
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  perform auth.exigir_si_ou_socio(p_usuario);
  insert into auth.credenciais (usuario_id, sessoes_desde) values (p_usuario, p_desde)
  on conflict (usuario_id) do update set sessoes_desde = p_desde;
  perform audit.evento(app.tenant_atual(), p_usuario, 'sessoes_encerradas');
  return p_desde;
end $$;

-- Definir senha passa a registrar a data (validade). A API encerra as sessões antigas em seguida.
create or replace function auth.definir_senha(p_usuario uuid, p_hash text) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare
  v_papel app.papel;
begin
  if app.usuario_atual() is null or app.tenant_atual() is null then
    raise exception 'Sessão sem usuário' using errcode = '42501';
  end if;
  if p_hash is null or p_hash not like 'scrypt$%' then
    raise exception 'Formato de senha inválido' using errcode = '22023';
  end if;
  if not exists (select 1 from app.usuarios u
                  where u.id = p_usuario and u.escritorio_id = app.tenant_atual()) then
    raise exception 'Usuário não encontrado neste escritório' using errcode = '42501';
  end if;
  if p_usuario <> app.usuario_atual() then
    select u.papel into v_papel from app.usuarios u
     where u.id = app.usuario_atual() and u.escritorio_id = app.tenant_atual() and u.ativo;
    if v_papel is distinct from 'socio_admin' then
      raise exception 'Somente sócio administrador define a senha de outra pessoa' using errcode = '42501';
    end if;
  end if;

  insert into auth.credenciais (usuario_id, senha_hash, tentativas_falhas, bloqueado_ate, atualizado_em, senha_definida_em)
  values (p_usuario, p_hash, 0, null, now(), now())
  on conflict (usuario_id) do update
    set senha_hash = excluded.senha_hash, tentativas_falhas = 0, bloqueado_ate = null, atualizado_em = now(),
        senha_definida_em = now();

  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, campos_alterados)
  values (app.tenant_atual(), app.usuario_atual(), app.ip_atual(), 'auth.credenciais', p_usuario::text, 'UPDATE', array['senha_hash']);
end $$;

-- Situação de 2FA da equipe (tela de Configurações).
create or replace function auth.seguranca_da_equipe() returns table (usuario_id uuid, totp_ativo boolean, senha_definida_em timestamptz)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.id, c.totp_ativado_em is not null and c.totp_segredo is not null, c.senha_definida_em
    from app.usuarios u left join auth.credenciais c on c.usuario_id = u.id
   where u.escritorio_id = app.tenant_atual()
$$;

grant execute on function auth.minha_seguranca(), audit.evento(uuid, uuid, text, jsonb), auth.exigir_si_ou_socio(uuid),
  auth.totp_preparar(text), auth.totp_confirmar(bigint), auth.totp_desligar(uuid), auth.meu_totp(), auth.totp_usar_passo(bigint),
  auth.encerrar_sessoes(uuid, timestamptz), auth.definir_senha(uuid, text), auth.seguranca_da_equipe() to sciadv_app;
