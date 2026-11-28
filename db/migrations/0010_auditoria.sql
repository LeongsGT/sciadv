-- 0010_auditoria.sql
-- Trilha de auditoria imutável (RNF-05): usuário, IP, data/hora, valor anterior e novo.

create table audit.logs (
  id              bigint generated always as identity primary key,
  escritorio_id   uuid,
  usuario_id      uuid,                               -- nulo = ação de sistema (worker)
  ip              inet,
  tabela          text not null,
  registro_id     text not null,
  operacao        text not null check (operacao in ('INSERT', 'UPDATE', 'DELETE')),
  antes           jsonb,
  depois          jsonb,
  campos_alterados text[],
  criado_em       timestamptz not null default now()
);
create index logs_registro on audit.logs (tabela, registro_id, criado_em desc);
create index logs_escritorio on audit.logs (escritorio_id, criado_em desc);

-- SECURITY DEFINER: a API não tem INSERT em audit.logs; só o trigger grava.
create or replace function audit.registrar() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
declare
  v_antes  jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_depois jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_linha  jsonb := coalesce(v_depois, v_antes);
  v_campos text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into v_campos
      from jsonb_object_keys(v_depois) k
     where k <> 'atualizado_em'
       and v_depois -> k is distinct from v_antes -> k;
    if v_campos is null then
      return null;                                    -- nada mudou de fato
    end if;
  end if;

  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao,
                          antes, depois, campos_alterados)
  values ((v_linha ->> 'escritorio_id')::uuid, app.usuario_atual(), app.ip_atual(),
          tg_table_schema || '.' || tg_table_name,
          coalesce(v_linha ->> 'id', v_linha ->> 'usuario_id', v_linha ->> 'prazo_id'),
          tg_op, v_antes, v_depois, v_campos);
  return null;
end $$;

-- Imutabilidade: nem o dono da tabela altera ou apaga registros sem antes remover este trigger.
create or replace function audit.bloquear_alteracao() returns trigger
  language plpgsql
as $$
begin
  raise exception 'audit.logs é somente inserção' using errcode = '42501';
end $$;

create trigger logs_imutavel before update or delete on audit.logs
  for each row execute function audit.bloquear_alteracao();
create trigger logs_sem_truncate before truncate on audit.logs
  for each statement execute function audit.bloquear_alteracao();

-- Tabelas auditadas
create trigger auditoria after insert or update or delete on app.prazos
  for each row execute function audit.registrar();
create trigger auditoria after insert or update or delete on app.prazo_marcos
  for each row execute function audit.registrar();
create trigger auditoria after insert or update or delete on app.tarefas
  for each row execute function audit.registrar();
create trigger auditoria after insert or update or delete on app.usuarios
  for each row execute function audit.registrar();
create trigger auditoria after insert or update or delete on app.processo_acessos
  for each row execute function audit.registrar();
create trigger auditoria after insert or update or delete on app.convites
  for each row execute function audit.registrar();
create trigger auditoria after insert or update or delete on app.oabs
  for each row execute function audit.registrar();
create trigger auditoria after update of status, acao, processo_id on app.intimacoes
  for each row execute function audit.registrar();
create trigger auditoria after update of sigiloso_interno, responsavel_id, status on app.processos
  for each row execute function audit.registrar();
create trigger auditoria after update on app.escritorios
  for each row execute function audit.registrar();
