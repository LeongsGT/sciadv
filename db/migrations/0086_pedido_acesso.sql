-- 0086_pedido_acesso.sql
-- Pedido de acesso pela tela de entrada (0.9.7): quem ainda não tem conta se cadastra com nome,
-- e-mail e senha, e a conta nasce desligada até um sócio administrador aprovar em Equipe.
-- A conta desligada não entra (o login já recusa quem não está ativo) e não ocupa assento.

alter table app.usuarios add column if not exists acesso_pedido_em timestamptz;

comment on column app.usuarios.acesso_pedido_em is
  'Quando a pessoa pediu acesso pela tela de entrada. Fica preenchido enquanto o pedido espera resposta do sócio.';

create index if not exists usuarios_pedidos_acesso on app.usuarios (escritorio_id, acesso_pedido_em)
  where acesso_pedido_em is not null;
