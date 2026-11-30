-- 0028_infraestrutura.sql
-- Base e infraestrutura (backlog 9, 11, 12): anexos cifrados em disco. Os documentos antigos
-- ficam marcados como não cifrados e o vigia cifra aos poucos; os novos já nascem cifrados.

alter table app.documentos add column if not exists arquivo_cifrado boolean not null default false;
alter table app.documentos alter column arquivo_cifrado set default true;
create index if not exists documentos_a_cifrar on app.documentos (criado_em) where not arquivo_cifrado;

-- Exportações entram na trilha de auditoria.
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso', p_usuario::text, 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
end $$;
