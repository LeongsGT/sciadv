-- Financeiro, segunda rodada (backlog 171 a 180). Tudo só da gestão (como os lançamentos).

-- Novas categorias e formas de pagamento.
alter table app.lancamentos drop constraint if exists lancamentos_categoria_check;
alter table app.lancamentos add constraint lancamentos_categoria_check
  check (categoria in ('honorarios', 'exito', 'sucumbencia', 'reembolso', 'custas', 'pericia', 'deslocamento',
                       'copias', 'aluguel', 'salarios', 'impostos', 'sistemas', 'repasse', 'tarifas', 'outros'));
alter table app.lancamentos drop constraint if exists lancamentos_forma_pagamento_check;
alter table app.lancamentos add constraint lancamentos_forma_pagamento_check
  check (forma_pagamento is null or forma_pagamento in ('pix', 'boleto', 'transferencia', 'dinheiro', 'cartao', 'cheque', 'adiantamento', 'outro'));

-- 171: itens do extrato bancário (OFX) e a conciliação com os lançamentos -------------------
create table if not exists app.extrato_itens (
  id               uuid primary key default gen_random_uuid(),
  escritorio_id    uuid not null default app.tenant_atual() references app.escritorios(id),
  conta            text not null check (length(conta) between 1 and 80),     -- banco/agência/conta do OFX
  fitid            text not null check (length(fitid) between 1 and 255),    -- identificador da transação no banco
  data             date not null,
  valor            numeric(14, 2) not null check (valor <> 0),               -- positivo = entrada
  descricao        text not null default '',
  lancamento_id    uuid,
  situacao         text not null default 'pendente' check (situacao in ('pendente', 'conciliado', 'ignorado')),
  conciliado_por   uuid,
  conciliado_em    timestamptz,
  importado_em     timestamptz not null default now(),
  importado_por    uuid default app.usuario_atual(),
  unique (escritorio_id, conta, fitid),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);
create index if not exists extrato_pendentes on app.extrato_itens (escritorio_id, data) where situacao = 'pendente';

-- 173: honorários de êxito e de sucumbência previstos no processo -------------------------
create table if not exists app.honorarios_previstos (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid not null,
  contrato_id     uuid,
  pessoa_id       uuid,                                  -- quem paga: o cliente (êxito) ou a parte contrária (sucumbência)
  tipo            text not null check (tipo in ('exito', 'sucumbencia')),
  base            numeric(14, 2) check (base is null or base > 0),          -- proveito econômico ou condenação
  percentual      numeric(5, 2) check (percentual is null or percentual between 0.01 and 100),
  valor           numeric(14, 2) not null check (valor > 0),
  previsto_para   date,
  status          text not null default 'previsto' check (status in ('previsto', 'lancado', 'perdido')),
  lancamento_id   uuid,
  observacoes     text check (observacoes is null or length(observacoes) <= 1000),
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, contrato_id) references app.contratos_honorarios(escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);

-- 174: régua de cobrança (dias em relação ao vencimento; negativo = antes) ------------------
alter table app.escritorios add column if not exists regua_cobranca jsonb not null
  default '{"ativa": false, "dias": [-3, 0, 3, 10], "email": true, "whatsapp": false}';
create table if not exists app.lembretes_cobranca (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null references app.escritorios(id),
  lancamento_id  uuid not null,
  dia            smallint not null,
  canal          text not null check (canal in ('email', 'whatsapp')),
  enviado_em     timestamptz,
  erro           text,
  criado_em      timestamptz not null default now(),
  unique (lancamento_id, dia, canal),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);

-- 175: valor da hora por pessoa (e por contrato) e o que já foi faturado ------------------
create table if not exists app.valores_hora (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  valor          numeric(10, 2) not null check (valor > 0),
  primary key (escritorio_id, usuario_id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
alter table app.contratos_honorarios add column if not exists valor_hora numeric(10, 2) check (valor_hora is null or valor_hora > 0);
create table if not exists app.fatura_horas (
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  lancamento_id   uuid not null,
  apontamento_id  uuid not null references app.apontamentos(id),
  minutos         integer not null,
  valor_hora      numeric(10, 2) not null,
  primary key (lancamento_id, apontamento_id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);

-- 176: centros de custo e rateio ------------------------------------------------------
create table if not exists app.centros_custo (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(nome) between 2 and 60),
  usuario_id     uuid,                                    -- centro de um sócio
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, nome),
  unique (escritorio_id, id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
create table if not exists app.lancamento_centros (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  lancamento_id  uuid not null,
  centro_id      uuid not null,
  percentual     numeric(5, 2) not null check (percentual > 0 and percentual <= 100),
  primary key (lancamento_id, centro_id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id),
  foreign key (escritorio_id, centro_id) references app.centros_custo(escritorio_id, id)
);

-- 177: metas de recebimento por ano (do escritório, de um sócio ou de uma área) -----------
create table if not exists app.metas_financeiras (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  ano            smallint not null check (ano between 2000 and 2100),
  alvo           text not null check (alvo in ('escritorio', 'socio', 'area')),
  usuario_id     uuid,
  area           app.area_direito,
  valor          numeric(14, 2) not null check (valor > 0),
  criado_em      timestamptz not null default now(),
  check ((alvo = 'socio') = (usuario_id is not null) and (alvo = 'area') = (area is not null)),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
create unique index if not exists metas_unicas on app.metas_financeiras (escritorio_id, ano, alvo, usuario_id, area) nulls not distinct;

-- 178: plano de contas para a exportação ao contador ----------------------------------
alter table app.escritorios add column if not exists plano_contas jsonb;

-- 179: mensalidade recorrente por PIX no Asaas ----------------------------------------
alter table app.contratos_honorarios add column if not exists asaas_assinatura_id text;
alter table app.contratos_honorarios add column if not exists assinatura_forma text check (assinatura_forma is null or assinatura_forma in ('PIX', 'BOLETO', 'UNDEFINED'));

-- 180: adiantamento do cliente (saldo para custas e despesas) ----------------------------
create table if not exists app.adiantamentos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  processo_id    uuid,
  tipo           text not null check (tipo in ('deposito', 'uso', 'devolucao')),
  valor          numeric(14, 2) not null check (valor > 0),
  data           date not null,
  descricao      text not null check (length(descricao) between 2 and 300),
  forma          text check (forma is null or forma in ('pix', 'boleto', 'transferencia', 'dinheiro', 'cartao', 'cheque', 'outro')),
  lancamento_id  uuid,                                     -- reembolso quitado com o saldo
  cancelado_em   timestamptz,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);
create index if not exists adiantamentos_pessoa on app.adiantamentos (pessoa_id) where cancelado_em is null;

-- RLS e auditoria em todas: isolamento, sigilo (quando há processo) e só a gestão.
do $$
declare t text;
begin
  foreach t in array array['extrato_itens', 'honorarios_previstos', 'lembretes_cobranca', 'valores_hora', 'fatura_horas',
                           'centros_custo', 'lancamento_centros', 'metas_financeiras', 'adiantamentos'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('drop policy if exists so_gestao on app.%I', t);
    execute format($p$create policy so_gestao on app.%I as restrictive using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'))$p$, t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update on app.%I to sciadv_worker', t);
  end loop;
  -- Ligações sem id próprio (fatura_horas, lancamento_centros) ficam no registro do lançamento.
  foreach t in array array['extrato_itens', 'honorarios_previstos', 'lembretes_cobranca', 'valores_hora', 'centros_custo',
                           'metas_financeiras', 'adiantamentos'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
  foreach t in array array['honorarios_previstos', 'adiantamentos'] loop
    execute format('drop policy if exists sigilo_interno on app.%I', t);
    execute format('create policy sigilo_interno on app.%I as restrictive using (processo_id is null or exists (select 1 from app.processos p where p.id = %I.processo_id))', t, t);
  end loop;
end $$;
-- O extrato, os previstos e os adiantamentos não se apagam: só mudam de situação ou são cancelados.
revoke delete on app.extrato_itens, app.honorarios_previstos, app.adiantamentos from sciadv_app;
