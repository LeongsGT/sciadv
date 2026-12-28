-- Uma cobrança em aberto por lançamento. A conferência de "já tem cobrança" acontecia antes dos
-- pedidos ao Asaas, fora da transação: dois cliques (ou uma nova tentativa depois de demora do
-- Asaas) criavam dois boletos para o mesmo cliente. Com o índice, o segundo registro falha e a
-- cobrança repetida é cancelada no Asaas na hora.
-- Banco que já tem duplicadas não trava a atualização: o índice fica para depois e o aviso diz qual.
do $$
begin
  create unique index if not exists cobrancas_uma_aberta on app.cobrancas (lancamento_id) where status in ('pendente', 'vencida');
exception when unique_violation then
  raise notice 'Há lançamentos com mais de uma cobrança em aberto; o índice cobrancas_uma_aberta não foi criado.';
end $$;
