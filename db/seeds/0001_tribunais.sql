-- 0001_tribunais.sql
-- Tribunais pelos dígitos J.TR do número CNJ (Resolução CNJ 65/2008).
-- J: 1 STF, 3 STJ, 4 Justiça Federal, 5 Justiça do Trabalho, 8 Justiça Estadual.
-- A coluna "sistema" fica vazia: preencher após o teste de cobertura dos provedores.

insert into ref.tribunais (sigla, nome, segmento_j, codigo_tr, uf) values
  ('STF', 'Supremo Tribunal Federal', '1', '00', null),
  ('STJ', 'Superior Tribunal de Justiça', '3', '00', null),
  ('TST', 'Tribunal Superior do Trabalho', '5', '00', null),
  -- Justiça Estadual (8.TR)
  ('TJAC', 'Tribunal de Justiça do Acre', '8', '01', 'AC'),
  ('TJAL', 'Tribunal de Justiça de Alagoas', '8', '02', 'AL'),
  ('TJAP', 'Tribunal de Justiça do Amapá', '8', '03', 'AP'),
  ('TJAM', 'Tribunal de Justiça do Amazonas', '8', '04', 'AM'),
  ('TJBA', 'Tribunal de Justiça da Bahia', '8', '05', 'BA'),
  ('TJCE', 'Tribunal de Justiça do Ceará', '8', '06', 'CE'),
  ('TJDFT', 'Tribunal de Justiça do Distrito Federal e dos Territórios', '8', '07', 'DF'),
  ('TJES', 'Tribunal de Justiça do Espírito Santo', '8', '08', 'ES'),
  ('TJGO', 'Tribunal de Justiça de Goiás', '8', '09', 'GO'),
  ('TJMA', 'Tribunal de Justiça do Maranhão', '8', '10', 'MA'),
  ('TJMT', 'Tribunal de Justiça de Mato Grosso', '8', '11', 'MT'),
  ('TJMS', 'Tribunal de Justiça de Mato Grosso do Sul', '8', '12', 'MS'),
  ('TJMG', 'Tribunal de Justiça de Minas Gerais', '8', '13', 'MG'),
  ('TJPA', 'Tribunal de Justiça do Pará', '8', '14', 'PA'),
  ('TJPB', 'Tribunal de Justiça da Paraíba', '8', '15', 'PB'),
  ('TJPR', 'Tribunal de Justiça do Paraná', '8', '16', 'PR'),
  ('TJPE', 'Tribunal de Justiça de Pernambuco', '8', '17', 'PE'),
  ('TJPI', 'Tribunal de Justiça do Piauí', '8', '18', 'PI'),
  ('TJRJ', 'Tribunal de Justiça do Rio de Janeiro', '8', '19', 'RJ'),
  ('TJRN', 'Tribunal de Justiça do Rio Grande do Norte', '8', '20', 'RN'),
  ('TJRS', 'Tribunal de Justiça do Rio Grande do Sul', '8', '21', 'RS'),
  ('TJRO', 'Tribunal de Justiça de Rondônia', '8', '22', 'RO'),
  ('TJRR', 'Tribunal de Justiça de Roraima', '8', '23', 'RR'),
  ('TJSC', 'Tribunal de Justiça de Santa Catarina', '8', '24', 'SC'),
  ('TJSE', 'Tribunal de Justiça de Sergipe', '8', '25', 'SE'),
  ('TJSP', 'Tribunal de Justiça de São Paulo', '8', '26', 'SP'),
  ('TJTO', 'Tribunal de Justiça do Tocantins', '8', '27', 'TO'),
  -- Justiça Federal (4.TR)
  ('TRF1', 'Tribunal Regional Federal da 1ª Região', '4', '01', null),
  ('TRF2', 'Tribunal Regional Federal da 2ª Região', '4', '02', null),
  ('TRF3', 'Tribunal Regional Federal da 3ª Região', '4', '03', null),
  ('TRF4', 'Tribunal Regional Federal da 4ª Região', '4', '04', null),
  ('TRF5', 'Tribunal Regional Federal da 5ª Região', '4', '05', null),
  ('TRF6', 'Tribunal Regional Federal da 6ª Região', '4', '06', 'MG');

-- Justiça do Trabalho (5.TR): TRT1 a TRT24
insert into ref.tribunais (sigla, nome, segmento_j, codigo_tr, uf)
select 'TRT' || n, 'Tribunal Regional do Trabalho da ' || n || 'ª Região', '5', lpad(n::text, 2, '0'), null
  from generate_series(1, 24) n;
