-- 0073_jurimetria.sql
-- Jurimetria e inteligência de dados (backlog 435 a 439 e 446).
-- Guarda a data de distribuição real (dataAjuizamento) vinda do DataJud em app.processos, para que
-- as medições de tempo não precisem confundir data de cadastro no SciAdv com data de distribuição.

alter table app.processos
  add column if not exists data_ajuizamento date;

create index if not exists processos_jurimetria
  on app.processos (escritorio_id, orgao_julgador, classe)
  where excluido_em is null;
