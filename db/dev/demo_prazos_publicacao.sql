-- demo_prazos_publicacao.sql
-- Os prazos da demonstração (demo.sql) foram criados sem a data de publicação, que todo
-- prazo cadastrado pelo app tem. Preenche com o dia útil anterior ao início da contagem
-- (assim o recálculo reproduz o mesmo vencimento, salvo feriado novo no período).
update app.prazos
   set data_publicacao = case extract(isodow from data_inicio_contagem)::int
                           when 1 then data_inicio_contagem - 3   -- segunda: publicação na sexta
                           else data_inicio_contagem - 1 end
 where escritorio_id = '5c1ad000-0000-4000-8000-000000000001'
   and data_publicacao is null and data_disponibilizacao is null;
