-- 0077_servidor_operacao.sql
-- Infraestrutura, TI e operação corporativa (backlog 480 a 488):
-- 1. Autorização de suporte remoto por tempo limitado com código único em sha-256 (482).
-- 2. Passos guiados de troca de servidor (481).
-- 3. Eventos de auditoria: suporte_autorizado, suporte_revogado.

-- 1. Suporte remoto autorizado pelo sócio (482) ------------------------------------------------
create table if not exists app.suporte_autorizacoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  codigo_hash    text not null unique,
  motivo         text not null check (length(trim(motivo)) between 5 and 500),
  duracao_min    smallint not null check (duracao_min between 15 and 240),
  expira_em      timestamptz not null,
  revogado_em    timestamptz,
  revogado_por   uuid,
  autorizado_por uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, autorizado_por) references app.usuarios(escritorio_id, id) on delete cascade
);

create index if not exists suporte_autorizacoes_por_escritorio
  on app.suporte_autorizacoes (escritorio_id, criado_em desc);

alter table app.suporte_autorizacoes enable row level security;
alter table app.suporte_autorizacoes force row level security;
drop policy if exists isolamento_escritorio on app.suporte_autorizacoes;
create policy isolamento_escritorio on app.suporte_autorizacoes
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual());
drop policy if exists so_socio on app.suporte_autorizacoes;
create policy so_socio on app.suporte_autorizacoes as restrictive
  using (true) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_socio_apagar on app.suporte_autorizacoes;
create policy so_socio_apagar on app.suporte_autorizacoes as restrictive for delete
  using (app.papel_atual() = 'socio_admin');
grant select, insert, update on app.suporte_autorizacoes to sciadv_app, sciadv_worker;

-- 2. Troca de servidor guiada (481) ------------------------------------------------------------
create table if not exists app.troca_servidor_passos (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  passo          smallint not null check (passo between 1 and 6),
  concluido      boolean not null default false,
  observacao     text check (observacao is null or length(observacao) <= 500),
  atualizado_por uuid not null default app.usuario_atual(),
  atualizado_em  timestamptz not null default now(),
  primary key (escritorio_id, passo),
  foreign key (escritorio_id, atualizado_por) references app.usuarios(escritorio_id, id) on delete cascade
);

alter table app.troca_servidor_passos enable row level security;
alter table app.troca_servidor_passos force row level security;
drop policy if exists isolamento_escritorio on app.troca_servidor_passos;
create policy isolamento_escritorio on app.troca_servidor_passos
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.troca_servidor_passos;
create policy so_gestao on app.troca_servidor_passos as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao_apagar on app.troca_servidor_passos;
create policy so_gestao_apagar on app.troca_servidor_passos as restrictive for delete
  using (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update, delete on app.troca_servidor_passos to sciadv_app, sciadv_worker;

-- 3. Eventos de auditoria novos (lista fechada reescrita) --------------------------------------
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado',
                    'portal_acesso', 'portal_documento',
                    'documento_aberto', 'sessao_encerrada', 'login_suspeito', 'passkey_adicionada', 'passkey_removida',
                    'titular_relatorio', 'titular_eliminado', 'guarda_eliminada', 'somente_leitura_recusado',
                    'documento_ia', 'documento_assinado_icp',
                    'processo_aberto', 'quebra_do_vidro', 'cofre_uso', 'documento_descartado', 'codigo_recuperacao_usado',
                    'codigos_recuperacao_gerados', 'auditoria_exportada', 'incidente_registrado',
                    -- Áreas do direito (backlog 361 a 385)
                    'acordo_descumprido', 'cumprimento_aberto', 'lote_para_protocolo', 'triagem_aplicada',
                    -- Cliente empresa (backlog 386 a 400)
                    'aprovacao_cliente',
                    -- Documentos, arquivo e protocolo (backlog 419 a 434)
                    'documento_assinado_sciadv', 'documento_validado', 'procuracao_revogada',
                    'pasta_emprestada', 'malote_extraviado', 'assinatura_recusada',
                    'duplicado_mesclado', 'mesclagem_revertida', 'documento_link_aberto',
                    'exportacao_processo', 'item_restaurado',
                    -- Interface e uso diário (backlog 451 a 456)
                    'edicao_em_massa',
                    -- Migração e implantação (backlog 467 a 476)
                    'importacao_assinada', 'importacao_desfeita',
                    -- Infraestrutura, TI e operação (backlog 477 a 488)
                    'suporte_autorizado', 'suporte_revogado') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
  perform audit.conferir_comportamento(p_escritorio, coalesce(app.usuario_atual(), p_usuario), p_acao);
end $$;
