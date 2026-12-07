-- 0070_modelo_blocos.sql
-- Modelos com blocos reutilizáveis (backlog 430): mudar o endereço do escritório, o rodapé ou um
-- fecho padrão em um lugar só e valer em todos os modelos que o citam por {{bloco.nome}}.

-- Endereço completo do escritório para o campo {{escritorio.endereco}}, usado tanto direto nos
-- modelos quanto dentro de blocos reutilizáveis.
alter table app.escritorios
  add column if not exists endereco text check (endereco is null or length(trim(endereco)) between 3 and 300);

-- Blocos reutilizáveis de cada escritório. O nome segue a mesma gramática dos campos do motor
-- (minúsculas, dígitos e _, começando por letra) e não pode colidir com os prefixos de campo.
create table if not exists app.modelo_blocos (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  nome          text not null check (
                  nome ~ '^[a-z][a-z0-9_]*$'
                  and length(nome) between 1 and 80
                  and nome not in ('cliente', 'processo', 'contrato', 'escritorio', 'advogado', 'data')
                ),
  descricao     text check (descricao is null or length(descricao) <= 300),
  conteudo      text not null check (length(trim(conteudo)) >= 1 and length(conteudo) <= 20000),
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (escritorio_id, id),
  unique (escritorio_id, nome)
);

alter table app.modelo_blocos enable row level security;
alter table app.modelo_blocos force row level security;

drop policy if exists isolamento_escritorio on app.modelo_blocos;
create policy isolamento_escritorio on app.modelo_blocos
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual());

grant select, insert, update, delete on app.modelo_blocos to sciadv_app;
grant select, insert, update, delete on app.modelo_blocos to sciadv_worker;

drop trigger if exists modelo_blocos_atualizado on app.modelo_blocos;
create trigger modelo_blocos_atualizado before update on app.modelo_blocos
  for each row execute function app.tocar_atualizado_em();

drop trigger if exists auditoria on app.modelo_blocos;
create trigger auditoria after insert or update or delete on app.modelo_blocos
  for each row execute function audit.registrar();
