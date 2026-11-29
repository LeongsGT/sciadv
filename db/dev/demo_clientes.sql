-- demo_clientes.sql
-- Clientes da demonstração com cadastro completo (CPF/CNPJ válidos, contato, endereço)
-- e um atendimento, para a ficha do cliente não aparecer vazia. Dados fictícios.
update app.pessoas set
  documento = '12345678000195', email = 'juridico@horizonte.exemplo', telefone = '3433330000', whatsapp = '34999990001',
  representante = 'Paulo Horizonte (sócio-administrador)', cep = '38010000', logradouro = 'Avenida Leopoldino de Oliveira',
  numero = '1000', bairro = 'Centro', cidade = 'Uberaba', uf = 'MG'
 where id = '5c1ad000-0000-4000-8000-00000000c001';

update app.pessoas set
  email = 'marcos.pereira@exemplo.com', whatsapp = '34988880002', rg = 'MG-12.345.678', nascimento = '1985-04-12',
  nacionalidade = 'brasileira', estado_civil = 'casado(a)', profissao = 'motorista',
  cep = '38020000', logradouro = 'Rua das Flores', numero = '45', bairro = 'Mercês', cidade = 'Uberaba', uf = 'MG'
 where id = '5c1ad000-0000-4000-8000-00000000c002';

update app.pessoas set
  documento = '98765432100', whatsapp = '34977770003', nacionalidade = 'brasileira', estado_civil = 'solteiro(a)',
  profissao = 'professora', cidade = 'Uberaba', uf = 'MG'
 where id = '5c1ad000-0000-4000-8000-00000000c003';

-- Liga as partes cliente dos processos da demonstração ao cadastro (por nome).
update app.processo_partes pp set pessoa_id = pe.id
  from app.pessoas pe
 where pp.pessoa_id is null and pp.eh_cliente and pe.eh_cliente
   and pe.escritorio_id = '5c1ad000-0000-4000-8000-000000000001' and lower(pe.nome) = lower(pp.nome);

insert into app.atendimentos (escritorio_id, pessoa_id, canal, data_hora, resumo, atendido_por)
values ('5c1ad000-0000-4000-8000-000000000001', '5c1ad000-0000-4000-8000-00000000c002', 'whatsapp', now() - interval '2 days',
        'Cliente perguntou sobre o recurso ordinário; explicado que o prazo vence nesta semana.', '5c1ad000-0000-4000-8000-0000000000a1');
