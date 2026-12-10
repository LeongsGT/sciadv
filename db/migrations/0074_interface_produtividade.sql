-- 0074_interface_produtividade.sql
-- Interface e uso diário (backlog 451 a 456): tela inicial personalizável, filtros favoritos e
-- último filtro lembrado por tela, edição em massa auditada, marca no portal e nos e-mails, e
-- anotações de leitura em tela cheia para documentos e peças.

-- 1. Preferências de tela inicial e último filtro por tela (451 e 452) -------------------------
alter table app.preferencias_usuario
  add column if not exists tela_inicial jsonb,
  add column if not exists ultimos_filtros jsonb not null default '{}'::jsonb;

alter table app.filtros_salvos
  add column if not exists favorito boolean not null default false;

create index if not exists filtros_salvos_usuario_tela
  on app.filtros_salvos (escritorio_id, usuario_id, tela, favorito desc, nome);

-- 2. Marca do escritório no portal e nos e-mails (455) -----------------------------------------
alter table app.timbre
  add column if not exists no_portal boolean not null default true,
  add column if not exists nos_emails boolean not null default true;

-- Atualiza portal.dados para entregar também a marca do escritório (quando ativa no portal).
create or replace function portal.dados(p_hash text) returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  l record;
  v jsonb;
begin
  select * into l from portal.link(p_hash);
  if not found then return null; end if;
  update app.portal_acessos set ultimo_acesso_em = now(), acessos = acessos + 1 where id = l.acesso_id;
  perform audit.evento(l.escritorio_id, null, 'portal_acesso', jsonb_build_object('pessoa_id', l.pessoa_id, 'link', l.acesso_id));
  select jsonb_build_object(
    'escritorio', (
      select jsonb_build_object(
        'nome', e.nome,
        'cidade', e.cidade,
        'uf', e.uf,
        'marca', (
          select jsonb_build_object(
            'cor', t.cor,
            'cabecalho', t.cabecalho,
            'rodape', t.rodape,
            'temLogo', t.logo_storage_key is not null
          )
          from app.timbre t
          where t.escritorio_id = e.id and t.no_portal
        )
      )
      from app.escritorios e
      where e.id = l.escritorio_id
    ),
    'cliente', (select pe.nome from app.pessoas pe where pe.id = l.pessoa_id),
    'resumo', (select jsonb_build_object(
        'emAndamento', count(*) filter (where pr.status <> 'arquivado'),
        'encerrados', count(*) filter (where pr.status = 'arquivado'),
        'proximasAudiencias', (select count(*) from app.eventos ev where ev.processo_id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id))
                                  and ev.cancelado_em is null and ev.tipo = 'audiencia' and ev.inicio > now()),
        'movimentados30dias', count(*) filter (where pr.ultima_movimentacao_em > now() - interval '30 days'))
      from app.processos pr where pr.id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id))),
    'processos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', pr.id, 'numero_cnj', app.cnj_formatar(pr.numero_cnj), 'classe', pr.classe, 'assunto', pr.assunto,
        'orgao', pr.orgao_julgador, 'situacao', pr.status, 'fase', pr.fase, 'proximo_passo', pr.proximo_passo_cliente,
        'fase_desde', (select f.inicio from app.processo_fases f where f.processo_id = pr.id and f.fim is null),
        'ultima_movimentacao', pr.ultima_movimentacao_em,
        'andamentos', coalesce((select jsonb_agg(jsonb_build_object('data', an.data_hora, 'descricao', an.descricao) order by an.data_hora desc)
                                  from (select * from app.andamentos an where an.processo_id = pr.id order by an.data_hora desc limit 30) an), '[]'::jsonb),
        'audiencias', coalesce((select jsonb_agg(jsonb_build_object('inicio', ev.inicio, 'titulo', ev.titulo, 'modalidade', ev.modalidade, 'endereco', ev.endereco) order by ev.inicio)
                                  from app.eventos ev where ev.processo_id = pr.id and ev.cancelado_em is null and ev.tipo = 'audiencia' and ev.inicio > now()), '[]'::jsonb)
      ) order by pr.criado_em desc)
      from app.processos pr where pr.id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id))), '[]'::jsonb),
    'documentos', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'nome', d.nome_arquivo, 'descricao', d.descricao, 'criado_em', d.criado_em,
                                                                'numero_cnj', app.cnj_formatar(pr.numero_cnj)) order by d.criado_em desc)
      from app.documentos d left join app.processos pr on pr.id = d.processo_id
     where d.escritorio_id = l.escritorio_id and d.excluido_em is null and d.compartilhar_cliente
       and (d.pessoa_id = l.pessoa_id or d.processo_id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id)))), '[]'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function portal.logo(p_hash text)
  returns table (logo_storage_key text, logo_mime text)
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  l record;
begin
  select * into l from portal.link(p_hash);
  if not found then return; end if;
  return query
    select t.logo_storage_key, t.logo_mime
      from app.timbre t
     where t.escritorio_id = l.escritorio_id
       and t.no_portal
       and t.logo_storage_key is not null
     limit 1;
end $$;

revoke all on function portal.dados(text), portal.logo(text) from public;
grant execute on function portal.dados(text), portal.logo(text) to sciadv_app, sciadv_worker;

-- 3. Anotações de leitura em tela cheia para documento e peça (456) ----------------------------
create table if not exists app.anotacoes_leitura (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id    uuid not null default app.usuario_atual(),
  alvo_tipo     text not null check (alvo_tipo in ('documento', 'peca')),
  alvo_id       uuid not null,
  trecho        text check (trecho is null or length(trim(trecho)) <= 500),
  nota          text not null check (length(trim(nota)) between 1 and 4000),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

create index if not exists anotacoes_leitura_alvo
  on app.anotacoes_leitura (escritorio_id, usuario_id, alvo_tipo, alvo_id, criado_em desc);

alter table app.anotacoes_leitura enable row level security;
alter table app.anotacoes_leitura force row level security;
drop policy if exists isolamento_escritorio on app.anotacoes_leitura;
create policy isolamento_escritorio on app.anotacoes_leitura
  using (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual())
  with check (escritorio_id = app.tenant_atual() and usuario_id = app.usuario_atual());
grant select, insert, update, delete on app.anotacoes_leitura to sciadv_app;
grant select, insert, update, delete on app.anotacoes_leitura to sciadv_worker;

-- 4. Evento de auditoria para edição em massa (454) --------------------------------------------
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
                    'edicao_em_massa') then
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
