-- Indicadores e relatórios (backlog 261 a 270).

-- 262: histórico das fases do processo (a fase é texto livre): de quando a quando o processo ficou em cada uma.
create table if not exists app.processo_fases (
  id            bigint generated always as identity primary key,
  escritorio_id uuid not null references app.escritorios(id),
  processo_id   uuid not null,
  fase          text not null,
  inicio        timestamptz not null default now(),
  fim           timestamptz,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
create index if not exists processo_fases_processo on app.processo_fases (processo_id, inicio desc);
create unique index if not exists processo_fases_aberta on app.processo_fases (processo_id) where fim is null;
alter table app.processo_fases enable row level security;
alter table app.processo_fases force row level security;
drop policy if exists isolamento_escritorio on app.processo_fases;
create policy isolamento_escritorio on app.processo_fases using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists sigilo_interno on app.processo_fases;
create policy sigilo_interno on app.processo_fases as restrictive using (exists (select 1 from app.processos p where p.id = processo_id));
grant select on app.processo_fases to sciadv_app, sciadv_worker;

-- O registro é feito pelo gatilho (security definer), não por quem edita o processo.
create or replace function app.registrar_fase() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
begin
  if tg_op = 'UPDATE' and new.fase is not distinct from old.fase then return new; end if;
  update app.processo_fases set fim = now() where processo_id = new.id and fim is null;
  if new.fase is not null and btrim(new.fase) <> '' then
    insert into app.processo_fases (escritorio_id, processo_id, fase) values (new.escritorio_id, new.id, btrim(new.fase));
  end if;
  return new;
end $$;
drop trigger if exists fases on app.processos;
create trigger fases after insert or update of fase on app.processos for each row execute function app.registrar_fase();

-- Os processos que já têm fase começam o histórico pela data do último cadastro ou mudança.
insert into app.processo_fases (escritorio_id, processo_id, fase, inicio)
select p.escritorio_id, p.id, btrim(p.fase), p.atualizado_em from app.processos p
 where p.fase is not null and btrim(p.fase) <> ''
   and not exists (select 1 from app.processo_fases f where f.processo_id = p.id);

-- 266: relatório periódico para o cliente empresa (carteira, valores e riscos).
create table if not exists app.relatorios_cliente (
  pessoa_id     uuid primary key,
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  frequencia    text not null check (frequencia in ('mensal', 'trimestral')),
  email         text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  com_riscos    boolean not null default true,
  ativo         boolean not null default true,
  ultimo_envio  date,
  criado_por    uuid not null default app.usuario_atual(),
  atualizado_em timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);

-- 267: resumo semanal de cada advogado (ligado por padrão; desliga nas notificações).
alter table app.preferencias_usuario add column if not exists email_semanal boolean not null default true;
create table if not exists app.resumos_semanais (
  usuario_id    uuid not null,
  escritorio_id uuid not null references app.escritorios(id),
  semana        date not null,
  enviado       boolean not null,
  em            timestamptz not null default now(),
  primary key (usuario_id, semana)
);
grant select, insert on app.resumos_semanais to sciadv_worker;

-- 269: relatórios salvos com filtros e envio agendado para pessoas da equipe.
create table if not exists app.relatorios_salvos (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  nome          text not null check (length(nome) between 3 and 100),
  tipo          text not null check (tipo in ('processos', 'contingencias')),
  filtros       jsonb not null default '{}',
  frequencia    text not null default 'nenhuma' check (frequencia in ('nenhuma', 'semanal', 'mensal')),
  destinatarios uuid[] not null default '{}',
  ultimo_envio  date,
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);

-- 270: próximo passo explicado ao cliente, mostrado no portal.
alter table app.processos add column if not exists proximo_passo_cliente text check (proximo_passo_cliente is null or length(proximo_passo_cliente) <= 500);

do $$
declare t text;
begin
  foreach t in array array['relatorios_cliente', 'relatorios_salvos', 'resumos_semanais'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
  end loop;
end $$;
grant select, update on app.relatorios_cliente, app.relatorios_salvos to sciadv_worker;
-- Relatório ao cliente leva risco e provisão: só quem vê os relatórios da gestão configura.
drop policy if exists so_gestao on app.relatorios_cliente;
create policy so_gestao on app.relatorios_cliente as restrictive using (app.pode('relatorios')) with check (app.pode('relatorios'));
-- Relatório salvo: cada um vê os seus e os que recebe.
drop policy if exists dono_ou_destinatario on app.relatorios_salvos;
create policy dono_ou_destinatario on app.relatorios_salvos as restrictive
  using (criado_por = app.usuario_atual() or app.usuario_atual() = any (destinatarios)) with check (criado_por = app.usuario_atual());
drop trigger if exists auditoria on app.relatorios_cliente;
drop trigger if exists auditoria on app.relatorios_salvos;
create trigger auditoria after insert or update or delete on app.relatorios_salvos for each row execute function audit.registrar();

-- 270: o portal mostra a fase, o próximo passo e um resumo da carteira do cliente.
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
    'escritorio', (select jsonb_build_object('nome', e.nome, 'cidade', e.cidade, 'uf', e.uf) from app.escritorios e where e.id = l.escritorio_id),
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
