-- demo_senhas.sql
-- Senha dos usuários de demonstração: sciadv123 (hash scrypt, formato da API: apps/api/src/auth/token.ts).
-- Só para desenvolvimento e para o app de demonstração. NUNCA rodar em produção.
insert into auth.credenciais (usuario_id, senha_hash)
select u.id, 'scrypt$16384$8$1$5pGv43WS0KglUHuhfPJtPw==$8iB0rANikII9kzKMgW1cltRlSLruNbxkeBTUqsdmpGg='
  from app.usuarios u
 where u.escritorio_id = '5c1ad000-0000-4000-8000-000000000001'
on conflict (usuario_id) do nothing;
