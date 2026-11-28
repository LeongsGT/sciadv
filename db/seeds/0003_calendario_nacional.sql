-- 0003_calendario_nacional.sql
-- Feriados nacionais e recesso forense de 2026 e 2027.
-- verificado_por fica nulo: Legal Ops confere e preenche antes do piloto.
-- Feriados estaduais, municipais, Carnaval e Corpus Christi variam por tribunal e entram
-- depois, por tribunal/comarca, a partir das portarias de cada um.

insert into ref.calendario_eventos (descricao, efeito, data_inicio, data_fim, nivel, fonte_descricao) values
  ('Confraternização Universal',  'dia_nao_util', '2026-01-01', '2026-01-01', 'nacional', 'Lei 662/1949'),
  ('Sexta-feira Santa',           'dia_nao_util', '2026-04-03', '2026-04-03', 'nacional', 'Lei 5.010/1966, art. 62 (Justiça Federal); conferir por tribunal'),
  ('Tiradentes',                  'dia_nao_util', '2026-04-21', '2026-04-21', 'nacional', 'Lei 662/1949'),
  ('Dia do Trabalho',             'dia_nao_util', '2026-05-01', '2026-05-01', 'nacional', 'Lei 662/1949'),
  ('Independência do Brasil',     'dia_nao_util', '2026-09-07', '2026-09-07', 'nacional', 'Lei 662/1949'),
  ('Nossa Senhora Aparecida',     'dia_nao_util', '2026-10-12', '2026-10-12', 'nacional', 'Lei 6.802/1980'),
  ('Finados',                     'dia_nao_util', '2026-11-02', '2026-11-02', 'nacional', 'Lei 662/1949'),
  ('Proclamação da República',    'dia_nao_util', '2026-11-15', '2026-11-15', 'nacional', 'Lei 662/1949'),
  ('Dia Nacional de Zumbi e da Consciência Negra', 'dia_nao_util', '2026-11-20', '2026-11-20', 'nacional', 'Lei 14.759/2023'),
  ('Natal',                       'dia_nao_util', '2026-12-25', '2026-12-25', 'nacional', 'Lei 662/1949'),

  ('Confraternização Universal',  'dia_nao_util', '2027-01-01', '2027-01-01', 'nacional', 'Lei 662/1949'),
  ('Sexta-feira Santa',           'dia_nao_util', '2027-03-26', '2027-03-26', 'nacional', 'Lei 5.010/1966, art. 62 (Justiça Federal); conferir por tribunal'),
  ('Tiradentes',                  'dia_nao_util', '2027-04-21', '2027-04-21', 'nacional', 'Lei 662/1949'),
  ('Dia do Trabalho',             'dia_nao_util', '2027-05-01', '2027-05-01', 'nacional', 'Lei 662/1949'),
  ('Independência do Brasil',     'dia_nao_util', '2027-09-07', '2027-09-07', 'nacional', 'Lei 662/1949'),
  ('Nossa Senhora Aparecida',     'dia_nao_util', '2027-10-12', '2027-10-12', 'nacional', 'Lei 6.802/1980'),
  ('Finados',                     'dia_nao_util', '2027-11-02', '2027-11-02', 'nacional', 'Lei 662/1949'),
  ('Proclamação da República',    'dia_nao_util', '2027-11-15', '2027-11-15', 'nacional', 'Lei 662/1949'),
  ('Dia Nacional de Zumbi e da Consciência Negra', 'dia_nao_util', '2027-11-20', '2027-11-20', 'nacional', 'Lei 14.759/2023'),
  ('Natal',                       'dia_nao_util', '2027-12-25', '2027-12-25', 'nacional', 'Lei 662/1949'),

  ('Recesso forense: suspensão de prazos', 'suspensao_prazos', '2025-12-20', '2026-01-20', 'nacional', 'CPC, art. 220'),
  ('Recesso forense: suspensão de prazos', 'suspensao_prazos', '2026-12-20', '2027-01-20', 'nacional', 'CPC, art. 220'),
  ('Recesso forense: suspensão de prazos', 'suspensao_prazos', '2027-12-20', '2028-01-20', 'nacional', 'CPC, art. 220');
