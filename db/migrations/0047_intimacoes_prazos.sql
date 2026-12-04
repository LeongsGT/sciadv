-- 0047_intimacoes_prazos.sql
-- Intimações e prazos (backlog 141 a 150).

-- 141 e 147: sugestão da IA (prazo e tarefa) guardada na intimação ------------------------------
alter table app.intimacoes
  add column if not exists sugestao_ia jsonb,
  add column if not exists sugestao_ia_em timestamptz,
  add column if not exists origem text not null default 'djen' check (origem in ('djen', 'diario', 'email', 'manual'));
alter table app.config_ia add column if not exists sugerir_prazos boolean not null default true;

-- 142: conferência dupla por tipo de prazo --------------------------------------------------
alter table app.escritorios add column if not exists conferencia_dupla text[] not null default '{}';
alter table app.prazos
  add column if not exists conferido2_por uuid,
  add column if not exists conferido2_em timestamptz,
  add column if not exists conferencias_exigidas smallint not null default 1 check (conferencias_exigidas between 1 and 2);

-- 143: catálogo de feriados estaduais, municipais e móveis (o escritório confere e importa) -----
create table if not exists ref.feriados_catalogo (
  id          integer generated always as identity primary key,
  abrangencia text not null check (abrangencia in ('estadual', 'municipal', 'movel')),
  uf          app.uf,
  municipio   text,
  dia         smallint check (dia between 1 and 31),
  mes         smallint check (mes between 1 and 12),
  regra       text check (regra in ('carnaval_segunda', 'carnaval_terca', 'quarta_santa', 'quinta_santa', 'corpus_christi')),
  descricao   text not null,
  fonte       text not null,
  check ((abrangencia = 'movel') = (regra is not null)),
  check (abrangencia = 'movel' or (dia is not null and mes is not null and uf is not null)),
  check ((abrangencia = 'municipal') = (municipio is not null))
);
grant select on ref.feriados_catalogo to sciadv_app, sciadv_worker;
alter table app.calendario_escritorio add column if not exists catalogo_id integer references ref.feriados_catalogo(id);
create unique index if not exists calendario_escritorio_catalogo
  on app.calendario_escritorio (escritorio_id, catalogo_id, data_inicio, coalesce(comarca, '')) where catalogo_id is not null;

-- 144: portaria de suspensão ou indisponibilidade: prazos refeitos sozinhos --------------------
alter table app.calendario_escritorio add column if not exists prazos_recalculados integer;

-- 149: plantão ---------------------------------------------------------------------------------
alter table app.escritorios
  add column if not exists expediente_inicio time not null default '08:00',
  add column if not exists expediente_fim time not null default '19:00';
create table if not exists app.plantoes (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id    uuid not null,
  inicio        timestamptz not null,
  fim           timestamptz not null,
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  check (fim > inicio and fim - inicio <= interval '31 days'),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
create index if not exists plantoes_periodo on app.plantoes (escritorio_id, inicio, fim);
alter table app.plantoes enable row level security;
alter table app.plantoes force row level security;
drop policy if exists isolamento_escritorio on app.plantoes;
create policy isolamento_escritorio on app.plantoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, delete on app.plantoes to sciadv_app;
grant select on app.plantoes to sciadv_worker;
drop trigger if exists auditoria on app.plantoes;
create trigger auditoria after insert or update or delete on app.plantoes for each row execute function audit.registrar();
alter table app.alertas add column if not exists plantao_de uuid;

-- 148: WhatsApp (API oficial da Meta) ------------------------------------------------------
alter table app.usuarios add column if not exists whatsapp text check (whatsapp is null or whatsapp ~ '^[0-9]{12,13}$');
create table if not exists app.config_whatsapp (
  escritorio_id  uuid primary key default app.tenant_atual() references app.escritorios(id),
  token_cifrado  text not null,
  telefone_id    text not null check (telefone_id ~ '^[0-9]{5,30}$'),
  modelo         text not null check (modelo ~ '^[a-z0-9_]{1,100}$'),
  idioma         text not null default 'pt_BR',
  ativo          boolean not null default true,
  atualizado_em  timestamptz not null default now()
);
alter table app.config_whatsapp enable row level security;
alter table app.config_whatsapp force row level security;
drop policy if exists isolamento_escritorio on app.config_whatsapp;
create policy isolamento_escritorio on app.config_whatsapp
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.config_whatsapp;
create policy so_gestao on app.config_whatsapp as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update, delete on app.config_whatsapp to sciadv_app;
grant select on app.config_whatsapp to sciadv_worker;
alter table app.alertas add column if not exists whatsapp_em timestamptz;
grant update (whatsapp_em) on app.alertas to sciadv_worker;

-- 146: caixa de e-mail de intimações (IMAP) -------------------------------------------------
create table if not exists app.config_caixa_intimacoes (
  escritorio_id  uuid primary key default app.tenant_atual() references app.escritorios(id),
  host           text not null check (host ~ '^[A-Za-z0-9.-]{3,200}$'),
  porta          integer not null default 993 check (porta between 1 and 65535),
  tls            boolean not null default true,
  usuario        text not null check (length(usuario) between 3 and 200),
  senha_cifrada  text not null,
  pasta          text not null default 'INBOX' check (length(pasta) between 1 and 200),
  remetentes     text[] not null default '{}',
  ativo          boolean not null default true,
  ultimo_uid     bigint not null default 0,
  ultima_leitura_em timestamptz,
  ultimo_erro    text,
  importadas     integer not null default 0,
  atualizado_em  timestamptz not null default now()
);
alter table app.config_caixa_intimacoes enable row level security;
alter table app.config_caixa_intimacoes force row level security;
drop policy if exists isolamento_escritorio on app.config_caixa_intimacoes;
create policy isolamento_escritorio on app.config_caixa_intimacoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.config_caixa_intimacoes;
create policy so_gestao on app.config_caixa_intimacoes as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update, delete on app.config_caixa_intimacoes to sciadv_app;
grant select, update on app.config_caixa_intimacoes to sciadv_worker;

-- Feriado municipal vale para todos os tribunais da cidade: comarca sem tribunal passa a valer.
do $$
declare r record;
begin
  for r in select conname from pg_constraint
            where conrelid = 'app.calendario_escritorio'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%tribunal%comarca%tribunal_id IS NOT NULL%' loop
    execute format('alter table app.calendario_escritorio drop constraint %I', r.conname);
  end loop;
end $$;
alter table app.calendario_escritorio drop constraint if exists calendario_escritorio_tribunal_obrigatorio;
alter table app.calendario_escritorio add constraint calendario_escritorio_tribunal_obrigatorio
  check (abrangencia <> 'tribunal' or tribunal_id is not null);

create or replace function app.eventos_calendario(p_tribunal_id smallint, p_comarca_id integer, p_comarca text,
                                                  p_de date, p_ate date, p_escritorio uuid default null)
  returns table (id text, descricao text, efeito ref.efeito_calendario, data_inicio date, data_fim date, origem text)
  language sql stable
as $$
  select e.id::text, e.descricao, e.efeito, e.data_inicio, e.data_fim, 'referencia'
    from ref.eventos_aplicaveis(p_tribunal_id, p_comarca_id, p_de, p_ate) e
  union all
  select 'esc-' || c.id, c.descricao, c.efeito, c.data_inicio, c.data_fim, 'escritorio'
    from app.calendario_escritorio c
   where c.escritorio_id = coalesce(p_escritorio, app.tenant_atual())
     and c.data_inicio <= p_ate and c.data_fim >= p_de
     and (   c.abrangencia = 'todos'
          or (c.abrangencia = 'uf' and c.uf = (select t.uf from ref.tribunais t where t.id = p_tribunal_id))
          or (c.abrangencia = 'tribunal' and c.tribunal_id = p_tribunal_id)
          or (c.abrangencia = 'comarca' and (c.tribunal_id is null or c.tribunal_id = p_tribunal_id)
              and app.normalizar(c.comarca) = app.normalizar(p_comarca) and app.normalizar(p_comarca) <> ''))
   order by 4
$$;

-- 150: histórico do prazo a partir da trilha de auditoria (quem viu o prazo vê o histórico dele;
-- a API confere a visibilidade pela RLS antes de chamar).
create or replace function app.historico_prazo(p_prazo uuid)
  returns table (em timestamptz, quem text, operacao text, mudancas jsonb, justificativa text)
  language sql stable security definer
  set search_path = pg_catalog, app, audit
as $$
  with campos(campo, rotulo) as (values
    ('data_vencimento', 'Data fatal'), ('vencimento_calculado', 'Vencimento calculado'), ('responsavel_id', 'Responsável'),
    ('status', 'Situação'), ('conferido_por', 'Conferência'), ('conferido2_por', 'Segunda conferência'), ('descricao', 'Descrição'),
    ('quantidade', 'Quantidade')),
  nome(id, n) as (select id::text, nome from app.usuarios where escritorio_id = app.tenant_atual())
  select l.criado_em, coalesce(u.nome, 'Sistema'), l.operacao,
         coalesce((select jsonb_agg(jsonb_build_object('campo', c.campo, 'rotulo', c.rotulo,
                     'antes', coalesce((select n from nome where id = l.antes->>c.campo), l.antes->>c.campo),
                     'depois', coalesce((select n from nome where id = l.depois->>c.campo), l.depois->>c.campo)) order by c.campo)
                     from campos c where l.operacao = 'INSERT' and c.campo in ('data_vencimento', 'responsavel_id')
                        or c.campo = any(l.campos_alterados)), '[]'::jsonb),
         coalesce(case when 'justificativa_ajuste' = any(l.campos_alterados) or l.operacao = 'INSERT' then l.depois->>'justificativa_ajuste' end,
                  case when 'justificativa_reabertura' = any(l.campos_alterados) then l.depois->>'justificativa_reabertura' end,
                  case when 'justificativa_baixa' = any(l.campos_alterados) then l.depois->>'justificativa_baixa' end,
                  case when 'recalculado_em' = any(l.campos_alterados) then 'Recalculado com o calendário atualizado' end)
    from audit.logs l left join app.usuarios u on u.id = l.usuario_id
   where l.escritorio_id = app.tenant_atual() and l.tabela = 'app.prazos' and l.registro_id = p_prazo::text
   order by l.criado_em desc, l.id desc
$$;
revoke all on function app.historico_prazo(uuid) from public;
grant execute on function app.historico_prazo(uuid) to sciadv_app;
