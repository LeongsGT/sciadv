-- 0002_tipos_prazo.sql
-- Tipos de prazo globais (escritorio_id nulo). PENDENTE DE VALIDAÇÃO pelo consultor de Legal Ops
-- antes do piloto. Roda como dono das tabelas (migração), fora do contexto de escritório.
-- A política de inserção só aceita linhas do escritório da sessão; por isso a RLS é afrouxada
-- para o dono só durante esta carga e reforçada logo depois.

alter table app.tipos_prazo no force row level security;

insert into app.tipos_prazo (escritorio_id, codigo, nome, quantidade, unidade, area, base_legal, esteira_modelo_codigo) values
  (null, 'contestacao',            'Contestação',                          15, 'dias_uteis', 'civel',       'CPC, art. 335',                         'contestacao'),
  (null, 'replica',                'Réplica',                              15, 'dias_uteis', 'civel',       'CPC, arts. 350 e 351',                  'manifestacao'),
  (null, 'apelacao',               'Apelação',                             15, 'dias_uteis', 'civel',       'CPC, art. 1.003, § 5º',                 'recurso'),
  (null, 'contrarrazoes_apelacao', 'Contrarrazões de apelação',            15, 'dias_uteis', 'civel',       'CPC, art. 1.010, § 1º',                 'contrarrazoes'),
  (null, 'agravo_instrumento',     'Agravo de instrumento',                15, 'dias_uteis', 'civel',       'CPC, art. 1.003, § 5º',                 'recurso'),
  (null, 'recurso_especial',       'Recurso especial',                     15, 'dias_uteis', 'civel',       'CPC, art. 1.003, § 5º',                 'recurso'),
  (null, 'embargos_declaracao',    'Embargos de declaração',                5, 'dias_uteis', 'civel',       'CPC, art. 1.023',                       'embargos_declaracao'),
  (null, 'manifestacao',           'Manifestação (prazo não fixado)',       5, 'dias_uteis', null,          'CPC, art. 218, § 3º',                   'manifestacao'),
  (null, 'pagamento_voluntario',   'Pagamento voluntário (cumprimento)',   15, 'dias_uteis', 'civel',       'CPC, art. 523',                         'manifestacao'),
  (null, 'recurso_inominado',      'Recurso inominado (Juizado)',          10, 'dias_uteis', 'civel',       'Lei 9.099/1995, arts. 12-A e 42',       'recurso'),
  (null, 'recurso_ordinario_trab', 'Recurso ordinário trabalhista',         8, 'dias_uteis', 'trabalhista', 'CLT, arts. 775 e 895',                  'recurso_trabalhista'),
  (null, 'contrarrazoes_ro',       'Contrarrazões ao recurso ordinário',    8, 'dias_uteis', 'trabalhista', 'CLT, arts. 775 e 900',                  'contrarrazoes'),
  (null, 'embargos_declaracao_trab','Embargos de declaração trabalhistas',  5, 'dias_uteis', 'trabalhista', 'CLT, arts. 775 e 897-A',                'embargos_declaracao');

alter table app.tipos_prazo force row level security;
