-- 0067_cliente_empresa.sql
-- Cliente empresa e departamento jurídico (backlog 386 a 400).
--
-- O cliente pessoa física quer saber do caso dele. O cliente empresa quer outra coisa: quer dizer o
-- que paga e o que não paga, aprovar orçamento antes do trabalho, receber a fatura no formato do
-- sistema dele, autorizar recurso e acordo, cobrar prazo de resposta e fechar o balanço com a
-- contingência no padrão dele. É isso que entra aqui.

-- 1. Diretrizes do cliente (386, 393, 394) ------------------------------------------------------
-- Uma tabela para as três coisas que o cliente empresa manda: o que é faturável, o que a peça pode
-- dizer e o que precisa de autorização antes. Elas são lidas na hora de apontar hora, de conferir a
-- peça e de pedir aprovação — não ficam num PDF que ninguém abre.
create table if not exists app.diretrizes_cliente (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  especie        text not null check (especie in ('faturamento', 'peca', 'aprovacao')),
  -- faturamento: o tipo de tarefa a que a regra se aplica (nulo = todas).
  tipo_tarefa_id uuid,
  titulo         text not null check (length(trim(titulo)) between 3 and 160),
  -- faturamento: paga ou não paga.
  faturavel      boolean,
  -- faturamento: teto por tarefa (minutos) e por mês (valor); aprovacao: valor acima do qual precisa.
  limite_minutos integer check (limite_minutos is null or limite_minutos between 1 and 10000),
  limite_valor   numeric(14, 2) check (limite_valor is null or limite_valor >= 0),
  -- aprovacao: o que precisa de autorização.
  gatilho        text check (gatilho is null or gatilho in ('recurso', 'acordo', 'despesa', 'peca', 'outro')),
  -- peca: o texto da diretriz, conferido antes de enviar.
  texto          text check (texto is null or length(texto) <= 4000),
  -- peca: palavra ou expressão que não pode aparecer (uma por linha).
  proibido       text[] not null default '{}',
  ativo          boolean not null default true,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check ((especie = 'faturamento') = (faturavel is not null)),
  check (especie <> 'aprovacao' or gatilho is not null),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, tipo_tarefa_id) references app.tipos_tarefa(escritorio_id, id) on delete set null
);
create index if not exists diretrizes_cliente_pessoa on app.diretrizes_cliente (escritorio_id, pessoa_id, especie) where ativo;

-- O apontamento guarda por que deixou de ser faturável: a diretriz é do cliente, e quem apontou
-- precisa saber na hora, não na hora de faturar.
alter table app.apontamentos add column if not exists diretriz_id uuid;
alter table app.apontamentos add column if not exists diretriz_motivo text;
do $$ begin
  alter table app.apontamentos add constraint apontamentos_diretriz_fk
    foreign key (escritorio_id, diretriz_id) references app.diretrizes_cliente(escritorio_id, id) on delete set null;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table app.apontamentos add constraint apontamentos_diretriz_motivo_check
    check (diretriz_motivo is null or length(diretriz_motivo) <= 300);
exception when duplicate_object then null; end $$;

-- 2. Orçamento por caso, aprovado pelo cliente (387) --------------------------------------------
create table if not exists app.orcamentos_caso (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id       uuid not null,
  processo_id     uuid,
  titulo          text not null check (length(trim(titulo)) between 3 and 200),
  escopo          text check (escopo is null or length(escopo) <= 4000),
  horas_previstas numeric(8, 2) check (horas_previstas is null or horas_previstas > 0),
  valor_previsto  numeric(14, 2) check (valor_previsto is null or valor_previsto > 0),
  -- avisa quando o trabalho passa deste percentual do aprovado (padrão 80%).
  aviso_pct       smallint not null default 80 check (aviso_pct between 10 and 200),
  estado          text not null default 'rascunho' check (estado in ('rascunho', 'enviado', 'aprovado', 'recusado', 'encerrado')),
  enviado_em      timestamptz,
  aprovado_em     timestamptz,
  aprovado_por    text check (aprovado_por is null or length(aprovado_por) <= 160),   -- quem, do lado do cliente
  recusado_motivo text check (recusado_motivo is null or length(recusado_motivo) <= 1000),
  avisado_em      timestamptz,                                                        -- último aviso de estouro
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  check (horas_previstas is not null or valor_previsto is not null),
  check ((estado = 'aprovado') = (aprovado_em is not null)),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade
);
create index if not exists orcamentos_caso_abertos on app.orcamentos_caso (escritorio_id, estado) where estado = 'aprovado';

-- 3. Fatura no formato do cliente corporativo (388) ---------------------------------------------
-- LEDES 1998B pede identificadores dos dois lados e os códigos UTBMS de cada linha. Eles são do
-- escritório e do cliente: ficam cadastrados, porque o SciAdv não tem como adivinhar.
create table if not exists app.config_faturamento (
  escritorio_id   uuid primary key default app.tenant_atual() references app.escritorios(id),
  law_firm_id     text check (law_firm_id is null or length(law_firm_id) <= 40),
  law_firm_cnpj   text check (law_firm_cnpj is null or length(law_firm_cnpj) <= 20),
  moeda           text not null default 'BRL' check (moeda ~ '^[A-Z]{3}$'),
  atualizado_em   timestamptz not null default now()
);

alter table app.pessoas add column if not exists codigo_cliente text;
alter table app.pessoas add column if not exists codigo_matter text;
do $$ begin
  alter table app.pessoas add constraint pessoas_codigo_cliente_check
    check (codigo_cliente is null or length(codigo_cliente) <= 40);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table app.pessoas add constraint pessoas_codigo_matter_check
    check (codigo_matter is null or length(codigo_matter) <= 40);
exception when duplicate_object then null; end $$;

-- O identificador de quem trabalhou na fatura (TIMEKEEPER_ID). Alguns clientes exigem um código
-- estável e curto; sem ele a fatura vai com os primeiros caracteres do id, que funciona mas é feio.
alter table app.usuarios add column if not exists matricula text;
do $$ begin
  alter table app.usuarios add constraint usuarios_matricula_check
    check (matricula is null or length(trim(matricula)) between 1 and 20);
exception when duplicate_object then null; end $$;

-- Códigos UTBMS do tipo de tarefa (L110, A101...), para a linha da fatura sair classificada.
alter table app.tipos_tarefa add column if not exists utbms_tarefa text;
alter table app.tipos_tarefa add column if not exists utbms_atividade text;
do $$ begin
  alter table app.tipos_tarefa add constraint tipos_tarefa_utbms_check
    check ((utbms_tarefa is null or utbms_tarefa ~ '^[A-Z][0-9]{3}$')
       and (utbms_atividade is null or utbms_atividade ~ '^[A-Z][0-9]{3}$'));
exception when duplicate_object then null; end $$;

-- 4. Consultivo: a demanda que não é processo (391), com o prazo combinado (390) ----------------
create table if not exists app.sla_cliente (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  tipo           text not null check (tipo in ('parecer', 'contrato', 'duvida', 'urgente', 'outro')),
  horas_resposta integer not null check (horas_resposta between 1 and 2000),   -- primeira resposta
  horas_entrega  integer check (horas_entrega is null or horas_entrega between 1 and 10000),
  -- conta só o horário de expediente do escritório, ou corre no relógio?
  so_expediente  boolean not null default true,
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, pessoa_id, tipo),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

create table if not exists app.demandas (
  id                  uuid primary key default gen_random_uuid(),
  escritorio_id       uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id           uuid not null,
  tipo                text not null check (tipo in ('parecer', 'contrato', 'duvida', 'urgente', 'outro')),
  titulo              text not null check (length(trim(titulo)) between 3 and 200),
  descricao           text check (descricao is null or length(descricao) <= 10000),
  solicitante         text check (solicitante is null or length(solicitante) <= 160),  -- quem pediu, do lado do cliente
  responsavel_id      uuid,
  orcamento_caso_id   uuid,
  prazo               date,
  estado              text not null default 'fila' check (estado in ('fila', 'em_andamento', 'aguardando_cliente', 'entregue', 'cancelada')),
  -- 390: os dois instantes que o prazo combinado mede.
  primeira_resposta_em timestamptz,
  entregue_em         timestamptz,
  entrega             text check (entrega is null or length(entrega) <= 20000),
  documento_id        uuid,
  criado_por          uuid not null default app.usuario_atual(),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  check ((estado = 'entregue') = (entregue_em is not null)),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, responsavel_id) references app.usuarios(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, orcamento_caso_id) references app.orcamentos_caso(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null
);
create index if not exists demandas_fila on app.demandas (escritorio_id, estado, coalesce(prazo, '9999-12-31'::date));
create index if not exists demandas_pessoa on app.demandas (escritorio_id, pessoa_id, criado_em desc);

-- O apontamento de hora também vale para a demanda consultiva, não só para o processo.
alter table app.apontamentos add column if not exists demanda_id uuid;
do $$ begin
  alter table app.apontamentos add constraint apontamentos_demanda_fk
    foreign key (escritorio_id, demanda_id) references app.demandas(escritorio_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
create index if not exists apontamentos_demanda on app.apontamentos (escritorio_id, demanda_id) where demanda_id is not null;

-- 5. Aprovações do cliente (394) ----------------------------------------------------------------
create table if not exists app.aprovacoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  processo_id    uuid,
  demanda_id     uuid,
  tipo           text not null check (tipo in ('recurso', 'acordo', 'despesa', 'peca', 'outro')),
  titulo         text not null check (length(trim(titulo)) between 3 and 200),
  justificativa  text check (justificativa is null or length(justificativa) <= 4000),
  valor          numeric(14, 2) check (valor is null or valor >= 0),
  prazo          date,                                   -- até quando a resposta serve
  estado         text not null default 'pendente' check (estado in ('pendente', 'aprovada', 'recusada', 'vencida')),
  pedida_em      timestamptz not null default now(),
  decidida_em    timestamptz,
  decidida_por   text check (decidida_por is null or length(decidida_por) <= 160),
  resposta       text check (resposta is null or length(resposta) <= 2000),
  pedida_por     uuid not null default app.usuario_atual(),
  atualizado_em  timestamptz not null default now(),
  check ((estado in ('aprovada', 'recusada')) = (decidida_em is not null)),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, demanda_id) references app.demandas(escritorio_id, id) on delete cascade
);
create index if not exists aprovacoes_pendentes on app.aprovacoes (escritorio_id, pessoa_id, pedida_em desc) where estado = 'pendente';

-- 6. Contrato do cliente de ponta a ponta (392) -------------------------------------------------
-- app.contratos_cliente (item 378) já guarda vigência, reajuste, renovação e garantia. Faltava o
-- caminho até a assinatura: minuta, versões com o que mudou e quem pediu, e a assinatura.
alter table app.contratos_cliente add column if not exists estado text not null default 'vigente';
do $$ begin
  alter table app.contratos_cliente add constraint contratos_cliente_estado_check
    check (estado in ('minuta', 'negociacao', 'assinatura', 'vigente', 'encerrado'));
exception when duplicate_object then null; end $$;
alter table app.contratos_cliente add column if not exists assinatura_id uuid;
alter table app.contratos_cliente add column if not exists assinado_em date;
alter table app.contratos_cliente add column if not exists responsavel_id uuid;
do $$ begin
  alter table app.contratos_cliente add constraint contratos_cliente_responsavel_fk
    foreign key (escritorio_id, responsavel_id) references app.usuarios(escritorio_id, id) on delete set null;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table app.contratos_cliente add constraint contratos_cliente_unico unique (escritorio_id, id);
exception when duplicate_table or duplicate_object then null; end $$;

create table if not exists app.contrato_versoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  contrato_id    uuid not null,
  versao         integer not null check (versao >= 1),
  -- de quem veio a versão: nossa minuta ou a contraproposta do outro lado.
  origem         text not null default 'nossa' check (origem in ('nossa', 'contraparte')),
  texto          text check (texto is null or length(texto) <= 500000),
  documento_id   uuid,
  o_que_mudou    text check (o_que_mudou is null or length(o_que_mudou) <= 4000),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, contrato_id, versao),
  foreign key (escritorio_id, contrato_id) references app.contratos_cliente(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null
);

-- 7. Contingência no padrão do cliente (395) ----------------------------------------------------
-- O balanço do cliente usa os rótulos dele (provável, possível, remoto) e a data de corte dele. O
-- SciAdv guarda o risco como o escritório classifica; aqui fica o mapa para o padrão do cliente.
create table if not exists app.contingencia_cliente (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  -- {'alto': 'Provável', 'medio': 'Possível', 'baixo': 'Remoto'}
  mapa_risco     jsonb not null default '{"alto": "Provável", "medio": "Possível", "baixo": "Remoto"}'::jsonb,
  -- o cliente provisiona só o que é provável, ou também o possível?
  provisiona     text[] not null default '{alto}',
  observacao     text check (observacao is null or length(observacao) <= 2000),
  atualizado_em  timestamptz not null default now(),
  primary key (escritorio_id, pessoa_id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

-- 8. Escritórios parceiros no mesmo caso (396, 397) ---------------------------------------------
create table if not exists app.caso_parceiros (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id    uuid,
  demanda_id     uuid,
  nome           text not null check (length(trim(nome)) between 2 and 200),
  pessoa_id      uuid,                                   -- quando o parceiro está cadastrado
  papel          text not null check (papel in ('lider', 'apoio', 'correspondente', 'parecerista', 'escritorio_externo')),
  o_que_faz      text check (o_que_faz is null or length(o_que_faz) <= 2000),
  percentual     numeric(5, 2) check (percentual is null or percentual between 0 and 100),
  valor_fixo     numeric(14, 2) check (valor_fixo is null or valor_fixo >= 0),
  contato        text check (contato is null or length(contato) <= 200),
  desde          date,
  ate            date,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (processo_id is not null or demanda_id is not null),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, demanda_id) references app.demandas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete set null
);
create index if not exists caso_parceiros_processo on app.caso_parceiros (escritorio_id, processo_id);

-- 397: o jurídico interno de uma empresa também usa o SciAdv. Muda o vocabulário da tela (não há
-- "cliente", há área interna) e liga o controle dos escritórios externos.
alter table app.escritorios add column if not exists modo_juridico_interno boolean not null default false;

-- 9. Compliance: canal de denúncia e apuração (398) ---------------------------------------------
create table if not exists app.canais_denuncia (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid,                                   -- o cliente que contratou o canal
  nome           text not null check (length(trim(nome)) between 3 and 160),
  token_hash     text not null unique,                   -- sha-256; o endereço só aparece ao gerar
  aceita_anonima boolean not null default true,
  texto_abertura text check (texto_abertura is null or length(texto_abertura) <= 4000),
  ativo          boolean not null default true,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

create table if not exists app.denuncias (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  canal_id       uuid not null,
  protocolo      text not null,                          -- o código que o denunciante guarda
  anonima        boolean not null default true,
  nome           text check (nome is null or length(nome) <= 160),
  contato        text check (contato is null or length(contato) <= 200),
  categoria      text not null default 'outro' check (categoria in ('assedio', 'fraude', 'corrupcao', 'discriminacao', 'seguranca', 'ambiental', 'outro')),
  relato         text not null check (length(trim(relato)) between 20 and 20000),
  recebida_em    timestamptz not null default now(),
  estado         text not null default 'recebida' check (estado in ('recebida', 'em_apuracao', 'procedente', 'improcedente', 'arquivada')),
  apurador_id    uuid,
  conclusao      text check (conclusao is null or length(conclusao) <= 10000),
  concluida_em   timestamptz,
  -- o que o denunciante vê quando consulta pelo protocolo (sem expor a apuração inteira).
  retorno        text check (retorno is null or length(retorno) <= 2000),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, protocolo),
  unique (escritorio_id, id),
  check ((estado in ('procedente', 'improcedente', 'arquivada')) = (concluida_em is not null)),
  foreign key (escritorio_id, canal_id) references app.canais_denuncia(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, apurador_id) references app.usuarios(escritorio_id, id) on delete set null
);
create index if not exists denuncias_abertas on app.denuncias (escritorio_id, estado, recebida_em desc);

create table if not exists app.denuncia_passos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  denuncia_id    uuid not null,
  o_que          text not null check (length(trim(o_que)) between 3 and 2000),
  quando         timestamptz not null default now(),
  por            uuid not null default app.usuario_atual(),
  foreign key (escritorio_id, denuncia_id) references app.denuncias(escritorio_id, id) on delete cascade
);

-- 10. Reunião periódica de carteira (400) -------------------------------------------------------
create table if not exists app.reunioes_carteira (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id      uuid not null,
  data_hora      timestamptz not null,
  participantes  text check (participantes is null or length(participantes) <= 2000),
  -- a pauta sai do sistema no momento em que a reunião é criada, e fica guardada como foi.
  pauta          jsonb not null default '{}'::jsonb,
  ata            text check (ata is null or length(ata) <= 20000),
  realizada_em   timestamptz,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade
);

-- O compromisso da ata vira tarefa de verdade: é o que faz a reunião valer a pena.
create table if not exists app.reuniao_compromissos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  reuniao_id     uuid not null,
  o_que          text not null check (length(trim(o_que)) between 3 and 300),
  de_quem        text not null default 'nosso' check (de_quem in ('nosso', 'cliente')),
  prazo          date,
  tarefa_id      uuid,
  concluido_em   timestamptz,
  criado_em      timestamptz not null default now(),
  foreign key (escritorio_id, reuniao_id) references app.reunioes_carteira(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, tarefa_id) references app.tarefas(escritorio_id, id) on delete set null
);

-- 11. Gatilhos, RLS e permissões ----------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['diretrizes_cliente', 'orcamentos_caso', 'config_faturamento', 'sla_cliente',
                           'demandas', 'aprovacoes', 'contrato_versoes', 'contingencia_cliente',
                           'caso_parceiros', 'canais_denuncia', 'denuncias', 'denuncia_passos',
                           'reunioes_carteira', 'reuniao_compromissos'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
  foreach t in array array['diretrizes_cliente', 'orcamentos_caso', 'config_faturamento', 'sla_cliente',
                           'demandas', 'aprovacoes', 'contingencia_cliente', 'caso_parceiros',
                           'denuncias', 'reunioes_carteira'] loop
    execute format('drop trigger if exists %I_atualizado on app.%I', t, t);
    execute format('create trigger %I_atualizado before update on app.%I for each row execute function app.tocar_atualizado_em()', t, t);
  end loop;
  -- O que o cliente manda, o que ele aprova e o que a denúncia apura fica na trilha de auditoria.
  foreach t in array array['diretrizes_cliente', 'orcamentos_caso', 'aprovacoes', 'denuncias', 'caso_parceiros'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

-- A diretriz, o orçamento e o prazo combinado são o contrato com o cliente: a gestão define, todo
-- mundo lê (quem atende precisa saber o que pode).
do $$
declare t text;
begin
  foreach t in array array['diretrizes_cliente', 'sla_cliente', 'contingencia_cliente', 'config_faturamento'] loop
    execute format('drop policy if exists so_gestao on app.%I', t);
    execute format($q$create policy so_gestao on app.%I as restrictive
      using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'))$q$, t);
  end loop;
end $$;

-- Orçamento e rateio com parceiro são dinheiro: só quem vê o financeiro.
drop policy if exists so_financeiro on app.orcamentos_caso;
create policy so_financeiro on app.orcamentos_caso as restrictive
  using (app.pode('financeiro')) with check (app.pode('financeiro'));
drop policy if exists so_financeiro on app.caso_parceiros;
create policy so_financeiro on app.caso_parceiros as restrictive
  using (app.pode('financeiro') or (percentual is null and valor_fixo is null))
  with check (app.pode('financeiro'));

-- Denúncia é o caso mais sensível do sistema: só o sócio administrador e quem está apurando entram.
-- O canal e os passos seguem a denúncia.
drop policy if exists so_apuracao on app.denuncias;
create policy so_apuracao on app.denuncias as restrictive
  using (app.papel_atual() = 'socio_admin' or apurador_id = app.usuario_atual())
  with check (app.papel_atual() = 'socio_admin' or apurador_id = app.usuario_atual());
drop policy if exists so_apuracao on app.denuncia_passos;
create policy so_apuracao on app.denuncia_passos as restrictive
  using (exists (select 1 from app.denuncias d where d.id = denuncia_id))
  with check (exists (select 1 from app.denuncias d where d.id = denuncia_id));
drop policy if exists so_gestao on app.canais_denuncia;
create policy so_gestao on app.canais_denuncia as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador'))
  with check (app.papel_atual() = 'socio_admin');

-- 12. Portal do cliente empresa (389, 390, 394, 395) --------------------------------------------
-- O schema portal era usado só pelo papel da web (sciadv_app). As páginas abertas do canal de
-- denúncia entram pelo papel do sistema, que também precisa de acesso ao schema.
grant usage on schema portal to sciadv_worker;
-- O portal da pessoa física responde "como está o meu caso". O do cliente empresa responde outra
-- coisa: a carteira inteira, o prazo combinado sendo cumprido ou não, o que espera autorização
-- dele, o orçamento aprovado contra o gasto e a contingência no padrão do balanço dele.
--
-- É uma função à parte, e não um campo a mais em portal.dados(), porque a pessoa física não deve
-- nem receber esses blocos: o portal dela continua exatamente como era.
create or replace function portal.empresa(p_hash text) returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  l record;
  v jsonb;
begin
  select * into l from portal.link(p_hash);
  if not found then return null; end if;
  -- Só para cliente pessoa jurídica: no portal da pessoa física isto nem existe.
  if not exists (select 1 from app.pessoas p where p.id = l.pessoa_id and p.tipo = 'juridica') then
    return jsonb_build_object('empresa', false);
  end if;

  select jsonb_build_object(
    'empresa', true,
    -- 390: o prazo combinado, medido. A conta é em horas corridas desde o pedido.
    'prazoCombinado', coalesce((select jsonb_agg(jsonb_build_object(
        'tipo', s.tipo, 'horasResposta', s.horas_resposta, 'horasEntrega', s.horas_entrega,
        'demandas', (select count(*) from app.demandas d where d.pessoa_id = l.pessoa_id and d.tipo = s.tipo),
        'respondidasNoPrazo', (select count(*) from app.demandas d
                                where d.pessoa_id = l.pessoa_id and d.tipo = s.tipo and d.primeira_resposta_em is not null
                                  and d.primeira_resposta_em <= d.criado_em + make_interval(hours => s.horas_resposta)),
        'respondidas', (select count(*) from app.demandas d
                         where d.pessoa_id = l.pessoa_id and d.tipo = s.tipo and d.primeira_resposta_em is not null),
        'entreguesNoPrazo', (select count(*) from app.demandas d
                              where d.pessoa_id = l.pessoa_id and d.tipo = s.tipo and d.entregue_em is not null
                                and s.horas_entrega is not null
                                and d.entregue_em <= d.criado_em + make_interval(hours => s.horas_entrega)),
        'entregues', (select count(*) from app.demandas d
                       where d.pessoa_id = l.pessoa_id and d.tipo = s.tipo and d.entregue_em is not null))
        order by s.tipo)
      from app.sla_cliente s where s.escritorio_id = l.escritorio_id and s.pessoa_id = l.pessoa_id), '[]'::jsonb),
    -- 391: as demandas consultivas, com a fila e o que já foi entregue.
    'demandas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'tipo', d.tipo, 'titulo', d.titulo, 'estado', d.estado, 'prazo', d.prazo,
        'solicitante', d.solicitante, 'criado_em', d.criado_em,
        'primeira_resposta_em', d.primeira_resposta_em, 'entregue_em', d.entregue_em,
        'responsavel', (select u.nome from app.usuarios u where u.id = d.responsavel_id))
        order by d.criado_em desc)
      from (select * from app.demandas d where d.escritorio_id = l.escritorio_id and d.pessoa_id = l.pessoa_id
             order by d.criado_em desc limit 200) d), '[]'::jsonb),
    -- 394: o que espera a palavra do cliente.
    'aprovacoes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'tipo', a.tipo, 'titulo', a.titulo, 'justificativa', a.justificativa,
        'valor', a.valor, 'prazo', a.prazo, 'estado', a.estado, 'pedida_em', a.pedida_em,
        'decidida_em', a.decidida_em, 'resposta', a.resposta,
        'numero_cnj', (select app.cnj_formatar(pr.numero_cnj) from app.processos pr where pr.id = a.processo_id))
        order by (a.estado = 'pendente') desc, a.pedida_em desc)
      from (select * from app.aprovacoes a where a.escritorio_id = l.escritorio_id and a.pessoa_id = l.pessoa_id
             order by a.pedida_em desc limit 200) a), '[]'::jsonb),
    -- 387: o aprovado contra o realizado, em horas.
    'orcamentos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'titulo', o.titulo, 'estado', o.estado,
        'horasPrevistas', o.horas_previstas, 'valorPrevisto', o.valor_previsto, 'avisoPct', o.aviso_pct,
        'aprovado_em', o.aprovado_em,
        'horasFeitas', round(coalesce((select sum(ap.minutos) from app.apontamentos ap
                                        where ap.escritorio_id = l.escritorio_id and ap.minutos is not null
                                          and (ap.processo_id = o.processo_id
                                               or ap.demanda_id in (select d.id from app.demandas d where d.orcamento_caso_id = o.id))), 0) / 60.0, 2),
        'numero_cnj', (select app.cnj_formatar(pr.numero_cnj) from app.processos pr where pr.id = o.processo_id))
        order by o.criado_em desc)
      from app.orcamentos_caso o
       where o.escritorio_id = l.escritorio_id and o.pessoa_id = l.pessoa_id and o.estado <> 'rascunho'), '[]'::jsonb),
    -- 395: a contingência com os rótulos e a regra de provisão do cliente.
    'contingencia', (
      with cfg as (
        select coalesce(cc.mapa_risco, '{"alto": "Provável", "medio": "Possível", "baixo": "Remoto"}'::jsonb) mapa,
               coalesce(cc.provisiona, '{alto}'::text[]) provisiona
          from (select 1) x
          left join app.contingencia_cliente cc
            on cc.escritorio_id = l.escritorio_id and cc.pessoa_id = l.pessoa_id)
      select jsonb_build_object(
        'mapa', (select mapa from cfg),
        'provisiona', (select to_jsonb(provisiona) from cfg),
        'faixas', coalesce((select jsonb_agg(jsonb_build_object(
            'risco', f.risco,
            'rotulo', coalesce((select mapa from cfg) ->> f.risco, f.risco),
            -- @> e não "= any(...)": a subconsulta devolve o array inteiro numa linha, e comparar
            -- texto com array de texto não é operação que exista.
            'provisiona', (select provisiona from cfg) @> array[f.risco],
            'processos', f.n, 'valor', f.valor) order by f.risco)
          from (select coalesce(pr.risco, 'sem classificação') risco, count(*) n, coalesce(sum(pr.valor_provisionado), 0) valor
                  from app.processos pr
                 where pr.id in (select portal.processos_do_cliente(l.escritorio_id, l.pessoa_id))
                   and pr.status <> 'arquivado'
                 group by 1) f), '[]'::jsonb))
    )
  ) into v;
  return v;
end $$;
grant execute on function portal.empresa(text) to sciadv_app, sciadv_worker;

-- O cliente responde a aprovação pelo portal. É escrita vinda de fora: função própria, que só mexe
-- no que é dele e só enquanto está pendente.
create or replace function portal.decidir_aprovacao(p_hash text, p_id uuid, p_aprovar boolean, p_quem text, p_resposta text)
  returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  l record;
  n integer;
begin
  select * into l from portal.link(p_hash);
  if not found then return jsonb_build_object('ok', false, 'erro', 'Link inválido ou vencido.'); end if;
  update app.aprovacoes set
      estado = case when p_aprovar then 'aprovada' else 'recusada' end,
      decidida_em = now(),
      decidida_por = nullif(btrim(coalesce(p_quem, '')), ''),
      resposta = nullif(btrim(coalesce(p_resposta, '')), '')
    where id = p_id and escritorio_id = l.escritorio_id and pessoa_id = l.pessoa_id and estado = 'pendente';
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', false, 'erro', 'Pedido não encontrado ou já decidido.'); end if;
  perform audit.evento(l.escritorio_id, null, 'aprovacao_cliente',
    jsonb_build_object('pessoa_id', l.pessoa_id, 'aprovacao_id', p_id, 'aprovada', p_aprovar));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function portal.decidir_aprovacao(text, uuid, boolean, text, text) to sciadv_app, sciadv_worker;

-- 13. Canal de denúncia, pelo lado de fora (398) ------------------------------------------------
-- Quem denuncia não tem conta e pode ser anônimo. A escrita entra por função própria, que devolve o
-- protocolo — o único jeito de a pessoa acompanhar depois sem se identificar.
create or replace function portal.canal_denuncia(p_hash text) returns jsonb
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select jsonb_build_object(
    'nome', c.nome, 'aceitaAnonima', c.aceita_anonima, 'texto', c.texto_abertura,
    'escritorio', (select e.nome from app.escritorios e where e.id = c.escritorio_id))
    from app.canais_denuncia c where c.token_hash = p_hash and c.ativo;
$$;
grant execute on function portal.canal_denuncia(text) to sciadv_app, sciadv_worker;

create or replace function portal.receber_denuncia(
    p_hash text, p_anonima boolean, p_nome text, p_contato text, p_categoria text, p_relato text)
  returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  c record;
  protocolo text;
begin
  select * into c from app.canais_denuncia x where x.token_hash = p_hash and x.ativo;
  if not found then return jsonb_build_object('ok', false, 'erro', 'Canal não encontrado.'); end if;
  if not p_anonima and nullif(btrim(coalesce(p_nome, '')), '') is null then
    return jsonb_build_object('ok', false, 'erro', 'Informe o nome, ou marque que quer ser anônimo.');
  end if;
  if not c.aceita_anonima and p_anonima then
    return jsonb_build_object('ok', false, 'erro', 'Este canal não aceita denúncia anônima.');
  end if;
  if length(btrim(coalesce(p_relato, ''))) < 20 then
    return jsonb_build_object('ok', false, 'erro', 'Conte o que aconteceu com pelo menos 20 caracteres.');
  end if;
  -- Protocolo curto e não adivinhável. Vem de gen_random_uuid(), que é do próprio PostgreSQL:
  -- gen_random_bytes() exigiria a extensão pgcrypto, que esta instalação não precisa ter.
  protocolo := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into app.denuncias (escritorio_id, canal_id, protocolo, anonima, nome, contato, categoria, relato)
  values (c.escritorio_id, c.id, protocolo, p_anonima,
          case when p_anonima then null else nullif(btrim(p_nome), '') end,
          case when p_anonima then null else nullif(btrim(p_contato), '') end,
          case when p_categoria in ('assedio', 'fraude', 'corrupcao', 'discriminacao', 'seguranca', 'ambiental', 'outro')
               then p_categoria else 'outro' end,
          btrim(p_relato));
  return jsonb_build_object('ok', true, 'protocolo', protocolo);
end $$;
grant execute on function portal.receber_denuncia(text, boolean, text, text, text, text) to sciadv_app, sciadv_worker;

/** O que o denunciante vê quando consulta pelo protocolo: o estado e o retorno, nada da apuração. */
create or replace function portal.acompanhar_denuncia(p_hash text, p_protocolo text) returns jsonb
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  select jsonb_build_object('estado', d.estado, 'recebida_em', d.recebida_em, 'retorno', d.retorno)
    from app.denuncias d join app.canais_denuncia c on c.id = d.canal_id
   where c.token_hash = p_hash and c.ativo and d.protocolo = upper(btrim(p_protocolo));
$$;
grant execute on function portal.acompanhar_denuncia(text, text) to sciadv_app, sciadv_worker;

-- 14. Os eventos novos da auditoria (394, 398) --------------------------------------------------
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado',
                    'portal_acesso', 'portal_documento',
                    'documento_aberto', 'sessao_encerrada', 'login_suspeito', 'passkey_adicionada', 'passkey_removida',
                    'titular_relatorio', 'titular_eliminado', 'guarda_eliminada', 'somente_leitura_recusado',
                    'documento_ia', 'documento_assinado_icp',
                    'processo_aberto', 'quebra_do_vidro', 'cofre_uso', 'documento_descartado', 'codigo_recuperacao_usado',
                    'codigos_recuperacao_gerados', 'auditoria_exportada', 'incidente_registrado',
                    -- Áreas do direito (backlog 361 a 385)
                    'acordo_descumprido', 'cumprimento_aberto', 'lote_para_protocolo', 'triagem_aplicada',
                    -- Cliente empresa (backlog 386 a 400)
                    'aprovacao_cliente') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
  perform audit.conferir_comportamento(p_escritorio, coalesce(app.usuario_atual(), p_usuario), p_acao);
end $$;
