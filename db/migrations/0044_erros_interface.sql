-- 0044_erros_interface.sql
-- Painel de erros de tela para o suporte (backlog 116). Os erros da interface já iam para o
-- registro da API; agora ficam também numa tabela, agrupados na tela "Sobre" do sócio. Guardados
-- por 90 dias. Não têm dados de processo: mensagem, endereço da tela, referência e navegador.
create table if not exists app.erros_interface (
  id         bigint generated always as identity primary key,
  mensagem   text not null,
  tela       text,
  referencia text,
  navegador  text,
  pilha      text,
  criado_em  timestamptz not null default now()
);
create index if not exists erros_interface_criado on app.erros_interface (criado_em desc);
revoke all on app.erros_interface from public;
grant select, insert, delete on app.erros_interface to sciadv_worker;
