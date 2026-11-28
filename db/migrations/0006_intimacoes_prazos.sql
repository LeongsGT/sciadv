-- 0006_intimacoes_prazos.sql
-- Central de Intimações (M4) e Motor de Prazos (M5).
-- O cálculo das datas acontece na aplicação (biblioteca testada com a suíte de casos de Legal Ops);
-- o banco guarda o resultado, a memória de cálculo e garante as travas que não podem falhar.

create type app.status_intimacao as enum ('pendente', 'verificar', 'triada', 'arquivada');
create type app.criterio_match as enum ('oab_uf', 'nome_e_cnj', 'cnj_carteira', 'incerto');
create type app.acao_triagem as enum ('prazo_criado', 'audiencia_agendada', 'ciencia', 'vinculada', 'nao_e_do_escritorio');

-- Uma linha por escritório e publicação. O teor é copiado de ingest.publicacoes
-- para que a API leia tudo sob RLS, sem acesso ao schema ingest.
create table app.intimacoes (
  id                    uuid primary key default gen_random_uuid(),
  escritorio_id         uuid not null default app.tenant_atual() references app.escritorios(id),
  publicacao_id         bigint not null references ingest.publicacoes(id),
  processo_id           uuid,                          -- nulo até vincular (processo fora da carteira)
  oab_id                uuid,
  numero_cnj            app.numero_cnj,
  orgao                 text,
  tipo_comunicacao      text,
  data_disponibilizacao date not null,
  data_publicacao       date,
  teor                  text not null,
  destaques             jsonb not null default '[]',   -- [{inicio, fim, tipo:"prazo"|"data"|"valor"}] para a tela dividida
  criterio_match        app.criterio_match not null,
  status                app.status_intimacao not null,
  atribuida_a           uuid,                          -- RF-M4.7
  acao                  app.acao_triagem,
  triada_por            uuid,
  triada_em             timestamptz,
  aberta_em             timestamptz,                   -- primeira abertura: mede tempo de triagem
  fontes                jsonb not null default '[]',   -- RF-M4.4: fontes que trouxeram a mesma publicação
  criado_em             timestamptz not null default now(),
  unique (escritorio_id, publicacao_id),
  unique (escritorio_id, id),
  check ((status in ('triada', 'arquivada')) = (triada_em is not null)),
  check (status <> 'verificar' or criterio_match = 'incerto'),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, atribuida_a) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, triada_por) references app.usuarios(escritorio_id, id)
);
-- Caixa de entrada: pendentes por data de disponibilização.
create index intimacoes_caixa on app.intimacoes (escritorio_id, data_disponibilizacao desc)
  where status in ('pendente', 'verificar');
create index intimacoes_processo on app.intimacoes (processo_id) where processo_id is not null;

-- ---------------------------------------------------------------------------
-- Tipos de prazo: globais (escritorio_id nulo, mantidos pelo SciAdv) ou do escritório.
-- ---------------------------------------------------------------------------

create type app.unidade_prazo as enum ('dias_uteis', 'dias_corridos', 'horas');

create table app.tipos_prazo (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid references app.escritorios(id),  -- nulo = modelo global
  codigo          text not null,                        -- 'apelacao', 'contestacao'
  nome            text not null,
  quantidade      integer not null check (quantidade > 0),
  unidade         app.unidade_prazo not null,
  area            app.area_direito,
  base_legal      text,
  esteira_modelo_codigo text,                           -- esteira sugerida ao criar o prazo
  ativo           boolean not null default true,
  unique nulls not distinct (escritorio_id, codigo)
);

-- ---------------------------------------------------------------------------
-- Prazos
-- ---------------------------------------------------------------------------

create type app.status_prazo as enum
  ('aberto', 'cumprido', 'cumprido_sem_comprovante', 'cancelado', 'perdido');

create table app.prazos (
  id                    uuid primary key default gen_random_uuid(),
  escritorio_id         uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id           uuid not null,
  intimacao_id          uuid,
  tipo_prazo_id         uuid references app.tipos_prazo(id),
  descricao             text not null,
  quantidade            integer not null check (quantidade > 0),
  unidade               app.unidade_prazo not null,
  em_dobro              boolean not null default false,          -- RF-M5.4
  motivo_dobro          text,
  data_disponibilizacao date,
  data_publicacao       date,
  data_inicio_contagem  date not null,                           -- primeiro dia contado
  vencimento_calculado  date not null,                           -- saída do motor
  data_vencimento       date not null,                           -- prazo fatal em vigor
  hora_vencimento       time,                                    -- prazos em horas (fora do MVP)
  justificativa_ajuste  text,                                    -- obrigatória se data_vencimento ≠ calculado
  -- RF-M5.5: {regra, versao_motor, dias_excluidos:[{data, motivo, evento_id}], ...}
  memoria_calculo       jsonb not null,
  versao_motor          text not null,
  responsavel_id        uuid not null,
  status                app.status_prazo not null default 'aberto',
  comprovante_id        uuid,                                    -- RF-M5.7
  justificativa_baixa   text,
  baixado_por           uuid,
  baixado_em            timestamptz,
  recalculado_em        timestamptz,                             -- RF-M5.8
  criado_por            uuid not null,
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  unique (escritorio_id, id),
  check (data_vencimento >= data_inicio_contagem),
  check (data_vencimento = vencimento_calculado or justificativa_ajuste is not null),
  check (not em_dobro or motivo_dobro is not null),
  check (status <> 'cumprido' or comprovante_id is not null),
  check (status <> 'cumprido_sem_comprovante' or length(trim(justificativa_baixa)) >= 10),
  check ((status in ('cumprido', 'cumprido_sem_comprovante')) = (baixado_em is not null)),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, intimacao_id) references app.intimacoes(escritorio_id, id),
  foreign key (escritorio_id, responsavel_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, comprovante_id) references app.documentos(escritorio_id, id),
  foreign key (escritorio_id, baixado_por) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index prazos_abertos_vencimento on app.prazos (escritorio_id, data_vencimento) where status = 'aberto';
create index prazos_responsavel on app.prazos (responsavel_id, data_vencimento) where status = 'aberto';
create index prazos_processo on app.prazos (processo_id);
create trigger prazos_atualizado before update on app.prazos
  for each row execute function app.tocar_atualizado_em();

-- Trava de evidência (RF-M5.7): valida a baixa e registra quem baixou.
create or replace function app.validar_baixa_prazo() returns trigger
  language plpgsql
as $$
declare
  v_papel app.papel;
  v_doc   app.documentos%rowtype;
begin
  if new.status in ('cumprido', 'cumprido_sem_comprovante')
     and (tg_op = 'INSERT' or old.status is distinct from new.status) then

    if app.usuario_atual() is null then
      raise exception 'Baixa de prazo exige usuário identificado na sessão' using errcode = '42501';
    end if;
    v_papel := app.papel_atual();

    if new.status = 'cumprido' then
      select * into v_doc from app.documentos where id = new.comprovante_id;
      if v_doc.tipo is distinct from 'comprovante_protocolo' or v_doc.processo_id is distinct from new.processo_id then
        raise exception 'O comprovante deve ser um documento do tipo comprovante_protocolo do mesmo processo'
          using errcode = '23514';
      end if;
    else
      if v_papel is null or v_papel not in ('socio_admin', 'coordenador') then
        raise exception 'Somente sócio ou coordenador pode baixar prazo sem comprovante'
          using errcode = '42501';
      end if;
    end if;

    new.baixado_por := app.usuario_atual();
    new.baixado_em  := now();
  end if;

  -- Reabrir um prazo baixado também é restrito a sócio/coordenador.
  if tg_op = 'UPDATE' and old.status in ('cumprido', 'cumprido_sem_comprovante') and new.status = 'aberto' then
    if app.papel_atual() is null or app.papel_atual() not in ('socio_admin', 'coordenador') then
      raise exception 'Somente sócio ou coordenador pode reabrir prazo baixado' using errcode = '42501';
    end if;
    new.baixado_por := null;
    new.baixado_em  := null;
  end if;

  return new;
end $$;

create trigger prazos_trava_evidencia before insert or update on app.prazos
  for each row execute function app.validar_baixa_prazo();

-- Marcos internos (RF-M5.6): D-4 minuta, D-2 revisão, D-1 protocolo, configuráveis por escritório.
create type app.tipo_marco as enum ('minuta', 'revisao', 'protocolo', 'outro');

create table app.prazo_marcos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  prazo_id        uuid not null,
  tipo            app.tipo_marco not null,
  dias_uteis_antes smallint not null check (dias_uteis_antes >= 0),
  limite_em       timestamptz not null,               -- data/hora calculada no fuso do escritório
  concluido_em    timestamptz,
  unique (prazo_id, tipo),
  foreign key (escritorio_id, prazo_id) references app.prazos(escritorio_id, id) on delete cascade
);
create index prazo_marcos_pendentes on app.prazo_marcos (limite_em) where concluido_em is null;
