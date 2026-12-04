-- Volume de um escritório médio (backlog 106 e 107), no escritório de demonstração:
-- 5 mil clientes, 5 mil processos, 50 mil andamentos, 3 mil prazos abertos, 3 mil tarefas,
-- 10 mil lançamentos e 6 mil apontamentos de horas. Só para medições (banco em memória).
do $$
declare
  esc constant uuid := '5c1ad000-0000-4000-8000-000000000001';
  helena constant uuid := '5c1ad000-0000-4000-8000-0000000000a1';
  rafael constant uuid := '5c1ad000-0000-4000-8000-0000000000a2';
  luisa constant uuid := '5c1ad000-0000-4000-8000-0000000000a3';
  areas text[] := array['civel', 'trabalhista', 'previdenciario', 'tributario', 'familia', 'consumidor', 'empresarial'];
  pessoas_ids uuid[];
begin
  perform set_config('sciadv.tenant', esc::text, true);

  create temporary table vol_pessoas on commit drop as
    select gen_random_uuid() id, n from generate_series(1, 5000) n;
  insert into app.pessoas (id, escritorio_id, tipo, nome, eh_cliente, email, criado_por)
    select id, esc, case when n % 5 = 0 then 'juridica' else 'fisica' end::app.tipo_pessoa,
           'Cliente Volume ' || lpad(n::text, 5, '0') || case when n % 5 = 0 then ' Ltda' else ' Silva' end, true,
           'cliente' || n || '@volume.test', helena
      from vol_pessoas;

  create temporary table vol_proc on commit drop as
    select gen_random_uuid() id, n,
           lpad((800000 + n)::text, 7, '0') seq from generate_series(1, 5000) n;
  insert into app.processos (id, escritorio_id, numero_cnj, classe, assunto, area, valor_causa, responsavel_id, criado_por, origem, rito, tipo_caso,
                             monitorado, vinculo, status, orgao_julgador)
    select p.id, esc,
           p.seq || lpad((98 - (((p.seq || '2025' || '8' || '13' || '0024' || '00')::numeric) % 97))::int::text, 2, '0') || '2025' || '8' || '13' || '0024',
           'Procedimento Comum Cível', 'Assunto ' || (p.n % 40), areas[1 + p.n % array_length(areas, 1)]::app.area_direito, (1000 + p.n * 13) % 500000,
           (array[helena, rafael, luisa])[1 + p.n % 3], helena, 'manual', 'comum', 'judicial', false, 'carteira',
           (case when p.n % 10 = 0 then 'arquivado' else 'ativo' end)::app.status_processo, (1 + p.n % 30) || 'ª Vara Cível'
      from vol_proc p;
  insert into app.processo_partes (escritorio_id, processo_id, pessoa_id, nome, polo, eh_cliente)
    select esc, p.id, pe.id, 'Cliente Volume ' || lpad(p.n::text, 5, '0') || case when p.n % 5 = 0 then ' Ltda' else ' Silva' end, 'ativo', true
      from vol_proc p join vol_pessoas pe on pe.n = p.n;
  insert into app.processo_partes (escritorio_id, processo_id, nome, polo, eh_cliente)
    select esc, p.id, 'Empresa Ré ' || (p.n % 300) || ' S.A.', 'passivo', false from vol_proc p;

  insert into app.andamentos (escritorio_id, processo_id, data_hora, descricao, complemento, eh_decisao)
    select esc, p.id, now() - ((p.n % 700) || ' days')::interval - (k || ' days')::interval,
           (array['Juntada de petição', 'Conclusos para despacho', 'Despacho', 'Publicado o despacho', 'Decisão interlocutória',
                  'Remessa ao contador', 'Audiência de conciliação realizada', 'Expedição de mandado', 'Certidão', 'Sentença'])[1 + (p.n + k) % 10],
           case when k % 4 = 0 then 'Complemento do andamento ' || k end, (p.n + k) % 10 in (4, 9)
      from vol_proc p cross join generate_series(1, 10) k;

  insert into app.prazos (escritorio_id, processo_id, descricao, quantidade, unidade, data_inicio_contagem, vencimento_calculado, data_vencimento,
                          memoria_calculo, versao_motor, responsavel_id, criado_por)
    select esc, p.id, 'Manifestação ' || p.n, 15, 'dias_uteis', current_date - 10, current_date + (p.n % 60) - 5, current_date + (p.n % 60) - 5,
           '{"regra": "volume"}', 'volume', (array[helena, rafael, luisa])[1 + p.n % 3], helena
      from vol_proc p where p.n <= 3000;

  insert into app.tarefas (escritorio_id, processo_id, titulo, responsavel_id, status, criado_por, data_interna, concluida_em)
    select esc, p.id, 'Tarefa volume ' || p.n, (array[helena, rafael, luisa])[1 + p.n % 3],
           (array['a_fazer', 'em_elaboracao', 'em_revisao', 'concluida'])[1 + p.n % 4]::app.status_tarefa, helena, now() + ((p.n % 30) || ' days')::interval,
           case when p.n % 4 = 3 then now() - ((p.n % 60) || ' days')::interval end
      from vol_proc p where p.n <= 3000;

  insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, pessoa_id, processo_id, criado_por)
    select esc, 'receita', 'honorarios', 'Honorários volume ' || k, 500 + k % 900, current_date - 200 + k % 400,
           case when k % 3 = 0 then current_date - 200 + k % 400 end, case when k % 3 = 0 then 500 + k % 900 end, case when k % 3 = 0 then 'pix' end,
           pe.id, p.id, helena
      from generate_series(1, 10000) k join vol_proc p on p.n = 1 + k % 5000 join vol_pessoas pe on pe.n = p.n;

  insert into app.apontamentos (escritorio_id, usuario_id, processo_id, descricao, data, minutos, faturavel)
    select esc, (array[helena, rafael, luisa])[1 + k % 3], p.id, 'Atividade volume ' || k, current_date - k % 120, 15 + k % 180, k % 4 <> 0
      from generate_series(1, 6000) k join vol_proc p on p.n = 1 + k % 5000;
end $$;
analyze;
