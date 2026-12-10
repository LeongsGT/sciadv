-- 0078_licenca_comercial.sql
-- Licença, planos, telemetria, pedidos de recurso, indicação e comunidade (backlog 489 a 499).

-- 1. Licença, plano, assentos, ativação offline, telemetria e indicação (489, 490, 493, 494, 498)
create table if not exists app.licencas (
  escritorio_id    uuid primary key default app.tenant_atual() references app.escritorios(id),
  plano            text not null default 'completo' check (plano in ('teste', 'essencial', 'profissional', 'completo')),
  assentos         integer not null default 10 check (assentos between 1 and 10000),
  valida_ate       date,
  chave_offline    text,
  situacao         text not null default 'ativa' check (situacao in ('teste', 'ativa', 'atraso', 'suspensa', 'expirada')),
  recursos         jsonb not null default '{}'::jsonb,
  telemetria_ativa boolean not null default false,
  codigo_indicacao text unique,
  indicado_por     text,
  atualizado_em    timestamptz not null default now()
);

alter table app.licencas enable row level security;
alter table app.licencas force row level security;
drop policy if exists isolamento_escritorio on app.licencas;
create policy isolamento_escritorio on app.licencas
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual());
drop policy if exists so_socio on app.licencas;
create policy so_socio on app.licencas as restrictive
  using (true) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_socio_apagar on app.licencas;
create policy so_socio_apagar on app.licencas as restrictive for delete
  using (app.papel_atual() = 'socio_admin');
grant select, insert, update on app.licencas to sciadv_app, sciadv_worker;

-- 2. Pedidos de recurso (497) ------------------------------------------------------------------
create table if not exists app.pedidos_recurso (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id    uuid not null default app.usuario_atual(),
  titulo        text not null check (length(trim(titulo)) between 4 and 160),
  descricao     text not null check (length(trim(descricao)) between 10 and 2000),
  estado        text not null default 'em_analise' check (estado in ('em_analise', 'aceito', 'lancado', 'nao_previsto')),
  resposta      text check (resposta is null or length(resposta) <= 1000),
  votos         integer not null default 1 check (votos >= 1),
  criado_em     timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

alter table app.pedidos_recurso enable row level security;
alter table app.pedidos_recurso force row level security;
drop policy if exists isolamento_escritorio on app.pedidos_recurso;
create policy isolamento_escritorio on app.pedidos_recurso
  using (escritorio_id = app.tenant_atual())
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update on app.pedidos_recurso to sciadv_app, sciadv_worker;

-- 3. Acervo compartilhado da comunidade (499) --------------------------------------------------
create table if not exists app.comunidade_acervo (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null default app.usuario_atual(),
  tipo           text not null check (tipo in ('modelo', 'tese')),
  area           text not null default 'geral' check (length(trim(area)) between 2 and 60),
  titulo         text not null check (length(trim(titulo)) between 4 and 160),
  conteudo       text not null check (length(trim(conteudo)) between 20 and 20000),
  autor_exibicao text not null check (length(trim(autor_exibicao)) between 2 and 120),
  curado         boolean not null default false,
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

alter table app.comunidade_acervo enable row level security;
alter table app.comunidade_acervo force row level security;
drop policy if exists isolamento_escritorio on app.comunidade_acervo;
create policy isolamento_escritorio on app.comunidade_acervo
  using (escritorio_id = app.tenant_atual() or curado = true)
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update on app.comunidade_acervo to sciadv_app, sciadv_worker;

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
                    'importacao_assinada', 'importacao_desfeita',
                    -- Infraestrutura, TI e operação (backlog 477 a 488)
                    'suporte_autorizado', 'suporte_revogado',
                    -- Licença e comercial (backlog 489 a 500)
                    'licenca_ativada', 'telemetria_alterada') then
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
