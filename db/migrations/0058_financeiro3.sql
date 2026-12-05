-- Financeiro, terceira rodada (backlog 251 a 260).

-- 251: contas a pagar com aprovação do sócio, boleto anexado e aviso de vencimento.
alter table app.escritorios add column if not exists aprovacao_despesas_acima numeric(14, 2)
  check (aprovacao_despesas_acima is null or aprovacao_despesas_acima >= 0);
alter table app.lancamentos add column if not exists aprovacao text check (aprovacao is null or aprovacao in ('pendente', 'aprovada', 'recusada'));
alter table app.lancamentos add column if not exists aprovado_por uuid;
alter table app.lancamentos add column if not exists aprovado_em timestamptz;
alter table app.lancamentos add column if not exists aprovacao_motivo text check (aprovacao_motivo is null or length(aprovacao_motivo) <= 500);
alter table app.lancamentos add column if not exists boleto_storage_key text;
alter table app.lancamentos add column if not exists boleto_nome text check (boleto_nome is null or length(boleto_nome) <= 150);
alter table app.lancamentos add column if not exists boleto_mime text;
alter table app.lancamentos add column if not exists codigo_barras text check (codigo_barras is null or codigo_barras ~ '^[0-9]{44,48}$');

-- Conta a pagar lançada em aberto por quem não é sócio, a partir do valor escolhido, espera a aprovação; a baixa
-- de despesa pendente ou recusada é recusada pelo banco (vale para a tela, a conciliação e o resto).
-- Rotinas do sistema (sem usuário na sessão) não pedem aprovação.
create or replace function app.lancamentos_aprovacao() returns trigger
  language plpgsql
  set search_path = pg_catalog, app
as $$
declare
  v_limite numeric;
  v_papel text := app.papel_atual()::text;
begin
  if new.natureza = 'despesa' and app.usuario_atual() is not null and coalesce(v_papel, '') <> 'socio_admin' then
    select aprovacao_despesas_acima into v_limite from app.escritorios where id = new.escritorio_id;
    if v_limite is not null and new.valor >= v_limite and new.pago_em is null
       and (tg_op = 'INSERT' or (new.valor > old.valor and old.aprovacao is distinct from 'pendente')) then
      new.aprovacao := 'pendente';
      new.aprovado_por := null;
      new.aprovado_em := null;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.aprovacao is distinct from old.aprovacao and old.aprovacao = 'pendente'
     and app.usuario_atual() is not null and coalesce(v_papel, '') <> 'socio_admin' then
    raise exception 'Só o sócio aprova ou recusa a despesa.' using errcode = '42501';
  end if;
  if new.pago_em is not null and (tg_op = 'INSERT' or old.pago_em is null) and new.aprovacao in ('pendente', 'recusada') then
    raise exception 'Despesa % pelo sócio: não pode ser paga.', case when new.aprovacao = 'pendente' then 'aguardando aprovação' else 'recusada' end
      using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists aprovacao on app.lancamentos;
create trigger aprovacao before insert or update on app.lancamentos for each row execute function app.lancamentos_aprovacao();

create table if not exists app.avisos_contas_pagar (
  escritorio_id uuid not null references app.escritorios(id),
  lancamento_id uuid not null,
  tipo          text not null check (tipo in ('3dias', 'hoje')),
  em            timestamptz not null default now(),
  primary key (lancamento_id, tipo)
);
grant select, insert on app.avisos_contas_pagar to sciadv_worker;

-- 252: provisão de impostos conforme o regime.
alter table app.escritorios add column if not exists impostos jsonb;
create table if not exists app.impostos_lancados (
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  competencia   date not null check (extract(day from competencia) = 1),
  tributo       text not null,
  lancamento_id uuid not null,
  primary key (escritorio_id, competencia, tributo),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);

-- 253: fechamento do mês. Mês fechado: nada pago ou recebido nele muda, até o sócio reabrir.
create table if not exists app.meses_fechados (
  escritorio_id     uuid not null default app.tenant_atual() references app.escritorios(id),
  mes               date not null check (extract(day from mes) = 1),
  fechado_por       uuid not null default app.usuario_atual(),
  fechado_em        timestamptz not null default now(),
  totais            jsonb not null,
  reaberto_por      uuid,
  reaberto_em       timestamptz,
  motivo_reabertura text check (motivo_reabertura is null or length(motivo_reabertura) between 5 and 500),
  primary key (escritorio_id, mes)
);

create or replace function app.mes_esta_fechado(p_escritorio uuid, p_data date) returns boolean
  language sql stable
  set search_path = pg_catalog, app
as $$
  select p_data is not null and exists (select 1 from app.meses_fechados f
    where f.escritorio_id = p_escritorio and f.mes = date_trunc('month', p_data)::date and f.reaberto_em is null)
$$;

create or replace function app.lancamentos_fechamento() returns trigger
  language plpgsql
  set search_path = pg_catalog, app
as $$
declare r record;
begin
  -- As rotinas do sistema (baixa do Asaas, por exemplo) registram o que o banco já fez.
  if app.usuario_atual() is null then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if app.mes_esta_fechado(new.escritorio_id, new.pago_em) then
      raise exception 'O mês de % está fechado. Peça ao sócio para reabrir antes de lançar nele.', to_char(new.pago_em, 'MM/YYYY') using errcode = '23514';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE' and (new.valor, new.pago_em, new.valor_pago, new.cancelado_em, new.natureza, new.categoria)
       is not distinct from (old.valor, old.pago_em, old.valor_pago, old.cancelado_em, old.natureza, old.categoria) then
    return new;
  end if;
  if app.mes_esta_fechado(old.escritorio_id, old.pago_em) or (tg_op = 'UPDATE' and app.mes_esta_fechado(new.escritorio_id, new.pago_em)) then
    raise exception 'O mês de % está fechado. Peça ao sócio para reabrir antes de mudar o que foi pago nele.',
      to_char(coalesce(old.pago_em, new.pago_em), 'MM/YYYY') using errcode = '23514';
  end if;
  return r;
end $$;
drop trigger if exists fechamento on app.lancamentos;
create trigger fechamento before insert or update or delete on app.lancamentos for each row execute function app.lancamentos_fechamento();

-- 254: relatório mensal aos sócios (liga e desliga por escritório; um por mês).
alter table app.escritorios add column if not exists relatorio_financeiro_mensal boolean not null default true;
create table if not exists app.relatorios_financeiros (
  escritorio_id uuid not null references app.escritorios(id),
  mes           date not null,
  enviado_em    timestamptz not null default now(),
  destinatarios integer not null,
  primary key (escritorio_id, mes)
);
grant select, insert on app.relatorios_financeiros to sciadv_worker;

-- 256: orçamento anual por centro de custo (sem centro: o escritório todo), mês a mês.
create table if not exists app.orcamentos (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  ano           smallint not null check (ano between 2000 and 2100),
  centro_id     uuid,
  natureza      app.natureza_lancamento not null,
  mes           smallint not null check (mes between 1 and 12),
  valor         numeric(14, 2) not null check (valor >= 0),
  foreign key (escritorio_id, centro_id) references app.centros_custo(escritorio_id, id)
);
create unique index if not exists orcamentos_unicos on app.orcamentos (escritorio_id, ano, centro_id, natureza, mes) nulls not distinct;

-- 258: honorários por fase: a parcela é lançada quando o processo entra na fase.
create table if not exists app.honorarios_fase (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid not null,
  contrato_id     uuid,
  fase            text not null check (length(fase) between 2 and 100),
  descricao       text not null check (length(descricao) between 2 and 200),
  valor           numeric(14, 2) not null check (valor > 0),
  prazo_dias      smallint not null default 10 check (prazo_dias between 0 and 120),
  lancamento_id   uuid,
  faturado_em     timestamptz,
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, contrato_id) references app.contratos_honorarios(escritorio_id, id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);
create index if not exists honorarios_fase_processo on app.honorarios_fase (processo_id) where faturado_em is null;

/** Lança as parcelas da fase em que o processo entrou (a fase do processo é texto livre: compara sem acento). */
create or replace function app.faturar_fase(p_processo uuid, p_fase text) returns integer
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare h record; n integer := 0; v_lanc uuid; v_pessoa uuid;
begin
  if p_fase is null or btrim(p_fase) = '' then return 0; end if;
  for h in select hf.* from app.honorarios_fase hf
            where hf.processo_id = p_processo and hf.faturado_em is null
              and app.sem_acento(lower(p_fase)) like '%' || app.sem_acento(lower(hf.fase)) || '%'
            for update loop
    select pp.pessoa_id into v_pessoa from app.processo_partes pp
     where pp.processo_id = p_processo and pp.eh_cliente and pp.pessoa_id is not null order by pp.pessoa_id limit 1;
    insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pessoa_id, processo_id, contrato_id, criado_por)
    values (h.escritorio_id, 'receita', 'honorarios', left(h.descricao || ' (fase: ' || h.fase || ')', 300), h.valor,
            (select (now() at time zone e.fuso_horario)::date from app.escritorios e where e.id = h.escritorio_id) + h.prazo_dias, v_pessoa, h.processo_id, h.contrato_id, coalesce(app.usuario_atual(), h.criado_por))
    returning id into v_lanc;
    update app.honorarios_fase set lancamento_id = v_lanc, faturado_em = now() where id = h.id;
    insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
    values (h.escritorio_id, h.criado_por, 'medio', 'honorarios_fase', left('Honorários da fase lançados: ' || h.descricao, 200),
            'O processo entrou na fase "' || p_fase || '". A receita foi lançada no financeiro.', h.processo_id, 'honorarios_fase:' || h.id)
    on conflict do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function app.faturar_fase(uuid, text) from public;
grant execute on function app.faturar_fase(uuid, text) to sciadv_app, sciadv_worker;

create or replace function app.processos_fase_honorarios() returns trigger
  language plpgsql
  set search_path = pg_catalog, app
as $$
begin
  if new.fase is distinct from old.fase then perform app.faturar_fase(new.id, new.fase); end if;
  return new;
end $$;
drop trigger if exists honorarios_fase on app.processos;
create trigger honorarios_fase after update of fase on app.processos for each row execute function app.processos_fase_honorarios();

-- 259: distribuição de lucros: a parte de cada sócio e cada distribuição com o demonstrativo.
create table if not exists app.quotas_socios (
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id    uuid not null,
  percentual    numeric(5, 2) not null check (percentual > 0 and percentual <= 100),
  primary key (escritorio_id, usuario_id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
create table if not exists app.distribuicoes_lucros (
  id                 uuid primary key default gen_random_uuid(),
  escritorio_id      uuid not null default app.tenant_atual() references app.escritorios(id),
  de                 date not null,
  ate                date not null check (ate >= de),
  receitas           numeric(14, 2) not null,
  despesas           numeric(14, 2) not null,
  reserva_percentual numeric(5, 2) not null check (reserva_percentual between 0 and 100),
  reserva            numeric(14, 2) not null,
  distribuido        numeric(14, 2) not null,
  itens              jsonb not null,
  observacao         text check (observacao is null or length(observacao) <= 1000),
  criado_por         uuid not null default app.usuario_atual(),
  criado_em          timestamptz not null default now()
);

-- 260: cartão de crédito do escritório e os itens da fatura para conciliar.
create table if not exists app.cartoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(nome) between 2 and 60),
  final          text check (final is null or final ~ '^[0-9]{4}$'),
  dia_vencimento smallint not null check (dia_vencimento between 1 and 31),
  ativo          boolean not null default true,
  unique (escritorio_id, id)
);
create table if not exists app.cartao_itens (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  cartao_id     uuid not null,
  fatura        date not null check (extract(day from fatura) = 1),
  chave         text not null,
  data          date not null,
  descricao     text not null,
  valor         numeric(14, 2) not null check (valor <> 0),
  parcela       text,
  situacao      text not null default 'pendente' check (situacao in ('pendente', 'conciliado', 'ignorado')),
  lancamento_id uuid,
  importado_em  timestamptz not null default now(),
  unique (cartao_id, chave),
  foreign key (escritorio_id, cartao_id) references app.cartoes(escritorio_id, id),
  foreign key (escritorio_id, lancamento_id) references app.lancamentos(escritorio_id, id)
);

-- RLS: isolamento e só a gestão (como o resto do financeiro), e auditoria.
do $$
declare t text;
begin
  foreach t in array array['avisos_contas_pagar', 'impostos_lancados', 'meses_fechados', 'relatorios_financeiros', 'orcamentos',
                           'honorarios_fase', 'quotas_socios', 'distribuicoes_lucros', 'cartoes', 'cartao_itens'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('drop policy if exists so_gestao on app.%I', t);
    execute format($p$create policy so_gestao on app.%I as restrictive using (app.pode('financeiro')) with check (app.pode('financeiro'))$p$, t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
  end loop;
  -- Auditoria nas que têm id próprio (o registro usa o id); fechamentos e quotas ficam com quem e quando nelas mesmas.
  foreach t in array array['orcamentos', 'honorarios_fase', 'distribuicoes_lucros', 'cartoes', 'cartao_itens'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;
drop policy if exists sigilo_interno on app.honorarios_fase;
create policy sigilo_interno on app.honorarios_fase as restrictive using (exists (select 1 from app.processos p where p.id = processo_id));
-- Fechamentos e distribuições não se apagam: o mês é reaberto, a distribuição fica no histórico.
revoke delete on app.meses_fechados, app.distribuicoes_lucros from sciadv_app;
