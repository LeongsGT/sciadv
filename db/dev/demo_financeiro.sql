-- demo_financeiro.sql
-- Financeiro do escritório de demonstração (dados fictícios, datas relativas à instalação).
do $$
declare
  e   constant uuid := '5c1ad000-0000-4000-8000-000000000001';
  h   constant uuid := '5c1ad000-0000-4000-8000-0000000000a1';
  hor constant uuid := '5c1ad000-0000-4000-8000-00000000c001';  -- Construtora Horizonte
  mar constant uuid := '5c1ad000-0000-4000-8000-00000000c002';  -- Marcos Pereira
  ct  uuid;
  d   uuid;
  hoje date := current_date;
begin
  insert into app.contratos_honorarios (escritorio_id, pessoa_id, processo_id, tipo, descricao, valor, assinado_em, criado_por)
  values (e, hor, '5c1ad000-0000-4000-8000-00000000f001', 'fixo', 'Honorários contratuais — ação de rescisão', 18000, hoje - 70, h)
  returning id into ct;
  insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento,
                               pessoa_id, processo_id, contrato_id, parcela, parcelas, criado_por) values
    (e, 'receita', 'honorarios', 'Honorários contratuais — ação de rescisão (1/3)', 6000, hoje - 40, hoje - 38, 6000, 'pix', hor, '5c1ad000-0000-4000-8000-00000000f001', ct, 1, 3, h),
    (e, 'receita', 'honorarios', 'Honorários contratuais — ação de rescisão (2/3)', 6000, hoje - 10, null, null, null, hor, '5c1ad000-0000-4000-8000-00000000f001', ct, 2, 3, h),
    (e, 'receita', 'honorarios', 'Honorários contratuais — ação de rescisão (3/3)', 6000, hoje + 20, null, null, null, hor, '5c1ad000-0000-4000-8000-00000000f001', ct, 3, 3, h);

  insert into app.contratos_honorarios (escritorio_id, pessoa_id, processo_id, tipo, descricao, valor, percentual_exito, assinado_em, criado_por)
  values (e, mar, '5c1ad000-0000-4000-8000-00000000f002', 'misto', 'Ação trabalhista — entrada + êxito', 1500, 20, hoje - 60, h)
  returning id into ct;
  insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento,
                               pessoa_id, processo_id, contrato_id, criado_por)
  values (e, 'receita', 'honorarios', 'Ação trabalhista — entrada', 1500, hoje - 58, hoje - 58, 1500, 'transferencia', mar,
          '5c1ad000-0000-4000-8000-00000000f002', ct, h);

  -- Custas pagas pelo escritório e cobradas do cliente.
  insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento,
                               pessoa_id, processo_id, reembolsavel, criado_por)
  values (e, 'despesa', 'custas', 'Preparo do recurso ordinário', 487.32, hoje - 5, hoje - 5, 487.32, 'boleto', mar,
          '5c1ad000-0000-4000-8000-00000000f002', true, h)
  returning id into d;
  insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pessoa_id, processo_id, reembolso_de_id, criado_por)
  values (e, 'receita', 'reembolso', 'Reembolso: Preparo do recurso ordinário', 487.32, hoje + 5, mar, '5c1ad000-0000-4000-8000-00000000f002', d, h);

  -- Despesas fixas do escritório.
  insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, criado_por) values
    (e, 'despesa', 'aluguel', 'Aluguel da sala', 3200, date_trunc('month', hoje)::date + 4, date_trunc('month', hoje)::date + 4, 3200, 'boleto', h),
    (e, 'despesa', 'aluguel', 'Aluguel da sala', 3200, (date_trunc('month', hoje) + interval '1 month')::date + 4, null, null, null, h),
    (e, 'despesa', 'sistemas', 'Certificado digital e sistemas', 389.90, hoje + 3, null, null, null, h);
end $$;
