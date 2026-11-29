-- 0017_convites.sql
-- Convite de usuário (backlog 3): o sócio cadastra a pessoa sem senha e recebe um código
-- de uso único, válido por 7 dias; a pessoa entra com e-mail + código e define a senha.
-- O código nunca fica no banco, só o SHA-256 dele (gerado pela API).

create table if not exists auth.convites (
  usuario_id   uuid primary key references app.usuarios(id) on delete cascade,
  codigo_hash  char(64) not null,
  expira_em    timestamptz not null,
  criado_por   uuid not null references app.usuarios(id),
  criado_em    timestamptz not null default now(),
  usado_em     timestamptz
);
revoke all on auth.convites from public;

-- Sócio administrador registra (ou renova) o convite de alguém do próprio escritório.
create or replace function auth.registrar_convite(p_usuario uuid, p_codigo_hash text, p_dias int default 7)
  returns timestamptz
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare
  v_expira timestamptz := now() + make_interval(days => greatest(1, least(p_dias, 30)));
begin
  if not exists (select 1 from app.usuarios u where u.id = app.usuario_atual()
                  and u.escritorio_id = app.tenant_atual() and u.ativo and u.papel = 'socio_admin') then
    raise exception 'Somente sócio administrador convida pessoas' using errcode = '42501';
  end if;
  if not exists (select 1 from app.usuarios u where u.id = p_usuario and u.escritorio_id = app.tenant_atual() and u.ativo) then
    raise exception 'Pessoa não encontrada neste escritório' using errcode = '42501';
  end if;
  if p_codigo_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Código inválido' using errcode = '22023';
  end if;
  insert into auth.convites (usuario_id, codigo_hash, expira_em, criado_por)
  values (p_usuario, p_codigo_hash, v_expira, app.usuario_atual())
  on conflict (usuario_id) do update
    set codigo_hash = excluded.codigo_hash, expira_em = excluded.expira_em, criado_por = excluded.criado_por,
        criado_em = now(), usado_em = null;
  return v_expira;
end $$;

-- Aceite (sem sessão): confere e-mail + código, grava a senha e consome o convite.
-- Devolve o usuário e o escritório para a API emitir a sessão; nada se não conferir.
create or replace function auth.aceitar_convite(p_email text, p_codigo_hash text, p_senha_hash text)
  returns table (usuario_id uuid, escritorio_id uuid)
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare
  v_usuario app.usuarios%rowtype;
begin
  if p_senha_hash is null or p_senha_hash not like 'scrypt$%' then
    raise exception 'Formato de senha inválido' using errcode = '22023';
  end if;
  select u.* into v_usuario from app.usuarios u
    join auth.convites c on c.usuario_id = u.id
   where lower(u.email) = lower(p_email) and u.ativo
     and c.codigo_hash = p_codigo_hash and c.usado_em is null and c.expira_em > now();
  if not found then
    return;
  end if;
  update auth.convites set usado_em = now() where convites.usuario_id = v_usuario.id;
  insert into auth.credenciais (usuario_id, senha_hash, tentativas_falhas, bloqueado_ate, atualizado_em)
  values (v_usuario.id, p_senha_hash, 0, null, now())
  on conflict on constraint credenciais_pkey do update
    set senha_hash = excluded.senha_hash, tentativas_falhas = 0, bloqueado_ate = null, atualizado_em = now();
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, campos_alterados)
  values (v_usuario.escritorio_id, v_usuario.id, null, 'auth.credenciais', v_usuario.id::text, 'UPDATE', array['convite_aceito']);
  return query select v_usuario.id, v_usuario.escritorio_id;
end $$;

-- Situação dos convites do escritório (para a tela de Equipe), sem expor os hashes.
create or replace function auth.convites_do_escritorio()
  returns table (usuario_id uuid, expira_em timestamptz, usado_em timestamptz, tem_senha boolean)
  language sql security definer stable
  set search_path = pg_catalog, app, auth
as $$
  select u.id, c.expira_em, c.usado_em, (cr.senha_hash is not null)
    from app.usuarios u
    left join auth.convites c on c.usuario_id = u.id
    left join auth.credenciais cr on cr.usuario_id = u.id
   where u.escritorio_id = app.tenant_atual()
$$;

revoke all on function auth.registrar_convite(uuid, text, int), auth.aceitar_convite(text, text, text), auth.convites_do_escritorio() from public;
grant execute on function auth.registrar_convite(uuid, text, int), auth.aceitar_convite(text, text, text), auth.convites_do_escritorio() to sciadv_app;
