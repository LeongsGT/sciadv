-- 0030_financeiro_integracoes.sql
-- Divisão de honorários entre sócios e correspondentes (backlog 88), cobrança por boleto e PIX
-- (backlog 87) e nota fiscal de serviço (backlog 89).
--
-- Divisão: cada contrato de honorários pode ter um rateio (percentuais por sócio/advogado do
-- escritório ou por correspondente externo, cadastrado em pessoas). Quando uma receita do contrato
-- é recebida, nasce um repasse para cada participante, sobre o valor efetivamente recebido. O que
-- sobra fica com o escritório. Pagar o repasse lança a despesa "repasse" no caixa.
--
-- Cobrança: integração com o Asaas (boleto, PIX e NFS-e na mesma conta). Sem integração, o PIX
-- "copia e cola" é gerado pela chave PIX do próprio escritório (não precisa de contrato com banco).
-- O app roda no computador do escritório, que não recebe avisos (webhooks) da internet: a API
-- consulta as cobranças em aberto de tempos em tempos e dá baixa sozinha quando o cliente paga.

-- Categoria nova de lançamento: repasse de honorários.
alter table app.lancamentos drop constraint if exists lancamentos_categoria_check;
alter table app.lancamentos add constraint lancamentos_categoria_check
  check (categoria in ('honorarios', 'exito', 'reembolso', 'custas', 'pericia', 'deslocamento',
                       'copias', 'aluguel', 'salarios', 'impostos', 'sistemas', 'repasse', 'outros'));

-- --- Divisão de honorários ----------------------------------------------------------------

create table if not exists app.rateios_honorarios (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  contrato_id    uuid not null,
  usuario_id     uuid,                       -- sócio ou advogado do escritório
  pessoa_id      uuid,                       -- correspondente externo
  percentual     numeric(5, 2) not null check (percentual between 0.01 and 100),
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, id),
  check ((usuario_id is null) <> (pessoa_id is null)),
  foreign key (escritorio_id, contrato_id) references app.contratos_honorarios(escritorio_id, id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id)
);
create index if not exists rateios_contrato on app.rateios_honorarios (contrato_id);

create table if not exists app.repasses (
  id                   uuid primary key default gen_random_uuid(),
  escritorio_id        uuid not null references app.escritorios(id),
  lancamento_id        uuid not null,        -- receita recebida que originou o repasse
  contrato_id          uuid not null,
  usuario_id           uuid,
  pessoa_id            uuid,
  percentual           numeric(5, 2) not null,
  valor                numeric(14, 2) not null check (valor > 0),
  pago_em              date,
  pagamento_id         uuid,                 -- despesa "repasse" lançada ao pagar
  cancelado_em         timestamptz,
  criado_em            timestamptz not null default now(),
  unique (escritorio_id, id),
  check ((usuario_id is null) <> (pessoa_id is null)),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id),
  foreign key (escritorio_id, contrato_id) references app.contratos_honorarios(escritorio_id, id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, pagamento_id) references app.lancamentos(escritorio_id, id)
);
create index if not exists repasses_lancamento on app.repasses (lancamento_id) where cancelado_em is null;
create index if not exists repasses_pendentes on app.repasses (escritorio_id) where cancelado_em is null and pago_em is null;

/**
 * Cria os repasses de uma receita recebida, conforme o rateio do contrato dela.
 * Idempotente: não repete repasse já criado (e não cancelado) para o mesmo recebimento.
 * Centavos que sobram do arredondamento ficam com o escritório.
 */
create or replace function app.gerar_repasses(p_lancamento uuid) returns integer
  language plpgsql
  set search_path = pg_catalog, app
as $$
declare
  v_qtd integer;
begin
  insert into app.repasses (escritorio_id, lancamento_id, contrato_id, usuario_id, pessoa_id, percentual, valor)
  select l.escritorio_id, l.id, r.contrato_id, r.usuario_id, r.pessoa_id, r.percentual,
         floor(l.valor_pago * r.percentual) / 100
    from app.lancamentos l
    join app.rateios_honorarios r on r.contrato_id = l.contrato_id
   where l.id = p_lancamento and l.natureza = 'receita' and l.pago_em is not null and l.cancelado_em is null
     and floor(l.valor_pago * r.percentual) > 0
     and not exists (select 1 from app.repasses x where x.lancamento_id = l.id and x.cancelado_em is null);
  get diagnostics v_qtd = row_count;
  return v_qtd;
end $$;
grant execute on function app.gerar_repasses(uuid) to sciadv_app, sciadv_worker;

-- --- Cobrança e nota fiscal ---------------------------------------------------------------

create table if not exists app.config_cobranca (
  escritorio_id        uuid primary key default app.tenant_atual() references app.escritorios(id),
  -- Asaas (boleto, PIX e NFS-e). Chave cifrada pela API.
  asaas_chave_cifrada  text,
  asaas_ambiente       text not null default 'producao' check (asaas_ambiente in ('sandbox', 'producao')),
  -- PIX "copia e cola" sem integração: chave PIX, nome e cidade de quem recebe.
  pix_chave            text check (pix_chave is null or length(pix_chave) between 5 and 77),
  pix_nome             text check (pix_nome is null or length(pix_nome) between 2 and 25),
  pix_cidade           text check (pix_cidade is null or length(pix_cidade) between 2 and 15),
  -- Nota fiscal de serviço (emitida pelo Asaas, na prefeitura do escritório).
  nfse_servico_codigo  text,                 -- código do serviço na lista da prefeitura (ex.: 17.14)
  nfse_servico_nome    text,
  nfse_iss             numeric(5, 2) check (nfse_iss is null or nfse_iss between 0 and 10),
  nfse_observacoes     text,
  atualizado_em        timestamptz not null default now()
);

create table if not exists app.cobrancas (
  id               uuid primary key default gen_random_uuid(),
  escritorio_id    uuid not null default app.tenant_atual() references app.escritorios(id),
  lancamento_id    uuid not null,
  provedor         text not null default 'asaas' check (provedor in ('asaas')),
  externo_id       text not null,
  forma            text not null check (forma in ('boleto', 'pix', 'boleto_pix')),
  status           text not null default 'pendente'
                   check (status in ('pendente', 'vencida', 'paga', 'cancelada', 'estornada')),
  valor            numeric(14, 2) not null,
  vencimento       date not null,
  link             text,                     -- página de pagamento do cliente
  link_boleto      text,
  linha_digitavel  text,
  pix_copia_cola   text,
  consultado_em    timestamptz,
  criado_por       uuid,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  unique (escritorio_id, id),
  unique (provedor, externo_id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);
create index if not exists cobrancas_lancamento on app.cobrancas (lancamento_id);
create index if not exists cobrancas_abertas on app.cobrancas (escritorio_id) where status in ('pendente', 'vencida');
drop trigger if exists cobrancas_atualizado on app.cobrancas;
create trigger cobrancas_atualizado before update on app.cobrancas
  for each row execute function app.tocar_atualizado_em();

create table if not exists app.notas_fiscais (
  id                 uuid primary key default gen_random_uuid(),
  escritorio_id      uuid not null default app.tenant_atual() references app.escritorios(id),
  lancamento_id      uuid not null,
  provedor           text check (provedor is null or provedor in ('asaas')),   -- nulo: emitida fora e registrada à mão
  externo_id         text,
  numero             text,
  status             text not null check (status in ('processando', 'emitida', 'erro', 'cancelada')),
  valor              numeric(14, 2) not null check (valor > 0),
  descricao_servico  text not null,
  link_pdf           text,
  link_xml           text,
  mensagem           text,                   -- motivo do erro devolvido pela prefeitura
  emitida_em         date,
  consultado_em      timestamptz,
  criado_por         uuid,
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);
create index if not exists notas_lancamento on app.notas_fiscais (lancamento_id);
create index if not exists notas_processando on app.notas_fiscais (escritorio_id) where status = 'processando';
drop trigger if exists notas_atualizado on app.notas_fiscais;
create trigger notas_atualizado before update on app.notas_fiscais
  for each row execute function app.tocar_atualizado_em();

-- Auditoria: todo dinheiro deixa rastro. (A configuração fica fora: guarda a chave cifrada.)
do $$
declare t text;
begin
  foreach t in array array['rateios_honorarios', 'repasses', 'cobrancas', 'notas_fiscais'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- RLS: isolamento por escritório e acesso só da gestão (como o resto do financeiro).
do $$
declare t text;
begin
  foreach t in array array['rateios_honorarios', 'repasses', 'cobrancas', 'notas_fiscais', 'config_cobranca'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('drop policy if exists so_gestao on app.%I', t);
    execute format($p$create policy so_gestao on app.%I as restrictive using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'))$p$, t);
    execute format('grant select, insert, update on app.%I to sciadv_app', t);
    execute format('grant select, insert, update on app.%I to sciadv_worker', t);
  end loop;
end $$;
-- Rateio é refeito por inteiro ao salvar; a configuração pode ser removida.
grant delete on app.rateios_honorarios to sciadv_app;
grant delete on app.config_cobranca to sciadv_app;
-- Sigilo: repasse, cobrança e nota seguem a visibilidade do lançamento (que segue a do processo).
do $$
declare t text;
begin
  foreach t in array array['repasses', 'cobrancas', 'notas_fiscais'] loop
    execute format('drop policy if exists sigilo_interno on app.%I', t);
    execute format('create policy sigilo_interno on app.%I as restrictive using (exists (select 1 from app.lancamentos l where l.id = %I.lancamento_id))', t, t);
  end loop;
end $$;
