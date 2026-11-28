-- 0002_referencia.sql
-- Dados de referência globais: tribunais, comarcas e calendário forense.
-- Mantidos pela equipe SciAdv; leitura liberada para a API, escrita só por migração/admin interno.

create table ref.tribunais (
  id            smallint generated always as identity primary key,
  sigla         text not null unique,                 -- TJSP, TRT3, TRF1
  nome          text not null,
  segmento_j    char(1) not null check (segmento_j between '1' and '9'),  -- dígito J do número CNJ
  codigo_tr     char(2) not null,                     -- dígitos TR do número CNJ
  uf            app.uf,                               -- nulo para tribunais com jurisdição em várias UFs
  sistema       text,                                 -- pje, esaj, eproc, projudi... (informativo)
  unique (segmento_j, codigo_tr)
);
comment on table ref.tribunais is 'Tribunais identificados pelos dígitos J.TR do número CNJ.';

create table ref.comarcas (
  id            integer generated always as identity primary key,
  tribunal_id   smallint not null references ref.tribunais(id),
  nome          text not null,
  uf            app.uf not null,
  codigo_ibge   integer,                              -- município sede
  unique (tribunal_id, nome)
);

-- Órgãos julgadores (OOOO do número CNJ) mapeados para comarca, preenchidos conforme a captura revela.
create table ref.orgaos (
  tribunal_id   smallint not null references ref.tribunais(id),
  codigo_oooo   char(4) not null,
  comarca_id    integer references ref.comarcas(id),
  nome          text,
  primary key (tribunal_id, codigo_oooo)
);

-- ---------------------------------------------------------------------------
-- Calendário forense
-- Cada evento tem uma abrangência (nacional, estadual, tribunal ou comarca) e um efeito sobre prazos.
--   dia_nao_util             feriado ou dia sem expediente: não conta em prazo de dias úteis
--   suspensao_prazos         prazos param de correr (ex.: recesso de 20/12 a 20/01, CPC art. 220)
--   indisponibilidade_sistema sistema fora do ar: se for o último dia do prazo, prorroga para o próximo dia útil
-- ---------------------------------------------------------------------------

create type ref.nivel_abrangencia as enum ('nacional', 'estadual', 'tribunal', 'comarca');
create type ref.efeito_calendario as enum ('dia_nao_util', 'suspensao_prazos', 'indisponibilidade_sistema');

create table ref.calendario_eventos (
  id              bigint generated always as identity primary key,
  descricao       text not null,                      -- "Tiradentes", "Recesso forense", "Portaria 123/2026 TJMG"
  efeito          ref.efeito_calendario not null,
  data_inicio     date not null,
  data_fim        date not null,
  nivel           ref.nivel_abrangencia not null,
  uf              app.uf,
  tribunal_id     smallint references ref.tribunais(id),
  comarca_id      integer references ref.comarcas(id),
  fonte_url       text,                               -- link da lei, portaria ou ato
  fonte_descricao text,
  verificado_por  text,                               -- responsável de Legal Ops que conferiu
  verificado_em   timestamptz,
  criado_em       timestamptz not null default now(),
  check (data_fim >= data_inicio),
  check (
    (nivel = 'nacional' and uf is null and tribunal_id is null and comarca_id is null) or
    (nivel = 'estadual' and uf is not null and tribunal_id is null and comarca_id is null) or
    (nivel = 'tribunal' and tribunal_id is not null and comarca_id is null) or
    (nivel = 'comarca'  and tribunal_id is not null and comarca_id is not null)
  )
);
comment on column ref.calendario_eventos.verificado_em is
  'Eventos sem verificação não devem ser usados em produção sem revisão de Legal Ops.';

create index calendario_eventos_periodo on ref.calendario_eventos (data_inicio, data_fim);
create index calendario_eventos_tribunal on ref.calendario_eventos (tribunal_id) where tribunal_id is not null;

-- Eventos aplicáveis a um processo de determinado tribunal/comarca num intervalo.
-- O motor de prazos (na aplicação) usa esta função para montar o calendário e
-- grava o resultado na memória de cálculo do prazo.
create or replace function ref.eventos_aplicaveis(p_tribunal_id smallint, p_comarca_id integer,
                                                  p_de date, p_ate date)
  returns setof ref.calendario_eventos
  language sql stable
as $$
  select e.*
    from ref.calendario_eventos e
   where e.data_inicio <= p_ate
     and e.data_fim    >= p_de
     and (   e.nivel = 'nacional'
          or (e.nivel = 'estadual' and e.uf = (select t.uf from ref.tribunais t where t.id = p_tribunal_id))
          or (e.nivel = 'tribunal' and e.tribunal_id = p_tribunal_id)
          or (e.nivel = 'comarca'  and e.comarca_id  = p_comarca_id))
   order by e.data_inicio
$$;
