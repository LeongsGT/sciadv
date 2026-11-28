-- demo_oabs_sem_captura.sql
-- As OABs do escritório de demonstração são fictícias, mas os números podem pertencer a
-- advogados reais. Ficam sem monitoramento para o app não puxar publicações de terceiros
-- do DJEN. Para testar a captura, cadastre a sua própria OAB em Configurações.
update app.oabs set monitorar = false
 where escritorio_id = '5c1ad000-0000-4000-8000-000000000001'
   and numero in ('123456', '234567');
