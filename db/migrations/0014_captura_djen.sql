-- 0014_captura_djen.sql
-- Controle da captura de publicações do DJEN (Comunica PJe) por OAB.

alter table app.oabs
  add column if not exists ultima_captura_em timestamptz,
  add column if not exists ultima_captura_resultado text;

comment on column app.oabs.ultima_captura_em is
  'Última busca no DJEN para esta OAB (manual ou automática). A automática roda a cada 6 horas.';
