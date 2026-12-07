-- 0068_financeiro4.sql
-- Financeiro avançado (backlog 401 a 418).
--
-- O financeiro do SciAdv já tinha lançamento, cobrança, extrato por OFX, repasse, imposto e DRE.
-- O que falta aqui é o que tira a digitação da frente da pessoa (extrato que chega sozinho,
-- conciliação que não pergunta o óbvio, boleto lido por foto), o que o escritório pequeno faz na
-- mão em papel (caixa pequeno, adiantamento com recibo, livro-caixa do sócio) e o que só aparece
-- quando se olha o conjunto (previsão com o provável, conta do processo, rentabilidade).

-- 1. Contas bancárias e Open Finance (401) -------------------------------------------------------
-- O extrato por OFX (item 177) continua: é o caminho que funciona em qualquer banco, hoje. O Open
-- Finance entra ao lado dele, para quem tem o consentimento — e o consentimento vence, por lei.
create table if not exists app.contas_bancarias (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  apelido         text not null check (length(trim(apelido)) between 2 and 60),
  instituicao     text not null check (length(trim(instituicao)) between 2 and 120),
  -- o mesmo texto que o OFX traz em <ACCTID>, para o extrato puxado e o importado caírem na mesma conta
  conta           text not null check (length(trim(conta)) between 1 and 80),
  tipo            text not null default 'corrente' check (tipo in ('corrente', 'poupanca', 'pagamento', 'investimento')),
  -- Open Finance: o consentimento é do cliente, tem prazo e pode ser revogado por ele no banco.
  participante_id text check (participante_id is null or length(participante_id) <= 120),
  consentimento_id text check (consentimento_id is null or length(consentimento_id) <= 160),
  consentimento_ate timestamptz,
  -- cifrado com app.cifrar/decifrar, como os outros tokens do sistema (texto, não bytea)
  token_cifrado   text,
  token_ate       timestamptz,
  ultimo_extrato  date,                                   -- até onde já foi puxado
  ultimo_erro     text check (ultimo_erro is null or length(ultimo_erro) <= 500),
  ultima_tentativa timestamptz,
  saldo           numeric(14, 2),
  saldo_em        timestamptz,
  ativa           boolean not null default true,
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (escritorio_id, conta),
  unique (escritorio_id, id)
);

-- O item do extrato passa a saber de que conta cadastrada veio, e por onde chegou.
alter table app.extrato_itens add column if not exists conta_id uuid;
alter table app.extrato_itens add column if not exists origem text not null default 'ofx';
do $$ begin
  alter table app.extrato_itens add constraint extrato_itens_origem_check
    check (origem in ('ofx', 'open_finance', 'manual'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table app.extrato_itens add constraint extrato_itens_conta_fk
    foreign key (escritorio_id, conta_id) references app.contas_bancarias(escritorio_id, id) on delete set null;
exception when duplicate_object then null; end $$;

-- 2. Conciliação automática (402) ----------------------------------------------------------------
-- A conciliação sem dúvida já existia como função; o que faltava era deixar o escritório escolher
-- quanto de folga aceita, e guardar que foi o sistema que casou (para dar para desfazer em bloco).
alter table app.extrato_itens add column if not exists conciliado_automatico boolean not null default false;

create table if not exists app.config_conciliacao (
  escritorio_id     uuid primary key default app.tenant_atual() references app.escritorios(id),
  automatica        boolean not null default true,
  -- quantos dias de diferença entre a data do extrato e o vencimento ainda contam como o mesmo
  folga_dias        smallint not null default 3 check (folga_dias between 0 and 30),
  -- centavos de diferença aceitos (tarifa de boleto, arredondamento do Pix)
  folga_centavos    integer not null default 0 check (folga_centavos between 0 and 10000),
  atualizado_em     timestamptz not null default now()
);

-- 3. Adiantamento de despesa da equipe, com recibo (406) -----------------------------------------
-- app.adiantamentos (item 251) é o do cliente. Este é o da equipe: dinheiro na mão para custas e
-- diligência, que volta como recibo e precisa do aceite do sócio.
create table if not exists app.adiantamentos_equipe (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  processo_id    uuid,
  finalidade     text not null check (length(trim(finalidade)) between 3 and 300),
  valor          numeric(14, 2) not null check (valor > 0),
  entregue_em    date not null,
  forma          text check (forma is null or forma in ('pix', 'transferencia', 'dinheiro', 'cartao')),
  prazo_prestacao date,
  estado         text not null default 'aberto' check (estado in ('aberto', 'prestado', 'aprovado', 'recusado', 'devolvido')),
  prestado_em    timestamptz,
  aprovado_por   uuid,
  aprovado_em    timestamptz,
  recusa_motivo  text check (recusa_motivo is null or length(recusa_motivo) <= 1000),
  -- a sobra devolvida e a diferença a pagar saem daqui, calculadas dos itens
  lancamento_id  uuid,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check ((estado in ('aprovado', 'recusado')) = (aprovado_em is not null)),
  unique (escritorio_id, id),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, aprovado_por) references app.usuarios(escritorio_id, id) on delete set null
);
create index if not exists adiantamentos_equipe_abertos on app.adiantamentos_equipe (escritorio_id, estado, entregue_em);

create table if not exists app.prestacao_itens (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  adiantamento_id uuid not null,
  descricao       text not null check (length(trim(descricao)) between 2 and 300),
  valor           numeric(14, 2) not null check (valor > 0),
  data            date not null,
  categoria       text check (categoria is null or length(categoria) <= 60),
  -- a foto do recibo: é ela que faz a prestação de contas valer
  documento_id    uuid,
  processo_id     uuid,
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, adiantamento_id) references app.adiantamentos_equipe(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete set null
);
create index if not exists prestacao_itens_adiantamento on app.prestacao_itens (escritorio_id, adiantamento_id);

-- 4. Caixa pequeno do escritório (407) -----------------------------------------------------------
create table if not exists app.caixa_movimentos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  data           date not null,
  tipo           text not null check (tipo in ('entrada', 'saida')),
  valor          numeric(12, 2) not null check (valor > 0),
  descricao      text not null check (length(trim(descricao)) between 2 and 200),
  categoria      text check (categoria is null or length(categoria) <= 60),
  processo_id    uuid,
  documento_id   uuid,                                    -- recibo, quando há
  lancamento_id  uuid,                                    -- quando o movimento também é do financeiro
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null
);
create index if not exists caixa_movimentos_dia on app.caixa_movimentos (escritorio_id, data);

-- O fechamento do dia: o saldo que o sistema diz e o dinheiro que está na gaveta. A diferença é o
-- dado importante — some sozinha se ninguém a registrar.
create table if not exists app.caixa_fechamentos (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  dia            date not null,
  saldo_sistema  numeric(12, 2) not null,
  saldo_contado  numeric(12, 2) not null check (saldo_contado >= 0),
  diferenca      numeric(12, 2) not null,
  observacao     text check (observacao is null or length(observacao) <= 1000),
  fechado_por    uuid not null default app.usuario_atual(),
  fechado_em     timestamptz not null default now(),
  primary key (escritorio_id, dia)
);

-- 5. Tabelas de hora por cliente, senioridade e tipo (411) ---------------------------------------
-- app.valores_hora (item 175) é uma linha por pessoa. Isto é a tabela do contrato: o cliente A paga
-- X pela hora de sócio e Y pela de associado; no contencioso é um valor, no consultivo é outro.
create table if not exists app.tabelas_hora (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 2 and 120),
  pessoa_id      uuid,                                    -- nulo = tabela padrão do escritório
  vigente_de     date not null,
  vigente_ate    date,
  moeda          text not null default 'BRL' check (moeda ~ '^[A-Z]{3}$'),
  ativa          boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (vigente_ate is null or vigente_ate >= vigente_de),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

create table if not exists app.tabela_hora_itens (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  tabela_id      uuid not null,
  -- senioridade pelo papel no escritório, e nulo = vale para todos
  senioridade    text check (senioridade is null or senioridade in ('socio', 'coordenador', 'advogado', 'estagiario', 'administrativo')),
  -- tipo de trabalho, e nulo = vale para todos
  tipo_trabalho  text check (tipo_trabalho is null or tipo_trabalho in ('contencioso', 'consultivo', 'audiencia', 'diligencia', 'reuniao')),
  valor_hora     numeric(10, 2) not null check (valor_hora > 0),
  criado_em      timestamptz not null default now(),
  unique nulls not distinct (escritorio_id, tabela_id, senioridade, tipo_trabalho),
  foreign key (escritorio_id, tabela_id) references app.tabelas_hora(escritorio_id, id) on delete cascade
);

-- O apontamento guarda o tipo de trabalho, para a tabela saber qual linha usar.
alter table app.apontamentos add column if not exists tipo_trabalho text;
do $$ begin
  alter table app.apontamentos add constraint apontamentos_tipo_trabalho_check
    check (tipo_trabalho is null or tipo_trabalho in ('contencioso', 'consultivo', 'audiencia', 'diligencia', 'reuniao'));
exception when duplicate_object then null; end $$;

-- 6. Êxito pelo proveito real (412) --------------------------------------------------------------
-- O percentual de êxito sobre o valor da causa é uma conta que quase nunca corresponde ao que o
-- cliente recebeu. Aqui entra o proveito de verdade, com o que ele é.
alter table app.contratos_honorarios add column if not exists base_exito text not null default 'valor_causa';
do $$ begin
  alter table app.contratos_honorarios add constraint contratos_base_exito_check
    check (base_exito in ('valor_causa', 'proveito_real', 'valor_fixo_exito'));
exception when duplicate_object then null; end $$;
alter table app.contratos_honorarios add column if not exists proveito_valor numeric(14, 2)
  check (proveito_valor is null or proveito_valor >= 0);
alter table app.contratos_honorarios add column if not exists proveito_descricao text
  check (proveito_descricao is null or length(proveito_descricao) <= 1000);
alter table app.contratos_honorarios add column if not exists proveito_apurado_em date;

-- 7. Inadimplência com corte combinado (415) -----------------------------------------------------
create table if not exists app.politicas_inadimplencia (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid,                                    -- nulo = política geral do escritório
  dias_atraso    smallint not null check (dias_atraso between 1 and 365),
  o_que_acontece text not null check (o_que_acontece in ('avisar', 'avisar_socio', 'suspender_novos', 'suspender_tudo', 'protestar', 'encerrar')),
  texto          text check (texto is null or length(texto) <= 2000),   -- o que o cliente combinou e lê
  ativa          boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique nulls not distinct (escritorio_id, pessoa_id, dias_atraso),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

-- O que já foi aplicado, para não aplicar duas vezes e para a conversa ter histórico.
create table if not exists app.inadimplencia_aplicada (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  politica_id    uuid not null,
  dias_atraso    smallint not null,
  valor_em_atraso numeric(14, 2) not null,
  aplicada_em    timestamptz not null default now(),
  desfeita_em    timestamptz,
  desfeita_por   uuid,
  observacao     text check (observacao is null or length(observacao) <= 1000),
  unique (escritorio_id, pessoa_id, politica_id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, politica_id) references app.politicas_inadimplencia(escritorio_id, id) on delete cascade
);

-- O cliente suspenso aparece suspenso em todo lugar: é uma marca na pessoa, não um relatório.
alter table app.pessoas add column if not exists atendimento_suspenso_em timestamptz;
alter table app.pessoas add column if not exists atendimento_suspenso_motivo text;
do $$ begin
  alter table app.pessoas add constraint pessoas_suspensao_check
    check (atendimento_suspenso_motivo is null or length(atendimento_suspenso_motivo) <= 300);
exception when duplicate_object then null; end $$;

-- 8. Imposto do sócio: livro-caixa e carnê-leão (417) --------------------------------------------
-- O escritório paga o imposto dele (item 252). O sócio pessoa física que recebe honorário de pessoa
-- física tem carnê-leão, e o livro-caixa é o que abate. São contas diferentes, e a do sócio é dele.
create table if not exists app.livro_caixa_socio (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id     uuid not null,
  data           date not null,
  tipo           text not null check (tipo in ('receita_pf', 'receita_pj', 'despesa')),
  valor          numeric(14, 2) not null check (valor > 0),
  descricao      text not null check (length(trim(descricao)) between 2 and 300),
  -- a despesa do livro-caixa precisa ser do exercício da profissão, e o sócio diz qual é
  categoria      text check (categoria is null or categoria in ('aluguel', 'agua_luz_telefone', 'material', 'oab_anuidade', 'curso', 'salario_empregado', 'outra')),
  documento_id   uuid,
  pagador        text check (pagador is null or length(pagador) <= 200),
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null
);
create index if not exists livro_caixa_socio_mes on app.livro_caixa_socio (escritorio_id, usuario_id, data);

-- A tabela do IRPF muda por ano e por ato do governo: fica cadastrada, como o piso da previdência.
create table if not exists app.irpf_faixas (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  vigente_de     date not null,
  faixa          smallint not null check (faixa between 1 and 10),
  ate            numeric(12, 2),                          -- nulo = última faixa, sem teto
  aliquota       numeric(5, 2) not null check (aliquota between 0 and 100),
  deduzir        numeric(12, 2) not null default 0 check (deduzir >= 0),
  fonte          text not null check (length(trim(fonte)) between 5 and 300),
  primary key (escritorio_id, vigente_de, faixa)
);

-- 9. Conferência mensal com assinatura do sócio (418) --------------------------------------------
-- app.meses_fechados (item 253) fecha o mês. Isto é a prova de que alguém conferiu: o que foi
-- conferido, o que o sistema mostrava na hora, e a assinatura de quem aprovou.
create table if not exists app.conferencias_mensais (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  mes            date not null check (extract(day from mes) = 1),
  -- o retrato dos números no momento da conferência: é o que a assinatura cobre
  numeros        jsonb not null,
  itens          jsonb not null default '[]'::jsonb,      -- [{o_que, confere, observacao}]
  observacao     text check (observacao is null or length(observacao) <= 4000),
  conferido_por  uuid not null default app.usuario_atual(),
  conferido_em   timestamptz not null default now(),
  -- sha-256 do que foi assinado; muda se alguém mexer no retrato
  assinatura     text not null check (assinatura ~ '^[0-9a-f]{64}$'),
  unique (escritorio_id, mes),
  foreign key (escritorio_id, conferido_por) references app.usuarios(escritorio_id, id)
);

-- 10. Emissão de nota no município (408) ---------------------------------------------------------
-- A nota pelo Asaas (item 254) continua. Para quem emite direto na prefeitura, ficam aqui os dados
-- que toda prefeitura pede — e o endereço do serviço, que é diferente em cada uma.
alter table app.notas_fiscais drop constraint if exists notas_fiscais_provedor_check;
do $$ begin
  alter table app.notas_fiscais add constraint notas_fiscais_provedor_check
    check (provedor is null or provedor in ('asaas', 'municipio'));
exception when duplicate_object then null; end $$;
alter table app.notas_fiscais add column if not exists codigo_servico text;
alter table app.notas_fiscais add column if not exists codigo_verificacao text;
alter table app.notas_fiscais add column if not exists iss_retido boolean not null default false;

create table if not exists app.config_nfse (
  escritorio_id   uuid primary key default app.tenant_atual() references app.escritorios(id),
  municipio_ibge  text check (municipio_ibge is null or municipio_ibge ~ '^[0-9]{7}$'),
  inscricao_municipal text check (inscricao_municipal is null or length(inscricao_municipal) <= 40),
  codigo_servico  text check (codigo_servico is null or length(codigo_servico) <= 20),
  aliquota_iss    numeric(5, 2) check (aliquota_iss is null or aliquota_iss between 0 and 100),
  regime          text check (regime is null or regime in ('simples', 'presumido', 'real', 'mei')),
  -- o endereço do serviço da prefeitura; cada uma tem o seu
  endereco        text check (endereco is null or endereco ~ '^https?://'),
  certificado_id  uuid,                                   -- o A1 que assina a nota, no cofre
  atualizado_em   timestamptz not null default now()
);

-- 11. Gatilhos, RLS e permissões -----------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['contas_bancarias', 'config_conciliacao', 'adiantamentos_equipe', 'prestacao_itens',
                           'caixa_movimentos', 'caixa_fechamentos', 'tabelas_hora', 'tabela_hora_itens',
                           'politicas_inadimplencia', 'inadimplencia_aplicada', 'livro_caixa_socio',
                           'irpf_faixas', 'conferencias_mensais', 'config_nfse'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
  foreach t in array array['contas_bancarias', 'config_conciliacao', 'adiantamentos_equipe', 'tabelas_hora',
                           'politicas_inadimplencia', 'config_nfse'] loop
    execute format('drop trigger if exists %I_atualizado on app.%I', t, t);
    execute format('create trigger %I_atualizado before update on app.%I for each row execute function app.tocar_atualizado_em()', t, t);
  end loop;
  -- Tudo aqui é dinheiro: a trilha de auditoria pega o que move valor ou corta serviço.
  foreach t in array array['contas_bancarias', 'adiantamentos_equipe', 'caixa_fechamentos',
                           'politicas_inadimplencia', 'inadimplencia_aplicada', 'conferencias_mensais'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- O financeiro inteiro é de quem tem a permissão. O livro-caixa é a exceção: é do sócio, e nem
-- outro sócio lê o dele.
do $$
declare t text;
begin
  foreach t in array array['contas_bancarias', 'config_conciliacao',
                           'caixa_movimentos', 'caixa_fechamentos', 'tabelas_hora', 'tabela_hora_itens',
                           'politicas_inadimplencia', 'inadimplencia_aplicada', 'irpf_faixas',
                           'conferencias_mensais', 'config_nfse'] loop
    execute format('drop policy if exists so_financeiro on app.%I', t);
    execute format($q$create policy so_financeiro on app.%I as restrictive
      using (app.pode('financeiro')) with check (app.pode('financeiro'))$q$, t);
  end loop;
end $$;

-- O adiantamento é dinheiro, mas quem o recebeu precisa prestar contas dele: vê o seu, mesmo sem a
-- permissão do financeiro. Quem tem a permissão vê todos.
drop policy if exists so_financeiro on app.adiantamentos_equipe;
create policy so_financeiro on app.adiantamentos_equipe as restrictive
  using (app.pode('financeiro') or usuario_id = app.usuario_atual())
  with check (app.pode('financeiro') or usuario_id = app.usuario_atual());
drop policy if exists so_financeiro on app.prestacao_itens;
create policy so_financeiro on app.prestacao_itens as restrictive
  using (app.pode('financeiro')
         or exists (select 1 from app.adiantamentos_equipe a
                     where a.id = adiantamento_id and a.usuario_id = app.usuario_atual()))
  with check (app.pode('financeiro')
         or exists (select 1 from app.adiantamentos_equipe a
                     where a.id = adiantamento_id and a.usuario_id = app.usuario_atual()));

drop policy if exists so_dono on app.livro_caixa_socio;
create policy so_dono on app.livro_caixa_socio as restrictive
  using (usuario_id = app.usuario_atual()) with check (usuario_id = app.usuario_atual());

-- Conta bancária, política de inadimplência e conferência do mês são decisão do sócio.
drop policy if exists so_socio on app.contas_bancarias;
create policy so_socio on app.contas_bancarias as restrictive
  using (true) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_socio on app.politicas_inadimplencia;
create policy so_socio on app.politicas_inadimplencia as restrictive
  using (true) with check (app.papel_atual() = 'socio_admin');
drop policy if exists so_socio on app.conferencias_mensais;
create policy so_socio on app.conferencias_mensais as restrictive
  using (true) with check (app.papel_atual() = 'socio_admin');

-- 12. Faixas do IRPF que dá para afirmar (417) ---------------------------------------------------
-- Só a tabela mensal em vigor desde maio de 2025 (Lei 14.848/2024 e a MP que a reajustou), que é
-- ato público. As dos anos anteriores e as futuras o escritório cadastra: inventar faixa de imposto
-- seria pior do que não ter.
create or replace function app.irpf_faixas_padrao(p_escritorio uuid) returns void
  language sql security definer set search_path = pg_catalog, app
as $$
  insert into app.irpf_faixas (escritorio_id, vigente_de, faixa, ate, aliquota, deduzir, fonte) values
    (p_escritorio, '2025-05-01', 1, 2428.80, 0, 0, 'Tabela progressiva mensal do IRPF em vigor desde maio de 2025.'),
    (p_escritorio, '2025-05-01', 2, 2826.65, 7.5, 182.16, 'Tabela progressiva mensal do IRPF em vigor desde maio de 2025.'),
    (p_escritorio, '2025-05-01', 3, 3751.05, 15, 394.16, 'Tabela progressiva mensal do IRPF em vigor desde maio de 2025.'),
    (p_escritorio, '2025-05-01', 4, 4664.68, 22.5, 675.49, 'Tabela progressiva mensal do IRPF em vigor desde maio de 2025.'),
    (p_escritorio, '2025-05-01', 5, null, 27.5, 908.73, 'Tabela progressiva mensal do IRPF em vigor desde maio de 2025.')
  on conflict (escritorio_id, vigente_de, faixa) do nothing;
$$;
revoke all on function app.irpf_faixas_padrao(uuid) from public;
grant execute on function app.irpf_faixas_padrao(uuid) to sciadv_app, sciadv_worker;

create or replace function app.criar_irpf_faixas() returns trigger
  language plpgsql security definer set search_path = pg_catalog, app
as $$
begin
  perform app.irpf_faixas_padrao(new.id);
  return null;
end $$;
drop trigger if exists irpf_faixas_padrao on app.escritorios;
create trigger irpf_faixas_padrao after insert on app.escritorios
  for each row execute function app.criar_irpf_faixas();

do $$
declare e record;
begin
  for e in select id from app.escritorios loop
    perform app.irpf_faixas_padrao(e.id);
  end loop;
end $$;

-- 13. Régua de cobrança: a mensagem do escritório (404) -----------------------------------------
-- A régua (item 174) já manda por e-mail e por WhatsApp, uma vez por passo, e para sozinha quando a
-- parcela é paga. O que faltava era a mensagem ser do escritório, e não do SciAdv: cada passo tem o
-- seu texto, por canal, e quem escreve é quem fala com o cliente.
create table if not exists app.textos_regua (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  -- o dia do passo: negativo é antes do vencimento, positivo é depois, zero é no dia
  dia            smallint not null check (dia between -90 and 365),
  canal          text not null check (canal in ('email', 'whatsapp')),
  assunto        text check (assunto is null or length(trim(assunto)) between 3 and 200),
  texto          text not null check (length(trim(texto)) between 10 and 4000),
  ativo          boolean not null default true,
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, dia, canal)
);

-- 14. Repasse com comprovante (405) -------------------------------------------------------------
alter table app.repasses add column if not exists comprovante_id uuid;
do $$ begin
  alter table app.repasses add constraint repasses_comprovante_fk
    foreign key (escritorio_id, comprovante_id) references app.documentos(escritorio_id, id) on delete set null;
exception when duplicate_object then null; end $$;
alter table app.repasses add column if not exists observacao text;
do $$ begin
  alter table app.repasses add constraint repasses_observacao_check
    check (observacao is null or length(observacao) <= 1000);
exception when duplicate_object then null; end $$;

alter table app.textos_regua enable row level security;
alter table app.textos_regua force row level security;
drop policy if exists isolamento_escritorio on app.textos_regua;
create policy isolamento_escritorio on app.textos_regua
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_financeiro on app.textos_regua;
create policy so_financeiro on app.textos_regua as restrictive
  using (app.pode('financeiro')) with check (app.pode('financeiro'));
grant select, insert, update, delete on app.textos_regua to sciadv_app, sciadv_worker;
drop trigger if exists textos_regua_atualizado on app.textos_regua;
create trigger textos_regua_atualizado before update on app.textos_regua
  for each row execute function app.tocar_atualizado_em();

-- 15. Assinatura recorrente com reajuste anual (410) --------------------------------------------
-- A assinatura mensal pelo provedor (item 254) já cobra sozinha. O que faltava é o reajuste: todo
-- contrato de consultivo mensal tem um, e ele é esquecido todo ano.
alter table app.contratos_honorarios add column if not exists reajuste_indice text;
do $$ begin
  alter table app.contratos_honorarios add constraint contratos_reajuste_indice_check
    check (reajuste_indice is null or reajuste_indice in ('ipca', 'inpc', 'ipca_e', 'igpm', 'fixo'));
exception when duplicate_object then null; end $$;
alter table app.contratos_honorarios add column if not exists reajuste_mes smallint
  check (reajuste_mes is null or reajuste_mes between 1 and 12);
alter table app.contratos_honorarios add column if not exists reajuste_percentual numeric(5, 2)
  check (reajuste_percentual is null or reajuste_percentual between -50 and 100);
alter table app.contratos_honorarios add column if not exists reajustado_em date;

-- 16. Acesso só de leitura do contador (416) ----------------------------------------------------
-- A exportação para o contador (item 178) já existe como arquivo. O que faltava é o contador poder
-- buscar ele mesmo, sem conta de usuário e sem ver o resto: uma chave com escopo contábil.
alter table app.chaves_api add column if not exists escopo text not null default 'tudo';
do $$ begin
  alter table app.chaves_api add constraint chaves_api_escopo_check
    check (escopo in ('tudo', 'contabil'));
exception when duplicate_object then null; end $$;
