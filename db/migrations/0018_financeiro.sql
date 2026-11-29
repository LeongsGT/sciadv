-- 0018_financeiro.sql
-- Financeiro do escritório (backlog 81–84, 86, 97): contratos de honorários e lançamentos
-- (contas a receber e a pagar, com parcelas), despesas do processo cobradas do cliente.
-- Situação do lançamento é calculada: pago (pago_em), vencido (vencimento < hoje) ou aberto.
-- Acesso: só sócio e coordenação (política restritiva abaixo); tudo auditado.

do $$ begin
  create type app.tipo_honorario as enum ('fixo', 'mensal', 'exito', 'por_ato', 'misto');
exception when duplicate_object then null; end $$;
do $$ begin
  create type app.natureza_lancamento as enum ('receita', 'despesa');
exception when duplicate_object then null; end $$;

create table if not exists app.contratos_honorarios (
  id                uuid primary key default gen_random_uuid(),
  escritorio_id     uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id         uuid not null,
  processo_id       uuid,
  tipo              app.tipo_honorario not null,
  descricao         text not null check (length(descricao) between 3 and 300),
  valor             numeric(14, 2) check (valor is null or valor > 0),           -- fixo, mensal ou por ato
  percentual_exito  numeric(5, 2) check (percentual_exito is null or percentual_exito between 0.01 and 100),
  assinado_em       date,
  status            text not null default 'ativo' check (status in ('ativo', 'encerrado', 'cancelado')),
  observacoes       text,
  criado_por        uuid not null,
  criado_em         timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index if not exists contratos_pessoa on app.contratos_honorarios (pessoa_id);

create table if not exists app.lancamentos (
  id                uuid primary key default gen_random_uuid(),
  escritorio_id     uuid not null default app.tenant_atual() references app.escritorios(id),
  natureza          app.natureza_lancamento not null,
  categoria         text not null check (categoria in ('honorarios', 'exito', 'reembolso', 'custas', 'pericia', 'deslocamento',
                                                       'copias', 'aluguel', 'salarios', 'impostos', 'sistemas', 'outros')),
  descricao         text not null check (length(descricao) between 2 and 300),
  valor             numeric(14, 2) not null check (valor > 0),
  vencimento        date not null,
  pago_em           date,
  valor_pago        numeric(14, 2) check (valor_pago is null or valor_pago > 0),
  forma_pagamento   text check (forma_pagamento is null or forma_pagamento in ('pix', 'boleto', 'transferencia', 'dinheiro', 'cartao', 'cheque', 'outro')),
  pessoa_id         uuid,                                 -- cliente (receita) ou cliente a quem a despesa é cobrada
  processo_id       uuid,
  contrato_id       uuid,
  parcela           smallint check (parcela is null or parcela >= 1),
  parcelas          smallint check (parcelas is null or parcelas >= 1),
  -- Despesa do processo cobrada do cliente: gera a receita de reembolso ligada a ela.
  reembolsavel      boolean not null default false,
  reembolso_de_id   uuid,
  cancelado_em      timestamptz,
  observacoes       text,
  criado_por        uuid not null,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  unique (escritorio_id, id),
  check ((pago_em is null) = (valor_pago is null)),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, contrato_id) references app.contratos_honorarios(escritorio_id, id),
  foreign key (escritorio_id, reembolso_de_id) references app.lancamentos(escritorio_id, id),
  foreign key (escritorio_id, criado_por) references app.usuarios(escritorio_id, id)
);
create index if not exists lancamentos_vencimento on app.lancamentos (escritorio_id, vencimento) where cancelado_em is null;
create index if not exists lancamentos_pessoa on app.lancamentos (pessoa_id) where cancelado_em is null;
create index if not exists lancamentos_processo on app.lancamentos (processo_id) where cancelado_em is null;
drop trigger if exists lancamentos_atualizado on app.lancamentos;
create trigger lancamentos_atualizado before update on app.lancamentos
  for each row execute function app.tocar_atualizado_em();

-- Auditoria: todo dinheiro deixa rastro (quem lançou, baixou, estornou, cancelou).
drop trigger if exists auditoria on app.lancamentos;
create trigger auditoria after insert or update or delete on app.lancamentos
  for each row execute function audit.registrar();
drop trigger if exists auditoria on app.contratos_honorarios;
create trigger auditoria after insert or update or delete on app.contratos_honorarios
  for each row execute function audit.registrar();

-- RLS: isolamento por escritório, sigilo do processo e acesso só da gestão.
do $$
declare t text;
begin
  foreach t in array array['contratos_honorarios', 'lancamentos'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('drop policy if exists sigilo_interno on app.%I', t);
    execute format('create policy sigilo_interno on app.%I as restrictive using (processo_id is null or exists (select 1 from app.processos p where p.id = %I.processo_id))', t, t);
    execute format('drop policy if exists so_gestao on app.%I', t);
    execute format($p$create policy so_gestao on app.%I as restrictive using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'))$p$, t);
    execute format('grant select, insert, update on app.%I to sciadv_app', t);
    execute format('revoke delete on app.%I from sciadv_app', t);
    execute format('grant select, insert, update on app.%I to sciadv_worker', t);
  end loop;
end $$;
