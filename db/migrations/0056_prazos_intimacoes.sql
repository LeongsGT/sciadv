-- Prazos e intimações, terceira rodada (backlog 231 a 240).

-- 231: feriados forenses da Justiça Federal (Lei 5.010/1966, art. 62). Datas fixas sem UF: o
-- escritório importa para o tribunal (TRF) ou para todos. Os móveis (Carnaval, Semana Santa) já
-- estão no catálogo; o recesso de 20/12 a 6/1 fica dentro da suspensão do CPC, art. 220.
do $$
declare r record;
begin
  for r in select conname from pg_constraint where conrelid = 'ref.feriados_catalogo'::regclass and contype = 'c' loop
    execute format('alter table ref.feriados_catalogo drop constraint %I', r.conname);
  end loop;
end $$;
alter table ref.feriados_catalogo
  add constraint feriados_catalogo_abrangencia check (abrangencia in ('estadual', 'municipal', 'movel', 'forense')),
  add constraint feriados_catalogo_movel check ((abrangencia = 'movel') = (regra is not null)),
  add constraint feriados_catalogo_fixo check (abrangencia = 'movel' or (dia is not null and mes is not null)),
  add constraint feriados_catalogo_uf check (abrangencia not in ('estadual', 'municipal') or uf is not null),
  add constraint feriados_catalogo_municipio check ((abrangencia = 'municipal') = (municipio is not null)),
  add constraint feriados_catalogo_dia check (dia is null or dia between 1 and 31),
  add constraint feriados_catalogo_mes check (mes is null or mes between 1 and 12),
  add constraint feriados_catalogo_regra check (regra is null or regra in ('carnaval_segunda', 'carnaval_terca', 'quarta_santa', 'quinta_santa', 'corpus_christi'));

insert into ref.feriados_catalogo (abrangencia, dia, mes, descricao, fonte)
select 'forense', v.dia, v.mes, v.descricao, v.fonte
  from (values
    (11, 8, 'Justiça Federal: 11 de agosto', 'Lei 5.010/1966, art. 62, IV'),
    (1, 11, 'Justiça Federal: Todos os Santos (1º de novembro)', 'Lei 5.010/1966, art. 62, V'),
    (8, 12, 'Justiça Federal: Dia da Justiça (8 de dezembro)', 'Lei 5.010/1966, art. 62, VI')
  ) v(dia, mes, descricao, fonte)
 where not exists (select 1 from ref.feriados_catalogo f where f.abrangencia = 'forense' and f.dia = v.dia and f.mes = v.mes);

-- 231: calendário nacional de qualquer ano (feriados nacionais, Sexta-feira Santa e o recesso do
-- CPC). A rotina garante sempre o ano seguinte; o escritório revisa uma vez por ano.
create or replace function app.gerar_calendario_nacional(p_ano integer) returns integer
  language plpgsql security definer
  set search_path = pg_catalog, app, ref
as $$
declare
  a int := p_ano % 19; b int := p_ano / 100; c int := p_ano % 100; d int := b / 4; e int := b % 4;
  f int := (b + 8) / 25; g int := (b - f + 1) / 3; h int := (19 * a + b - d - g + 15) % 30;
  i int := c / 4; k int := c % 4; l int := (32 + 2 * e + 2 * i - h - k) % 7; m int := (a + 11 * h + 22 * l) / 451;
  pascoa date := make_date(p_ano, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
  n integer := 0;
  v record;
begin
  if p_ano < 2000 or p_ano > 2200 then raise exception 'Ano fora do intervalo' using errcode = '22023'; end if;
  for v in
    select * from (values
      ('Confraternização Universal', 'dia_nao_util', make_date(p_ano, 1, 1), make_date(p_ano, 1, 1), 'Lei 662/1949'),
      ('Sexta-feira Santa', 'dia_nao_util', pascoa - 2, pascoa - 2, 'Lei 5.010/1966, art. 62 (Justiça Federal); conferir por tribunal'),
      ('Tiradentes', 'dia_nao_util', make_date(p_ano, 4, 21), make_date(p_ano, 4, 21), 'Lei 662/1949'),
      ('Dia do Trabalho', 'dia_nao_util', make_date(p_ano, 5, 1), make_date(p_ano, 5, 1), 'Lei 662/1949'),
      ('Independência do Brasil', 'dia_nao_util', make_date(p_ano, 9, 7), make_date(p_ano, 9, 7), 'Lei 662/1949'),
      ('Nossa Senhora Aparecida', 'dia_nao_util', make_date(p_ano, 10, 12), make_date(p_ano, 10, 12), 'Lei 6.802/1980'),
      ('Finados', 'dia_nao_util', make_date(p_ano, 11, 2), make_date(p_ano, 11, 2), 'Lei 662/1949'),
      ('Proclamação da República', 'dia_nao_util', make_date(p_ano, 11, 15), make_date(p_ano, 11, 15), 'Lei 662/1949'),
      ('Dia Nacional de Zumbi e da Consciência Negra', 'dia_nao_util', make_date(p_ano, 11, 20), make_date(p_ano, 11, 20), 'Lei 14.759/2023'),
      ('Natal', 'dia_nao_util', make_date(p_ano, 12, 25), make_date(p_ano, 12, 25), 'Lei 662/1949'),
      ('Recesso forense: suspensão de prazos', 'suspensao_prazos', make_date(p_ano, 12, 20), make_date(p_ano + 1, 1, 20), 'CPC, art. 220')
    ) x(descricao, efeito, inicio, fim, fonte)
  loop
    if not exists (select 1 from ref.calendario_eventos ce where ce.nivel = 'nacional' and ce.descricao = v.descricao and ce.data_inicio = v.inicio) then
      insert into ref.calendario_eventos (descricao, efeito, data_inicio, data_fim, nivel, fonte_descricao)
      values (v.descricao, v.efeito::ref.efeito_calendario, v.inicio, v.fim, 'nacional', v.fonte || ' (gerado pelo SciAdv: confira)');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function app.gerar_calendario_nacional(integer) from public;
grant execute on function app.gerar_calendario_nacional(integer) to sciadv_worker;

-- 231: revisão anual do calendário pelo escritório (quem conferiu o ano e quando).
create table if not exists app.calendario_revisoes (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  ano            smallint not null check (ano between 2000 and 2200),
  conferido_por  uuid not null default app.usuario_atual(),
  conferido_em   timestamptz not null default now(),
  observacao     text check (observacao is null or length(observacao) <= 1000),
  primary key (escritorio_id, ano),
  foreign key (escritorio_id, conferido_por) references app.usuarios(escritorio_id, id)
);
alter table app.calendario_revisoes enable row level security;
alter table app.calendario_revisoes force row level security;
drop policy if exists isolamento_escritorio on app.calendario_revisoes;
create policy isolamento_escritorio on app.calendario_revisoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update, delete on app.calendario_revisoes to sciadv_app;
grant select on app.calendario_revisoes to sciadv_worker;

-- 233: prescrição e decadência, com marco inicial, interrupção e suspensões.
create table if not exists app.prescricoes (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  processo_id     uuid,
  pessoa_id       uuid,
  natureza        text not null check (natureza in ('prescricao', 'decadencia')),
  descricao       text not null check (length(descricao) between 3 and 300),
  fundamento      text check (fundamento is null or length(fundamento) <= 300),
  marco_inicial   date not null,
  anos            smallint not null default 0 check (anos between 0 and 100),
  meses           smallint not null default 0 check (meses between 0 and 1200),
  dias            integer not null default 0 check (dias between 0 and 36600),
  interrupcao     date,
  suspensoes      jsonb not null default '[]',
  vencimento      date not null,
  memoria         jsonb not null,
  responsavel_id  uuid not null,
  status          text not null default 'aberta' check (status in ('aberta', 'resolvida')),
  resolvida_em    timestamptz,
  resolucao       text check (resolucao is null or length(resolucao) <= 500),
  criado_por      uuid not null default app.usuario_atual(),
  criado_em       timestamptz not null default now(),
  check (anos + meses + dias > 0),
  check (processo_id is not null or pessoa_id is not null),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id),
  foreign key (escritorio_id, responsavel_id) references app.usuarios(escritorio_id, id)
);
create index if not exists prescricoes_vencimento on app.prescricoes (escritorio_id, vencimento) where status = 'aberta';
alter table app.prescricoes enable row level security;
alter table app.prescricoes force row level security;
drop policy if exists isolamento_escritorio on app.prescricoes;
create policy isolamento_escritorio on app.prescricoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Processo sigiloso: só quem enxerga o processo.
drop policy if exists sigilo_interno on app.prescricoes;
create policy sigilo_interno on app.prescricoes as restrictive
  using (processo_id is null or exists (select 1 from app.processos p where p.id = processo_id));
grant select, insert, update, delete on app.prescricoes to sciadv_app;
grant select on app.prescricoes to sciadv_worker;
drop trigger if exists auditar on app.prescricoes;
create trigger auditar after insert or update or delete on app.prescricoes for each row execute function audit.registrar();

-- 234: o sócio ou quem cadastrou pode exigir a conferência dupla num prazo específico.
-- (a coluna conferencias_exigidas já existe, backlog 142)

-- 235: a sugestão da leitura automática que existia quando o prazo foi criado da intimação.
alter table app.prazos
  add column if not exists sugestao jsonb,
  add column if not exists sugestao_resultado text check (sugestao_resultado is null or sugestao_resultado in ('seguida', 'corrigida'));

-- 237: intimação enviada ao portal do tribunal (PJe, eproc, e-SAJ): ciência na consulta ou em 10 dias.
alter table app.intimacoes drop constraint if exists intimacoes_origem_check;
alter table app.intimacoes add constraint intimacoes_origem_check check (origem in ('djen', 'diario', 'email', 'manual', 'portal'));
alter table app.intimacoes
  add column if not exists portal_envio date,
  add column if not exists portal_consulta date,
  add column if not exists portal_sistema text check (portal_sistema is null or length(portal_sistema) <= 40);
create index if not exists intimacoes_portal on app.intimacoes (escritorio_id, portal_envio) where origem = 'portal' and status in ('pendente', 'verificar');

-- 239: lembrete de audiência e perícia para o cliente e as testemunhas (opcional, por e-mail).
alter table app.escritorios add column if not exists lembrete_cliente_dias smallint check (lembrete_cliente_dias is null or lembrete_cliente_dias between 1 and 15);
create table if not exists app.lembretes_evento (
  escritorio_id uuid not null references app.escritorios(id),
  evento_id     uuid not null,
  pessoa_id     uuid not null,
  papel         text not null check (papel in ('cliente', 'testemunha', 'perito')),
  enviado_em    timestamptz not null default now(),
  erro          text,
  primary key (evento_id, pessoa_id)
);
alter table app.lembretes_evento enable row level security;
alter table app.lembretes_evento force row level security;
drop policy if exists isolamento_escritorio on app.lembretes_evento;
create policy isolamento_escritorio on app.lembretes_evento using (escritorio_id = app.tenant_atual());
grant select on app.lembretes_evento to sciadv_app;
grant select, insert, update on app.lembretes_evento to sciadv_worker;
