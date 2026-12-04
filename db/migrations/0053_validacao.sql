-- Validação em uso real (backlog 101 a 110).

-- 110: sugestões e problemas enviados de dentro do app, com o diagnóstico se a pessoa quiser.
create table if not exists app.sugestoes (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  usuario_id      uuid not null default app.usuario_atual(),
  tipo            text not null check (tipo in ('sugestao', 'problema', 'elogio')),
  texto           text not null check (length(texto) between 5 and 5000),
  tela            text check (tela is null or length(tela) <= 300),
  diagnostico     jsonb,                                   -- só com o consentimento de quem enviou
  encaminhada_em  timestamptz,                             -- enviada ao suporte (se configurado)
  erro_envio      text,
  resolvida_em    timestamptz,
  criado_em       timestamptz not null default now(),
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id)
);
alter table app.sugestoes enable row level security;
alter table app.sugestoes force row level security;
drop policy if exists isolamento_escritorio on app.sugestoes;
create policy isolamento_escritorio on app.sugestoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Cada um vê as próprias; o sócio vê todas.
drop policy if exists autor_ou_socio on app.sugestoes;
create policy autor_ou_socio on app.sugestoes as restrictive
  using (usuario_id = app.usuario_atual() or app.papel_atual() = 'socio_admin')
  with check (usuario_id = app.usuario_atual() or app.papel_atual() = 'socio_admin');
grant select, insert, update on app.sugestoes to sciadv_app;

-- 106: índices que a medição com volume de escritório médio mostrou faltando (5 mil processos,
-- 10 mil lançamentos): a lista do financeiro procurava repasses e itens do extrato linha a linha.
create index if not exists repasses_pagamento on app.repasses (pagamento_id) where pagamento_id is not null;
create index if not exists extrato_lancamento on app.extrato_itens (lancamento_id) where lancamento_id is not null;

-- 104: conferência diária da captura. O dia anterior é consultado de novo no DJEN (por OAB) e no
-- DataJud (uma amostra de processos) e comparado com o que o SciAdv guardou.
create table if not exists app.conferencias_captura (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null references app.escritorios(id),
  dia            date not null,
  fonte          text not null check (fonte in ('djen', 'datajud')),
  alvo           text not null,
  esperado       integer not null default 0,
  encontrado     integer not null default 0,
  faltando       jsonb not null default '[]',
  erro           text,
  verificado_em  timestamptz not null default now(),
  unique (escritorio_id, dia, fonte, alvo)
);
alter table app.conferencias_captura enable row level security;
alter table app.conferencias_captura force row level security;
drop policy if exists isolamento_escritorio on app.conferencias_captura;
create policy isolamento_escritorio on app.conferencias_captura
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select on app.conferencias_captura to sciadv_app;
grant select, insert, update, delete on app.conferencias_captura to sciadv_worker;
