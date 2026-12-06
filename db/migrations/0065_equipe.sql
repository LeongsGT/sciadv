-- 0065_equipe.sql
-- Produtividade e gestão da equipe (backlog 341 a 360): o peso de cada tarefa em pontos, a meta e o
-- custo por ponto, a carga que cabe no dia, o aceite da delegação, o foco, a base de conhecimento
-- do escritório, a avaliação de desempenho, o retrabalho e a saída de quem vai embora.

-- 1. Peso das tarefas em pontos (341) ------------------------------------------------------------
-- O escritório define quanto vale cada tipo de trabalho. O peso é sugerido pelo SciAdv a partir do
-- que a etapa costuma levar, mas quem decide é a equipe com a gestão.
create table if not exists app.tipos_tarefa (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 2 and 80),
  pontos         integer not null check (pontos between 1 and 1000),
  minutos_tipicos integer check (minutos_tipicos is null or minutos_tipicos between 1 and 2400),
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, nome),
  unique (escritorio_id, id)
);

-- A tarefa guarda o tipo e os pontos do momento: mudar o peso depois não reescreve o passado.
alter table app.tarefas add column if not exists tipo_tarefa_id uuid;
alter table app.tarefas add column if not exists pontos integer check (pontos is null or pontos between 0 and 1000);
do $$ begin
  alter table app.tarefas add constraint tarefas_tipo_fk
    foreign key (escritorio_id, tipo_tarefa_id) references app.tipos_tarefa(escritorio_id, id);
exception when duplicate_object then null; end $$;
create index if not exists tarefas_pontos on app.tarefas (escritorio_id, responsavel_id, concluida_em) where pontos is not null;

-- 358: delegação com aceite. A tarefa delegada espera o "recebi"; sem aceite, volta para quem delegou.
alter table app.tarefas add column if not exists delegada_em timestamptz;
alter table app.tarefas add column if not exists delegada_por uuid;
alter table app.tarefas add column if not exists aceita_em timestamptz;
alter table app.tarefas add column if not exists devolvida_em timestamptz;

-- 2. Meta de pontos e o que cabe no dia (342, 344, 347) ------------------------------------------
create table if not exists app.metas_pontos (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid,                                   -- nulo = meta do escritório inteiro
  mes            date not null,                          -- primeiro dia do mês
  pontos         integer not null check (pontos between 0 and 1000000),
  atualizado_em  timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);
-- Uma meta por pessoa e mês, e uma do escritório inteiro por mês (usuario_id nulo).
create unique index if not exists metas_pontos_pessoa on app.metas_pontos (escritorio_id, usuario_id, mes) where usuario_id is not null;
create unique index if not exists metas_pontos_equipe on app.metas_pontos (escritorio_id, mes) where usuario_id is null;

-- Quanto cabe no dia de cada pessoa, o teto da carteira e a jornada (347, 352, 357).
alter table app.usuarios add column if not exists pontos_por_dia integer check (pontos_por_dia is null or pontos_por_dia between 1 and 1000);
alter table app.usuarios add column if not exists max_processos integer check (max_processos is null or max_processos between 1 and 10000);
alter table app.usuarios add column if not exists horas_semana numeric(4, 1) check (horas_semana is null or horas_semana between 1 and 60);
alter table app.usuarios add column if not exists saida_em date;              -- 359: último dia de quem vai embora

create table if not exists app.config_equipe (
  escritorio_id        uuid primary key default app.tenant_atual() references app.escritorios(id),
  pontos_por_dia       integer not null default 40 check (pontos_por_dia between 1 and 1000),
  max_processos        integer check (max_processos is null or max_processos between 1 and 10000),
  horas_semana         numeric(4, 1) not null default 44 check (horas_semana between 1 and 60),
  exigir_aceite        boolean not null default false,    -- 358
  aceite_horas         integer not null default 24 check (aceite_horas between 1 and 168),
  atualizado_em        timestamptz not null default now()
);

-- 3. Bônus por pontos e por resultado (345) ------------------------------------------------------
create table if not exists app.bonus_periodos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  inicio         date not null,
  fim            date not null,
  total_centavos bigint not null check (total_centavos >= 0),
  regra          jsonb not null default '{}'::jsonb,      -- {peso_pontos, peso_prazos, observacao}
  fechado_em     timestamptz,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  check (fim >= inicio),
  unique (escritorio_id, id)
);
create table if not exists app.bonus_itens (
  id             bigint generated always as identity primary key,
  escritorio_id  uuid not null references app.escritorios(id),
  periodo_id     uuid not null,
  usuario_id     uuid not null,
  pontos         integer not null default 0,
  prazos_no_prazo integer not null default 0,
  parte          numeric(7, 4) not null default 0,        -- fração do total
  valor_centavos bigint not null default 0,
  unique (periodo_id, usuario_id),
  foreign key (escritorio_id, periodo_id) references app.bonus_periodos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- 4. Foco: um tempo sem notificação (348) --------------------------------------------------------
-- O crítico passa sempre: prazo que vence hoje e alerta de plantão não são interrompíveis.
create table if not exists app.foco (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null default app.usuario_atual(),
  ate            timestamptz not null,
  motivo         text check (motivo is null or length(motivo) <= 200),
  criado_em      timestamptz not null default now(),
  primary key (escritorio_id, usuario_id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- 5. Base de conhecimento do escritório (350) ----------------------------------------------------
create table if not exists app.artigos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  titulo         text not null check (length(trim(titulo)) between 3 and 200),
  texto          text not null check (length(texto) between 10 and 50000),
  etiquetas      text[] not null default '{}',
  tela           text check (tela is null or tela ~ '^/[a-z0-9/_-]{0,80}$'),   -- onde ele aparece
  atualizado_por uuid,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, titulo)
);
create index if not exists artigos_tela on app.artigos (escritorio_id, tela) where tela is not null;
create index if not exists artigos_busca on app.artigos using gin (to_tsvector('portuguese', titulo || ' ' || texto));

-- 6. Avaliação de desempenho (351) ---------------------------------------------------------------
create table if not exists app.avaliacoes_desempenho (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  inicio         date not null,
  fim            date not null,
  numeros        jsonb not null default '{}'::jsonb,      -- o que o sistema mediu no período
  nota           smallint check (nota is null or nota between 1 and 5),
  pontos_fortes  text check (pontos_fortes is null or length(pontos_fortes) <= 2000),
  a_melhorar     text check (a_melhorar is null or length(a_melhorar) <= 2000),
  combinado      text check (combinado is null or length(combinado) <= 2000),
  vista_em       timestamptz,                             -- quando a pessoa leu
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (fim >= inicio),
  unique (escritorio_id, usuario_id, inicio, fim),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- 7. Conversa interna com menção (349) -----------------------------------------------------------
-- app.comentarios (item 35 e 64) já é o fio do processo e da tarefa. Falta responder a um
-- comentário e saber o que ainda não foi lido.
alter table app.comentarios add column if not exists respondendo_a uuid references app.comentarios(id) on delete set null;
alter table app.comentarios add column if not exists lido_por uuid[] not null default '{}';
create index if not exists comentarios_mencoes on app.comentarios using gin (mencoes);

-- 8. Gatilhos, RLS e permissões ------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['tipos_tarefa', 'metas_pontos', 'config_equipe', 'bonus_periodos', 'bonus_itens',
                           'foco', 'artigos', 'avaliacoes_desempenho'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
  foreach t in array array['tipos_tarefa', 'config_equipe', 'artigos', 'avaliacoes_desempenho'] loop
    execute format('drop trigger if exists %I_atualizado on app.%I', t, t);
    execute format('create trigger %I_atualizado before update on app.%I for each row execute function app.tocar_atualizado_em()', t, t);
  end loop;
  foreach t in array array['tipos_tarefa', 'metas_pontos', 'bonus_periodos', 'avaliacoes_desempenho'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- Peso, meta, bônus e tipo de tarefa são decisão da gestão; todo mundo lê (a regra do jogo é pública).
drop policy if exists so_gestao on app.tipos_tarefa;
create policy so_gestao on app.tipos_tarefa as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.metas_pontos;
create policy so_gestao on app.metas_pontos as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.config_equipe;
create policy so_gestao on app.config_equipe as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));

-- Bônus é dinheiro: só quem vê o financeiro, e só o sócio fecha.
drop policy if exists so_gestao on app.bonus_periodos;
create policy so_gestao on app.bonus_periodos as restrictive
  using (app.pode('financeiro')) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_gestao on app.bonus_itens;
create policy so_gestao on app.bonus_itens as restrictive
  using (app.pode('financeiro')) with check (app.pode('financeiro'));

-- O foco é de cada um.
drop policy if exists so_dono on app.foco;
create policy so_dono on app.foco as restrictive
  using (usuario_id = app.usuario_atual()) with check (usuario_id = app.usuario_atual());

-- A avaliação de desempenho: a pessoa lê a dela; a gestão lê e escreve as da equipe.
drop policy if exists so_dono_ou_gestao on app.avaliacoes_desempenho;
create policy so_dono_ou_gestao on app.avaliacoes_desempenho as restrictive
  using (usuario_id = app.usuario_atual() or app.papel_atual() in ('socio_admin', 'coordenador'))
  with check (app.papel_atual() in ('socio_admin', 'coordenador') or usuario_id = app.usuario_atual());

-- Artigos: todo mundo lê; a gestão escreve.
drop policy if exists so_gestao on app.artigos;
create policy so_gestao on app.artigos as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));

-- 9. Pontos sugeridos para começar (341) ---------------------------------------------------------
-- Uma lista pequena, com o que a maioria dos escritórios faz. O peso é um ponto de partida: a
-- equipe ajusta na tela, e o SciAdv compara depois com o tempo apontado de verdade (346).
create or replace function app.tipos_tarefa_padrao(p_escritorio uuid) returns integer
  language sql security definer set search_path = pg_catalog, app
as $$
  insert into app.tipos_tarefa (escritorio_id, nome, pontos, minutos_tipicos)
  select p_escritorio, t.nome, t.pontos, t.minutos
    from (values
      ('Analisar intimação e definir prazo', 8, 15),
      ('Elaborar petição simples', 40, 60),
      ('Elaborar petição complexa ou recurso', 150, 240),
      ('Revisar peça de outra pessoa', 25, 40),
      ('Preparar e protocolar', 15, 25),
      ('Preparar audiência', 60, 90),
      ('Participar de audiência', 80, 120),
      ('Atender cliente', 20, 30),
      ('Diligência externa', 50, 120),
      ('Cálculo ou planilha', 45, 75),
      ('Tarefa administrativa', 10, 20)
    ) as t(nome, pontos, minutos)
   where not exists (select 1 from app.tipos_tarefa x where x.escritorio_id = p_escritorio)
  on conflict do nothing
  returning 1;
$$;
revoke all on function app.tipos_tarefa_padrao(uuid) from public;
grant execute on function app.tipos_tarefa_padrao(uuid) to sciadv_app, sciadv_worker;

-- Escritório novo já nasce com a lista; os que já existem recebem agora.
create or replace function app.criar_tipos_tarefa() returns trigger
  language plpgsql security definer set search_path = pg_catalog, app
as $$
begin
  perform app.tipos_tarefa_padrao(new.id);
  return null;
end $$;
drop trigger if exists tipos_tarefa_padrao on app.escritorios;
create trigger tipos_tarefa_padrao after insert on app.escritorios for each row execute function app.criar_tipos_tarefa();

do $$
declare e record;
begin
  for e in select id from app.escritorios loop
    perform app.tipos_tarefa_padrao(e.id);
  end loop;
end $$;
