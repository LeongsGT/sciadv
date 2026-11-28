-- 0013_gestao_senhas.sql
-- Troca e definição de senha sem dar à API acesso direto ao schema auth.
-- As regras ficam no banco: cada um troca a própria senha; só sócio administrador
-- define a senha de outra pessoa, e só dentro do próprio escritório.

-- Hash da senha do próprio usuário da sessão (para conferir a senha atual na troca).
create or replace function auth.hash_minha_senha() returns text
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select c.senha_hash from auth.credenciais c where c.usuario_id = app.usuario_atual()
$$;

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

  insert into auth.credenciais (usuario_id, senha_hash, tentativas_falhas, bloqueado_ate, atualizado_em)
  values (p_usuario, p_hash, 0, null, now())
  on conflict (usuario_id) do update
    set senha_hash = excluded.senha_hash, tentativas_falhas = 0, bloqueado_ate = null, atualizado_em = now();

  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, campos_alterados)
  values (app.tenant_atual(), app.usuario_atual(), app.ip_atual(), 'auth.credenciais', p_usuario::text, 'UPDATE', array['senha_hash']);
end $$;

grant execute on function auth.hash_minha_senha(), auth.definir_senha(uuid, text) to sciadv_app;
