-- 0076_migracao_implantacao.sql
-- Migração e implantação (backlog 467 a 476):
-- 1. Amplia app.importacoes com sistema de origem, registro de IDs criados (para desfazer
--    importação inteira, 475), conferência/assinatura do relatório (470) e modo coexistência (472).
-- 2. Acompanhamento diário das 2 primeiras semanas de implantação (473).
-- 3. Prova curta de treinamento por papel com registro de quem fez (474).
-- 4. Novos eventos de auditoria: importacao_assinada, importacao_desfeita.

-- 1. Amplia app.importacoes --------------------------------------------------------------------
alter table app.importacoes
  drop constraint if exists importacoes_tipo_check;

alter table app.importacoes
  add constraint importacoes_tipo_check
    check (tipo in ('clientes', 'processos', 'andamentos', 'prazos', 'financeiro', 'documentos')),
  add column if not exists sistema_origem text not null default 'outro'
    check (sistema_origem in ('astrea', 'projuris', 'advbox', 'cpj', 'saj_adv', 'excel', 'outro')),
  add column if not exists coexistencia boolean not null default false,
  add column if not exists criados jsonb not null default '{}'::jsonb,
  add column if not exists rejeitadas jsonb not null default '[]'::jsonb,
  add column if not exists assinada_em timestamptz,
  add column if not exists assinada_por uuid,
  add column if not exists assinatura_obs text check (assinatura_obs is null or length(assinatura_obs) <= 500),
  add column if not exists desfeita_em timestamptz,
  add column if not exists desfeita_por uuid;

-- Garante permissão de update em app.importacoes (necessária para assinar e desfazer)
-- e delete em app.andamentos para reverter andamentos importados no lote.
grant select, insert, update on app.importacoes to sciadv_app, sciadv_worker;
grant delete on app.andamentos to sciadv_app;

-- 2. Acompanhamento diário das duas primeiras semanas de implantação (473) ---------------------
create table if not exists app.implantacao_diario (
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  dia           smallint not null check (dia between 1 and 10),
  situacao      text not null default 'pendente' check (situacao in ('pendente', 'ok', 'problema')),
  observacao    text check (observacao is null or length(observacao) <= 1000),
  atualizado_por uuid not null default app.usuario_atual(),
  atualizado_em timestamptz not null default now(),
  primary key (escritorio_id, dia),
  foreign key (escritorio_id, atualizado_por) references app.usuarios(escritorio_id, id) on delete cascade
);

alter table app.implantacao_diario enable row level security;
alter table app.implantacao_diario force row level security;
drop policy if exists isolamento_escritorio on app.implantacao_diario;
create policy isolamento_escritorio on app.implantacao_diario
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.implantacao_diario;
create policy so_gestao on app.implantacao_diario as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao_apagar on app.implantacao_diario;
create policy so_gestao_apagar on app.implantacao_diario as restrictive for delete
  using (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update, delete on app.implantacao_diario to sciadv_app, sciadv_worker;

-- 3. Prova curta de treinamento por papel (474) ------------------------------------------------
create table if not exists app.treinamento_provas (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id    uuid not null default app.usuario_atual(),
  papel         text not null check (papel in ('socio_admin', 'coordenador', 'advogado', 'estagiario', 'secretaria', 'financeiro')),
  acertos       smallint not null check (acertos >= 0),
  total         smallint not null check (total > 0 and acertos <= total),
  aprovado      boolean not null,
  concluido_em  timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

create index if not exists treinamento_provas_usuario
  on app.treinamento_provas (escritorio_id, usuario_id, concluido_em desc);

alter table app.treinamento_provas enable row level security;
alter table app.treinamento_provas force row level security;
drop policy if exists isolamento_escritorio on app.treinamento_provas;
create policy isolamento_escritorio on app.treinamento_provas
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert on app.treinamento_provas to sciadv_app, sciadv_worker;

-- 4. Eventos de auditoria novos (lista fechada reescrita) --------------------------------------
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
                    'importacao_assinada', 'importacao_desfeita') then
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
