-- 0064_ia.sql
-- IA que trabalha (backlog 321 a 340): o copiloto do escritório com os dados reais, o custo de cada
-- chamada à vista, o modelo escolhido por tarefa, as regras "quando acontecer isso, faça aquilo",
-- os resumos que se mantêm sozinhos e a medida de acerto da própria IA.

-- 1. Cada chamada à IA, com o custo (322 e 324) --------------------------------------------------
-- app.ia_uso (0055) soma o mês inteiro num número só. Para saber onde o dinheiro foi, cada chamada
-- passa a ficar registrada: quem pediu, para quê, qual modelo e quanto custou.
create table if not exists app.ia_chamadas (
  id             bigint generated always as identity primary key,
  escritorio_id  uuid not null references app.escritorios(id),
  usuario_id     uuid,                                  -- nulo quando quem chamou foi uma rotina
  recurso        text not null,                         -- copiloto, resumo_processo, triagem, classificacao...
  modelo         text not null,
  local          boolean not null default false,        -- rodou no servidor do escritório (323)
  tokens_entrada integer not null default 0,
  tokens_saida   integer not null default 0,
  custo_centavos numeric(12, 4) not null default 0,     -- estimativa pela tabela de preços do modelo
  ms             integer,
  ok             boolean not null default true,
  erro           text,
  em             timestamptz not null default now()
);
create index if not exists ia_chamadas_escritorio on app.ia_chamadas (escritorio_id, em desc);
create index if not exists ia_chamadas_recurso on app.ia_chamadas (escritorio_id, recurso, em desc);

-- Como o escritório usa a IA: teto de gasto, modelo de fora ou de casa, o que está ligado.
alter table app.config_ia add column if not exists base_url text
  check (base_url is null or base_url ~ '^https?://');                      -- 323: servidor compatível com a API de mensagens
alter table app.config_ia add column if not exists modelo_local text;
alter table app.config_ia add column if not exists teto_mes_centavos integer
  check (teto_mes_centavos is null or teto_mes_centavos >= 0);              -- 322: corta antes de estourar
alter table app.config_ia add column if not exists copiloto boolean not null default false;
alter table app.config_ia add column if not exists resumo_automatico boolean not null default false;

-- 322: o preço de cada modelo, para a conta sair em reais. Nasce vazio de propósito: o SciAdv não
-- inventa preço. Enquanto o escritório não cadastrar, a tela conta os tokens e diz que o custo não
-- está estimado. Os valores saem da página de preços de quem fornece o modelo.
create table if not exists app.ia_precos (
  escritorio_id        uuid not null default app.tenant_atual() references app.escritorios(id),
  modelo               text not null,
  entrada_centavos_mi  numeric(12, 4) not null check (entrada_centavos_mi >= 0),   -- centavos por milhão de tokens
  saida_centavos_mi    numeric(12, 4) not null check (saida_centavos_mi >= 0),
  atualizado_em        timestamptz not null default now(),
  primary key (escritorio_id, modelo)
);

-- 324: o modelo e o esforço de cada tarefa. Sem linha, vale o padrão do código.
create table if not exists app.ia_modelos (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  recurso        text not null,
  modelo         text not null check (length(modelo) between 3 and 100),
  esforco        text not null default 'low' check (esforco in ('low', 'medium', 'high')),
  atualizado_em  timestamptz not null default now(),
  primary key (escritorio_id, recurso)
);

-- 2. Copiloto do escritório (321 e 325) ----------------------------------------------------------
-- Cada pergunta fica registrada com a consulta pronta que o copiloto escolheu, as fontes e se a
-- resposta serviu. Não guarda SQL: o copiloto só escolhe entre consultas que já existem no código.
create table if not exists app.copiloto_perguntas (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id    uuid not null default app.usuario_atual(),
  pergunta      text not null check (length(pergunta) between 3 and 1000),
  consulta      text,                                   -- nome da consulta pronta escolhida
  argumentos    jsonb,
  resposta      text,
  fontes        jsonb not null default '[]'::jsonb,     -- [{tipo, id, rotulo}]
  linhas        integer not null default 0,
  erro          text,
  util          boolean,                                -- polegar da pessoa (339)
  ms            integer,
  em            timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
create index if not exists copiloto_perguntas_recentes on app.copiloto_perguntas (escritorio_id, em desc);

-- 3. Regras do escritório (326 e 327) ------------------------------------------------------------
-- "Quando acontecer isso, faça aquilo", montadas na tela. A regra é testada contra o passado antes
-- de ser ligada, e cada execução fica registrada (uma vez por alvo, nunca repete).
create table if not exists app.regras (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 3 and 120),
  gatilho        text not null check (gatilho in ('intimacao_nova', 'prazo_criado', 'prazo_vencendo', 'fase_mudou',
                                                  'tarefa_concluida', 'processo_encerrado', 'cliente_novo', 'mensagem_recebida')),
  condicoes      jsonb not null default '[]'::jsonb,    -- [{campo, operador, valor}]
  acoes          jsonb not null default '[]'::jsonb,    -- [{tipo, ...}]
  ativa          boolean not null default false,
  testada_em     timestamptz,
  testada_achados integer,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, id),
  check (jsonb_typeof(acoes) = 'array' and jsonb_array_length(acoes) between 1 and 5),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index if not exists regras_ativas on app.regras (escritorio_id, gatilho) where ativa;

create table if not exists app.regras_execucoes (
  id            bigint generated always as identity primary key,
  escritorio_id uuid not null references app.escritorios(id),
  regra_id      uuid not null,
  alvo_tipo     text not null,
  alvo_id       text not null,            -- id do fato (uuid, ou o número da linha da fase)
  feito         jsonb not null default '[]'::jsonb,     -- o que cada ação criou
  erro          text,
  em            timestamptz not null default now(),
  unique (regra_id, alvo_id),
  foreign key (escritorio_id, regra_id) references app.regras(escritorio_id, id) on delete cascade
);
create index if not exists regras_execucoes_recentes on app.regras_execucoes (escritorio_id, em desc);

-- 4. Resumos que se mantêm sozinhos (328 e 329) --------------------------------------------------
-- O resumo do processo já existe (item 42); agora ele sabe até onde leu, para refazer sozinho só
-- quando entra andamento novo.
alter table app.processos add column if not exists resumo_ia_ate timestamptz;
alter table app.processos add column if not exists resumo_ia_fontes jsonb;

create table if not exists app.resumos_semana (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  semana         date not null,                         -- segunda-feira da semana resumida
  texto          text not null,
  numeros        jsonb not null default '{}'::jsonb,
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, usuario_id, semana),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade
);

-- 5. Acerto da própria IA (339 e 340) ------------------------------------------------------------
-- Toda sugestão da IA que uma pessoa confirma ou corrige vira uma amostra. O acerto por recurso sai
-- daqui, e a queda vira aviso.
create table if not exists app.ia_conferencias (
  id            bigint generated always as identity primary key,
  escritorio_id uuid not null references app.escritorios(id),
  recurso       text not null,
  alvo_tipo     text not null,
  alvo_id       uuid,
  resultado     text not null check (resultado in ('seguida', 'corrigida')),
  detalhe       jsonb,
  usuario_id    uuid,
  em            timestamptz not null default now()
);
create index if not exists ia_conferencias_recurso on app.ia_conferencias (escritorio_id, recurso, em desc);
create unique index if not exists ia_conferencias_alvo on app.ia_conferencias (escritorio_id, recurso, alvo_id) where alvo_id is not null;

-- 6. Gatilhos, RLS e permissões ------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['ia_chamadas', 'ia_modelos', 'ia_precos', 'copiloto_perguntas', 'regras', 'regras_execucoes',
                           'resumos_semana', 'ia_conferencias'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
  -- Regra e modelo o escritório apaga; o que é registro (chamada, execução, conferência) não.
  execute 'grant delete on app.regras to sciadv_app';
  execute 'grant delete on app.ia_modelos to sciadv_app';
  execute 'grant delete on app.ia_precos to sciadv_app';
  foreach t in array array['regras'] loop
    execute format('drop trigger if exists %I_atualizado on app.%I', t, t);
    execute format('create trigger %I_atualizado before update on app.%I for each row execute function app.tocar_atualizado_em()', t, t);
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- A pergunta do copiloto é de quem perguntou: os outros não leem (nem a gestão).
drop policy if exists so_dono on app.copiloto_perguntas;
create policy so_dono on app.copiloto_perguntas as restrictive
  using (usuario_id = app.usuario_atual()) with check (usuario_id = app.usuario_atual());

-- Custo é dinheiro: só quem vê o financeiro lê as chamadas e os tetos.
drop policy if exists so_gestao on app.ia_chamadas;
create policy so_gestao on app.ia_chamadas as restrictive
  using (app.pode('financeiro')) with check (true);

-- Modelo por tarefa e regras: a gestão decide; os demais leem (a regra explica o que o sistema faz).
drop policy if exists so_gestao on app.ia_modelos;
create policy so_gestao on app.ia_modelos as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.ia_precos;
create policy so_gestao on app.ia_precos as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.regras;
create policy so_gestao on app.regras as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));

-- 7. Gasto do mês, para o teto e para a tela ------------------------------------------------------
create or replace function app.ia_gasto_mes(p_escritorio uuid) returns numeric
  language sql stable security definer set search_path = pg_catalog, app
as $$
  select coalesce(sum(custo_centavos), 0) from app.ia_chamadas
   where escritorio_id = p_escritorio and em >= date_trunc('month', now())
$$;
revoke all on function app.ia_gasto_mes(uuid) from public;
grant execute on function app.ia_gasto_mes(uuid) to sciadv_app, sciadv_worker;
