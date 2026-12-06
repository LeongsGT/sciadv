-- 0063_atendimento.sql
-- Atendimento e captação (backlog 301 a 320): a caixa de atendimento com as conversas de todos os
-- canais, o WhatsApp oficial com os modelos aprovados pela Meta, a triagem do lead, o tempo de
-- primeira resposta, a distribuição entre advogados, a proposta de honorários, a retomada do lead
-- parado, a avaliação do atendimento, os parceiros que indicam e a conferência da publicidade.

-- 0. Chave composta nas tabelas que as novas apontam ------------------------------------------
-- As FKs do SciAdv são compostas (escritorio_id, id), para o banco garantir que o apontado é do
-- mesmo escritório. A oportunidade (0026) nasceu sem essa chave, porque ninguém a apontava ainda.
do $$ begin
  alter table app.oportunidades add constraint oportunidades_escritorio_id unique (escritorio_id, id);
exception when duplicate_table or duplicate_object then null; end $$;

-- 1. Conversa (301): a unidade da caixa de atendimento ------------------------------------------
-- Uma conversa junta as mensagens de uma pessoa num canal. Lead e cliente usam a mesma tabela:
-- o que diferencia é a pessoa ser cliente ou não e ter ou não oportunidade ligada.
create table if not exists app.conversas (
  id                  uuid primary key default gen_random_uuid(),
  escritorio_id       uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id           uuid not null,
  oportunidade_id     uuid,
  processo_id         uuid,
  canal               text not null check (canal in ('whatsapp', 'email', 'portal', 'telefone', 'presencial')),
  estado              text not null default 'aberta' check (estado in ('aberta', 'aguardando', 'resolvida')),
  atendente_id        uuid,                                  -- quem do escritório está atendendo
  assunto             text check (assunto is null or length(assunto) <= 200),
  triagem             jsonb,                                 -- 304: {area, urgencia, comarca, do_escritorio, resumo, por}
  -- 307: tempo de primeira resposta. "primeira_em" é a primeira mensagem de entrada ainda sem resposta.
  primeira_em         timestamptz,
  primeira_resposta_em timestamptz,
  resposta_atrasada   boolean not null default false,        -- já passou da meta e o responsável foi avisado
  ultima_entrada_em   timestamptz,
  ultima_saida_em     timestamptz,
  resolvida_em        timestamptz,
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, oportunidade_id) references app.oportunidades(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, atendente_id) references app.usuarios(escritorio_id, id)
);
create index if not exists conversas_caixa on app.conversas (escritorio_id, estado, coalesce(ultima_entrada_em, criado_em) desc);
create index if not exists conversas_pessoa on app.conversas (escritorio_id, pessoa_id, canal);
-- Uma conversa aberta por pessoa e canal: a mensagem nova entra na que já existe.
create unique index if not exists conversas_abertas on app.conversas (escritorio_id, pessoa_id, canal) where estado <> 'resolvida';
create index if not exists conversas_sem_resposta on app.conversas (escritorio_id, primeira_em)
  where primeira_resposta_em is null and primeira_em is not null;

-- A caixa de atendimento também guarda o que foi dito por telefone e no balcão (301), que antes
-- não tinham onde ficar: o canal da mensagem passa a aceitar os dois.
alter table app.mensagens_cliente drop constraint if exists mensagens_cliente_canal_check;
alter table app.mensagens_cliente add constraint mensagens_cliente_canal_check
  check (canal in ('portal', 'whatsapp', 'email', 'telefone', 'presencial'));

alter table app.mensagens_cliente add column if not exists conversa_id uuid references app.conversas(id) on delete set null;
alter table app.mensagens_cliente add column if not exists anexo jsonb;        -- {tipo, nome, documento_id}
create index if not exists mensagens_cliente_conversa on app.mensagens_cliente (conversa_id, criado_em);

-- A oportunidade não é mais só "origem": guarda de onde o lead veio de verdade (305), o score (312)
-- e a retomada automática (314).
alter table app.oportunidades add column if not exists origem_detalhe jsonb;   -- {campanha, anuncio, utm_source, utm_medium, utm_campaign, termo, pagina}
alter table app.oportunidades add column if not exists score numeric(5, 2) check (score is null or score between 0 and 100);
alter table app.oportunidades add column if not exists score_detalhe jsonb;
alter table app.oportunidades add column if not exists retomadas smallint not null default 0;
alter table app.oportunidades add column if not exists proxima_retomada date;
create index if not exists oportunidades_retomada on app.oportunidades (escritorio_id, proxima_retomada)
  where etapa in ('lead', 'proposta') and proxima_retomada is not null;

-- 2. Como o escritório atende (301, 306, 307, 310, 314, 315) ------------------------------------
create table if not exists app.config_atendimento (
  escritorio_id       uuid primary key default app.tenant_atual() references app.escritorios(id),
  dias_semana         smallint[] not null default '{1,2,3,4,5}',   -- 0 = domingo
  hora_inicio         time not null default '09:00',
  hora_fim            time not null default '18:00',
  fora_horario_texto  text check (fora_horario_texto is null or length(fora_horario_texto) <= 1000),
  fora_horario_ativo  boolean not null default false,
  meta_resposta_min   integer not null default 60 check (meta_resposta_min between 5 and 2880),
  triagem_ia          boolean not null default false,
  distribuicao        text not null default 'manual' check (distribuicao in ('manual', 'rodizio', 'area')),
  retomada_dias       smallint[] not null default '{2,7,30}',
  avaliacao_ativa     boolean not null default false,
  atualizado_em       timestamptz not null default now()
);

-- Quem entra no rodízio de leads (310). Nulo em areas = todas as áreas (igual ao 193).
alter table app.usuarios add column if not exists recebe_leads boolean not null default false;
-- Estado do rodízio: a última pessoa que recebeu lead de cada área.
create table if not exists app.distribuicao_leads (
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  area            text not null default '-',                 -- '-' quando a distribuição não é por área
  ultimo_id       uuid,
  atualizado_em   timestamptz not null default now(),
  primary key (escritorio_id, area),
  foreign key (escritorio_id, ultimo_id) references app.usuarios(escritorio_id, id)
);

-- 3. Modelos aprovados pela Meta (303) ----------------------------------------------------------
-- Fora da janela de 24 horas o WhatsApp só aceita modelo aprovado. O escritório cadastra aqui o
-- nome do modelo como está na Meta, com os campos que ele espera, para o sistema montar o envio.
create table if not exists app.modelos_whatsapp (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  nome            text not null check (nome ~ '^[a-z0-9_]{1,100}$'),
  idioma          text not null default 'pt_BR' check (idioma ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  rotulo          text not null check (length(trim(rotulo)) between 3 and 120),
  corpo           text not null check (length(corpo) between 3 and 1024),   -- o texto como está na Meta, com {{1}}, {{2}}...
  campos          text[] not null default '{}',              -- o que cada {{n}} significa: titulo, texto, cliente, processo, data, livre
  uso             text not null default 'livre' check (uso in ('livre', 'aviso', 'cobranca', 'audiencia', 'retomada', 'proposta')),
  ativo           boolean not null default true,
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, nome, idioma)
);

-- 4. Proposta de honorários (313) ---------------------------------------------------------------
create table if not exists app.propostas (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  oportunidade_id uuid not null,
  opcoes          jsonb not null,                            -- [{nome, descricao, entrada, parcelas, valor_parcela, exito_pct}]
  validade        date not null,
  estado          text not null default 'rascunho' check (estado in ('rascunho', 'enviada', 'aceita', 'recusada', 'vencida')),
  opcao_aceita    smallint,
  token_hash      text,                                      -- link público da proposta (sha256 do token)
  enviada_em      timestamptz,
  respondida_em   timestamptz,
  motivo_recusa   text check (motivo_recusa is null or length(motivo_recusa) <= 500),
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  foreign key (escritorio_id, oportunidade_id) references app.oportunidades(escritorio_id, id) on delete cascade,
  check (jsonb_typeof(opcoes) = 'array' and jsonb_array_length(opcoes) between 1 and 3)
);
create unique index if not exists propostas_token on app.propostas (token_hash) where token_hash is not null;
create index if not exists propostas_vencendo on app.propostas (escritorio_id, validade) where estado = 'enviada';

-- 5. Parceiros e indicações (319) ---------------------------------------------------------------
create table if not exists app.parceiros (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id       uuid not null,
  comissao_pct    numeric(5, 2) not null default 0 check (comissao_pct between 0 and 50),
  observacao      text check (observacao is null or length(observacao) <= 500),
  ativo           boolean not null default true,
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, pessoa_id),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id)
);
create table if not exists app.indicacoes (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  parceiro_id     uuid not null,
  oportunidade_id uuid not null,
  comissao_pct    numeric(5, 2) not null check (comissao_pct between 0 and 50),
  comissao_valor  numeric(14, 2) check (comissao_valor is null or comissao_valor >= 0),
  lancamento_id   uuid,                                      -- a despesa criada quando o caso fecha
  criado_em       timestamptz not null default now(),
  unique (escritorio_id, oportunidade_id),
  foreign key (escritorio_id, parceiro_id) references app.parceiros(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, oportunidade_id) references app.oportunidades(escritorio_id, id) on delete cascade
);
create index if not exists indicacoes_parceiro on app.indicacoes (escritorio_id, parceiro_id, criado_em desc);

-- 6. Avaliação do primeiro atendimento (315) ----------------------------------------------------
-- Separada da pesquisa de satisfação do caso (app.pesquisas_nps, item 185): aqui o que se mede é
-- o atendimento, logo depois do primeiro contato, inclusive de quem não virou cliente.
create table if not exists app.avaliacoes_atendimento (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  conversa_id     uuid not null,
  pessoa_id       uuid not null,
  atendente_id    uuid,
  token_hash      text not null,
  nota            smallint check (nota between 1 and 5),
  comentario      text check (comentario is null or length(comentario) <= 1000),
  enviada_em      timestamptz not null default now(),
  respondida_em   timestamptz,
  unique (escritorio_id, conversa_id),
  foreign key (escritorio_id, conversa_id) references app.conversas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);
create unique index if not exists avaliacoes_atendimento_token on app.avaliacoes_atendimento (token_hash);

-- 7. Publicidade conferida antes de publicar (320) ----------------------------------------------
-- Provimento 205/2021 da OAB. A conferência é do sistema e não substitui a análise de ninguém:
-- guarda o texto, os pontos levantados e quem decidiu publicar assim mesmo.
create table if not exists app.textos_publicidade (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  titulo          text not null check (length(trim(titulo)) between 3 and 200),
  onde            text not null check (onde in ('site', 'instagram', 'facebook', 'linkedin', 'google', 'whatsapp', 'impresso', 'outro')),
  texto           text not null check (length(texto) between 3 and 20000),
  pontos          jsonb not null default '[]'::jsonb,        -- [{regra, trecho, gravidade, explicacao}]
  decisao         text not null default 'rascunho' check (decisao in ('rascunho', 'ajustar', 'aprovado')),
  decidido_por    uuid,
  decidido_em     timestamptz,
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  foreign key (escritorio_id, decidido_por) references app.usuarios(escritorio_id, id)
);
create index if not exists textos_publicidade_recentes on app.textos_publicidade (escritorio_id, criado_em desc);

-- 8. Auditoria de tabela com uma linha por escritório -------------------------------------------
-- `audit.registrar()` tirava o número do registro de id, usuario_id ou prazo_id. Numa tabela em
-- que a chave é o próprio escritório (como a configuração do atendimento), os três são nulos e a
-- gravação falhava. Nesse caso o registro é o escritório.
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
          coalesce(v_linha ->> 'id', v_linha ->> 'usuario_id', v_linha ->> 'prazo_id', v_linha ->> 'escritorio_id'),
          tg_op, v_antes, v_depois, v_campos);
  return null;
end $$;

-- 9. Gatilhos, RLS e permissões ------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['conversas', 'config_atendimento', 'distribuicao_leads', 'modelos_whatsapp',
                           'propostas', 'parceiros', 'indicacoes', 'avaliacoes_atendimento', 'textos_publicidade'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update on app.%I to sciadv_worker', t);
  end loop;
  -- Conversa e proposta não se apagam: são histórico de atendimento.
  foreach t in array array['conversas', 'propostas', 'indicacoes'] loop
    execute format('revoke delete on app.%I from sciadv_app', t);
  end loop;
  foreach t in array array['conversas', 'propostas', 'textos_publicidade', 'config_atendimento'] loop
    execute format('drop trigger if exists %I_atualizado on app.%I', t, t);
    execute format('create trigger %I_atualizado before update on app.%I for each row execute function app.tocar_atualizado_em()', t, t);
  end loop;
  foreach t in array array['conversas', 'propostas', 'parceiros', 'indicacoes', 'textos_publicidade', 'config_atendimento'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- A comissão do parceiro e a proposta são dinheiro: só quem vê o financeiro.
drop policy if exists so_gestao on app.indicacoes;
create policy so_gestao on app.indicacoes as restrictive
  using (app.pode('financeiro')) with check (app.pode('financeiro'));

-- O modelo do WhatsApp e o horário de atendimento são configuração do escritório.
drop policy if exists so_gestao on app.config_atendimento;
create policy so_gestao on app.config_atendimento as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
drop policy if exists so_gestao on app.modelos_whatsapp;
create policy so_gestao on app.modelos_whatsapp as restrictive
  using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'));

-- 10. Conversa das mensagens que já existem -----------------------------------------------------
-- Quem já usava o SciAdv tem histórico em app.mensagens_cliente sem conversa. Cada pessoa e canal
-- ganha uma conversa resolvida com o histórico dentro, para a caixa nova não nascer vazia.
do $$
declare r record; v_id uuid;
begin
  for r in select distinct escritorio_id, pessoa_id, canal from app.mensagens_cliente where conversa_id is null loop
    insert into app.conversas (escritorio_id, pessoa_id, canal, estado, resolvida_em, assunto,
                               primeira_em, ultima_entrada_em, ultima_saida_em, criado_em)
    select r.escritorio_id, r.pessoa_id, r.canal, 'resolvida', now(), 'Histórico anterior',
           min(m.criado_em) filter (where m.direcao = 'entrada'), max(m.criado_em) filter (where m.direcao = 'entrada'),
           max(m.criado_em) filter (where m.direcao = 'saida'), min(m.criado_em)
      from app.mensagens_cliente m
     where m.escritorio_id = r.escritorio_id and m.pessoa_id = r.pessoa_id and m.canal = r.canal
    returning id into v_id;
    update app.mensagens_cliente set conversa_id = v_id
     where escritorio_id = r.escritorio_id and pessoa_id = r.pessoa_id and canal = r.canal and conversa_id is null;
  end loop;
end $$;
