-- Contas de demonstração (fictícias) com os termos da versão 2026-12 já aceitos (backlog 207),
-- para a demonstração e os testes de navegador abrirem direto nas telas.
insert into app.termos_aceites (usuario_id, escritorio_id, versao)
select id, escritorio_id, '2026-12' from app.usuarios
 where escritorio_id = '5c1ad000-0000-4000-8000-000000000001'
on conflict do nothing;
