-- 0023_relatorios.sql
-- Relatórios e painel (backlog 95, 96, 98): permissão própria para o painel da gestão e
-- o juiz do processo, para os indicadores de êxito por área, vara e juiz.

alter table app.permissoes_papel drop constraint if exists permissoes_papel_permissao_check;
alter table app.permissoes_papel add constraint permissoes_papel_permissao_check
  check (permissao in ('financeiro', 'dar_baixa', 'triar_intimacoes', 'excluir', 'sigilo', 'auditoria', 'relatorios'));

create or replace function app.permissao_padrao(p_papel app.papel, p_permissao text) returns boolean
  language sql immutable
as $$
  select case
    when p_papel = 'socio_admin' then true
    when p_permissao in ('dar_baixa', 'triar_intimacoes') then true
    when p_permissao = 'excluir' then p_papel in ('coordenador', 'associado')
    when p_permissao in ('financeiro', 'sigilo', 'auditoria', 'relatorios') then p_papel = 'coordenador'
    else false
  end
$$;

alter table app.processos add column if not exists juiz text check (juiz is null or length(juiz) between 2 and 200);
