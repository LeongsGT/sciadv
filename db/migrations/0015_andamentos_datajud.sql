-- 0015_andamentos_datajud.sql
-- Controle da consulta de andamentos na API pública do DataJud (CNJ) por processo.

alter table app.processos
  add column if not exists andamentos_consultados_em timestamptz,
  add column if not exists andamentos_resultado text;

comment on column app.processos.andamentos_consultados_em is
  'Última consulta ao DataJud (manual ou automática). A automática roda a cada 12 horas para processos ativos e monitorados.';
