-- 0084_captura_ultima_ok.sql
-- Quando foi a última busca no Diário (DJEN) que deu certo, por OAB e por nome monitorado.
--
-- Até aqui a busca olhava sempre os últimos 7 dias. Com o computador do escritório desligado mais
-- de uma semana (férias, recesso), o que fosse publicado no começo desse período nunca entrava. A
-- busca agora começa de onde a última busca bem-sucedida parou (com folga, e no máximo 60 dias
-- para trás) — e para isso precisa saber quando foi essa busca. ultima_captura_em não serve: ela
-- muda também quando a busca falha.
alter table app.oabs add column if not exists ultima_captura_ok_em timestamptz;
alter table app.nomes_monitorados add column if not exists ultima_captura_ok_em timestamptz;
comment on column app.oabs.ultima_captura_ok_em is 'Última busca no DJEN que deu certo; a próxima começa daí.';
comment on column app.nomes_monitorados.ultima_captura_ok_em is 'Última busca no DJEN que deu certo; a próxima começa daí.';
