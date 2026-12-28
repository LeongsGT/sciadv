-- demo.sql
-- Escritório de demonstração para desenvolvimento local. NUNCA rodar em produção.
-- As datas são relativas a current_date, para o Cockpit sempre ter o que mostrar.
--
-- Escritório: 5c1ad000-0000-4000-8000-000000000001
-- Usuários:   ...0a1 Helena (sócia)   ...0a2 Rafael (coordenador)
--             ...0a3 Luísa (associada) ...0a4 Pedro (estagiário)

-- Roda como superusuário (sem RLS): toda consulta filtra por app.tenant_atual().

-- Número CNJ com dígito verificador calculado.
create function pg_temp.cnj(seq int, j text, tr text, orgao text) returns text language sql as $$
  select lpad(seq::text, 7, '0')
      || lpad((98 - mod((lpad(seq::text, 7, '0') || '2026' || j || tr || orgao || '00')::numeric, 97))::text, 2, '0')
      || '2026' || j || tr || orgao
$$;

-- Dia de expediente: nem fim de semana, nem feriado nacional do calendário (seeds/0003).
create function pg_temp.expediente(d date) returns boolean language sql as $$
  select extract(isodow from d) < 6
     and not exists (select 1 from ref.calendario_eventos ce
                      where ce.nivel = 'nacional' and ce.efeito = 'dia_nao_util' and d between ce.data_inicio and ce.data_fim)
$$;

-- Vencimento da demo: n dias de expediente depois de hoje, sem contar o recesso. A demo somava
-- dias corridos e marcava prazo fatal em 01/01 e revisão no Natal; quem abria o SciAdv pela
-- primeira vez concluía que ele calcula prazo errado. Prazo de verdade não corre durante a
-- suspensão do CPC, art. 220.
create function pg_temp.uteis_adiante(d date, n int) returns date language plpgsql as $$
begin
  while n > 0 loop
    d := d + 1;
    if pg_temp.expediente(d) and not exists (
         select 1 from ref.calendario_eventos ce
          where ce.nivel = 'nacional' and ce.efeito = 'suspensao_prazos' and d between ce.data_inicio and ce.data_fim)
    then n := n - 1; end if;
  end loop;
  return d;
end $$;

-- Volta n dias de expediente (marcos internos da demo: minuta, revisão, protocolo).
create function pg_temp.menos_uteis(d date, n int) returns date language plpgsql as $$
begin
  while n > 0 loop
    d := d - 1;
    if pg_temp.expediente(d) then n := n - 1; end if;
  end loop;
  return d;
end $$;

select set_config('app.tenant_id', '5c1ad000-0000-4000-8000-000000000001', false),
       set_config('app.user_id',   '5c1ad000-0000-4000-8000-0000000000a1', false);

insert into app.escritorios (id, nome, plano) values
  ('5c1ad000-0000-4000-8000-000000000001', 'Andrade & Lima Advogados (demonstração)', 'piloto');

insert into app.usuarios (id, nome, email, papel, telefone_whatsapp) values
  ('5c1ad000-0000-4000-8000-0000000000a1', 'Helena Andrade', 'helena@demo.sciadv.test', 'socio_admin', '+5531999990001'),
  ('5c1ad000-0000-4000-8000-0000000000a2', 'Rafael Costa',   'rafael@demo.sciadv.test', 'coordenador', '+5531999990002'),
  ('5c1ad000-0000-4000-8000-0000000000a3', 'Luísa Martins',  'luisa@demo.sciadv.test',  'associado',   '+5531999990003'),
  ('5c1ad000-0000-4000-8000-0000000000a4', 'Pedro Souza',    'pedro@demo.sciadv.test',  'estagiario',  null);

select app.semear_escritorio();

insert into app.oabs (numero, uf, nome_advogado, usuario_id, importacao_status) values
  ('123456', 'MG', 'Helena Andrade', '5c1ad000-0000-4000-8000-0000000000a1', 'concluida'),
  ('234567', 'MG', 'Luísa Martins',  '5c1ad000-0000-4000-8000-0000000000a3', 'concluida');

insert into app.pessoas (id, tipo, nome, documento, eh_cliente) values
  ('5c1ad000-0000-4000-8000-00000000c001', 'juridica', 'Construtora Horizonte Ltda.', '12345678000190', true),
  ('5c1ad000-0000-4000-8000-00000000c002', 'fisica',   'Marcos Pereira',              '12345678909',    true),
  ('5c1ad000-0000-4000-8000-00000000c003', 'fisica',   'Ana Clara Ribeiro',           null,             true);

insert into app.processos (id, numero_cnj, tribunal_id, classe, assunto, area, fase, valor_causa,
                           responsavel_id, origem, criado_por, tags)
select v.id::uuid, pg_temp.cnj(v.seq, v.j, v.tr, v.orgao), t.id, v.classe, v.assunto, v.area::app.area_direito,
       v.fase, v.valor, v.resp::uuid, 'oab', '5c1ad000-0000-4000-8000-0000000000a1', v.tags
  from (values
    ('5c1ad000-0000-4000-8000-00000000f001', 1042, '8', '13', '0024', 'TJMG', 'Procedimento Comum Cível', 'Rescisão contratual', 'civel', 'conhecimento', 480000.00, '5c1ad000-0000-4000-8000-0000000000a3', array['empresarial']),
    ('5c1ad000-0000-4000-8000-00000000f002', 2213, '5', '03', '0112', 'TRT3', 'Ação Trabalhista - Rito Ordinário', 'Horas extras', 'trabalhista', 'recursal', 95000.00, '5c1ad000-0000-4000-8000-0000000000a1', array['trabalhista']),
    ('5c1ad000-0000-4000-8000-00000000f003', 3378, '8', '13', '0702', 'TJMG', 'Procedimento do Juizado Especial Cível', 'Indenização por dano moral', 'consumidor', 'conhecimento', 18000.00, '5c1ad000-0000-4000-8000-0000000000a3', array['juizado']),
    ('5c1ad000-0000-4000-8000-00000000f004', 4501, '8', '13', '0024', 'TJMG', 'Cumprimento de Sentença', 'Honorários', 'civel', 'execução', 32000.00, '5c1ad000-0000-4000-8000-0000000000a2', array[]::text[])
  ) v(id, seq, j, tr, orgao, sigla, classe, assunto, area, fase, valor, resp, tags)
  join ref.tribunais t on t.sigla = v.sigla;

insert into app.processo_partes (processo_id, pessoa_id, nome, polo, eh_cliente) values
  ('5c1ad000-0000-4000-8000-00000000f001', '5c1ad000-0000-4000-8000-00000000c001', 'Construtora Horizonte Ltda.', 'ativo', true),
  ('5c1ad000-0000-4000-8000-00000000f001', null, 'Incorporadora Vale Verde S.A.', 'passivo', false),
  ('5c1ad000-0000-4000-8000-00000000f002', '5c1ad000-0000-4000-8000-00000000c002', 'Marcos Pereira', 'ativo', true),
  ('5c1ad000-0000-4000-8000-00000000f002', null, 'Transportes Rápido Ltda.', 'passivo', false),
  ('5c1ad000-0000-4000-8000-00000000f003', '5c1ad000-0000-4000-8000-00000000c003', 'Ana Clara Ribeiro', 'ativo', true),
  ('5c1ad000-0000-4000-8000-00000000f003', null, 'Banco Exemplo S.A.', 'passivo', false),
  ('5c1ad000-0000-4000-8000-00000000f004', '5c1ad000-0000-4000-8000-00000000c001', 'Construtora Horizonte Ltda.', 'ativo', true);

-- Prazos abertos (datas aproximadas; em produção vêm do motor de prazos)
insert into app.prazos (id, processo_id, tipo_prazo_id, descricao, quantidade, unidade,
                        data_inicio_contagem, vencimento_calculado, data_vencimento,
                        memoria_calculo, versao_motor, responsavel_id, criado_por)
select v.id::uuid, v.proc::uuid, tp.id, v.descr, tp.quantidade, tp.unidade,
       current_date - v.inicio_ha, pg_temp.uteis_adiante(current_date, v.vence_em), pg_temp.uteis_adiante(current_date, v.vence_em),
       '{"origem":"demo"}', 'demo', v.resp::uuid, '5c1ad000-0000-4000-8000-0000000000a2'
  from (values
    ('5c1ad000-0000-4000-8000-00000000e001', '5c1ad000-0000-4000-8000-00000000f002', 'recurso_ordinario_trab', 'Recurso ordinário contra sentença de improcedência', 9, 1, '5c1ad000-0000-4000-8000-0000000000a1'),
    ('5c1ad000-0000-4000-8000-00000000e002', '5c1ad000-0000-4000-8000-00000000f001', 'replica',               'Réplica à contestação',                             17, 3, '5c1ad000-0000-4000-8000-0000000000a3'),
    ('5c1ad000-0000-4000-8000-00000000e003', '5c1ad000-0000-4000-8000-00000000f003', 'embargos_declaracao',    'Embargos de declaração da sentença',                 3, 4, '5c1ad000-0000-4000-8000-0000000000a3'),
    ('5c1ad000-0000-4000-8000-00000000e004', '5c1ad000-0000-4000-8000-00000000f004', 'manifestacao',           'Manifestação sobre cálculos do contador',            2, 12, '5c1ad000-0000-4000-8000-0000000000a2')
  ) v(id, proc, codigo, descr, inicio_ha, vence_em, resp)
  join app.tipos_prazo tp on tp.codigo = v.codigo and tp.escritorio_id is null;

insert into app.prazo_marcos (prazo_id, tipo, dias_uteis_antes, limite_em, concluido_em)
select p.id, m.tipo::app.tipo_marco, m.d, (pg_temp.menos_uteis(p.data_vencimento, m.d) + m.hora) at time zone 'America/Sao_Paulo',
       case when pg_temp.menos_uteis(p.data_vencimento, m.d) < current_date then now() end
  from app.prazos p
  cross join (values ('minuta', 4, time '18:00'), ('revisao', 2, time '18:00'), ('protocolo', 1, time '16:00')) m(tipo, d, hora)
 where p.escritorio_id = app.tenant_atual();

-- Esteira do recurso ordinário: redação concluída, revisão com a sócia
insert into app.esteiras (id, modelo_id, prazo_id, processo_id)
select '5c1ad000-0000-4000-8000-00000000d001', m.id, '5c1ad000-0000-4000-8000-00000000e001', '5c1ad000-0000-4000-8000-00000000f002'
  from app.esteira_modelos m where m.codigo = 'recurso_trabalhista' and m.escritorio_id = app.tenant_atual();

insert into app.tarefas (id, processo_id, prazo_id, esteira_id, etapa_ordem, depende_de_id, titulo,
                         responsavel_id, revisor_id, status, prioridade, data_interna, concluida_em, criado_por)
values
  ('5c1ad000-0000-4000-8000-00000000b001', '5c1ad000-0000-4000-8000-00000000f002', '5c1ad000-0000-4000-8000-00000000e001',
   '5c1ad000-0000-4000-8000-00000000d001', 1, null, 'Redigir recurso e calcular depósito recursal',
   '5c1ad000-0000-4000-8000-0000000000a3', null, 'concluida', 1, now() - interval '1 day', now() - interval '3 hours',
   '5c1ad000-0000-4000-8000-0000000000a2'),
  ('5c1ad000-0000-4000-8000-00000000b002', '5c1ad000-0000-4000-8000-00000000f002', '5c1ad000-0000-4000-8000-00000000e001',
   '5c1ad000-0000-4000-8000-00000000d001', 2, '5c1ad000-0000-4000-8000-00000000b001', 'Revisar recurso ordinário',
   '5c1ad000-0000-4000-8000-0000000000a3', '5c1ad000-0000-4000-8000-0000000000a1', 'em_revisao', 1, now() + interval '4 hours', null,
   '5c1ad000-0000-4000-8000-0000000000a2'),
  ('5c1ad000-0000-4000-8000-00000000b003', '5c1ad000-0000-4000-8000-00000000f002', '5c1ad000-0000-4000-8000-00000000e001',
   '5c1ad000-0000-4000-8000-00000000d001', 3, '5c1ad000-0000-4000-8000-00000000b002', 'Protocolar e anexar comprovante',
   '5c1ad000-0000-4000-8000-0000000000a4', null, 'bloqueada', 1, now() + interval '20 hours', null,
   '5c1ad000-0000-4000-8000-0000000000a2'),
  ('5c1ad000-0000-4000-8000-00000000b004', '5c1ad000-0000-4000-8000-00000000f001', '5c1ad000-0000-4000-8000-00000000e002',
   null, null, null, 'Réplica: rebater preliminar de ilegitimidade',
   '5c1ad000-0000-4000-8000-0000000000a3', '5c1ad000-0000-4000-8000-0000000000a1', 'em_revisao', 2, now() + interval '1 day', null,
   '5c1ad000-0000-4000-8000-0000000000a2');

-- Publicações capturadas (ingest) e copiadas para a Central de Intimações
insert into ingest.publicacoes (id, hash_dedup, numero_cnj, tribunal_id, orgao, tipo_comunicacao,
                                data_disponibilizacao, data_publicacao, teor, oabs_citadas)
overriding system value
select v.id, 'demo-' || v.id, pg_temp.cnj(v.seq, v.j, v.tr, v.orgao), t.id, v.orgao_nome, 'Intimação',
       current_date - 1, current_date, v.teor, array['123456/MG']
  from (values
    (900001, 3378, '8', '13', '0702', 'TJMG', '2ª Unidade Jurisdicional Cível de Belo Horizonte',
     'Fica a parte autora intimada para, no prazo de 5 (cinco) dias, manifestar-se sobre os documentos juntados pela ré.'),
    (900002, 1042, '8', '13', '0024', 'TJMG', '15ª Vara Cível de Belo Horizonte',
     'Designo audiência de conciliação para o dia 15 do próximo mês, às 14h, por videoconferência. Intimem-se.'),
    (900003, 7777, '8', '13', '0024', 'TJMG', '3ª Vara Cível de Belo Horizonte',
     'Intime-se a advogada Helena Andrade Souza para regularizar a representação processual no prazo de 15 dias.')
  ) v(id, seq, j, tr, orgao, sigla, orgao_nome, teor)
  join ref.tribunais t on t.sigla = v.sigla;

insert into app.intimacoes (publicacao_id, processo_id, oab_id, numero_cnj, orgao, tipo_comunicacao,
                            data_disponibilizacao, data_publicacao, teor, criterio_match, status)
select p.id, pr.id, (select id from app.oabs where numero = '123456' and escritorio_id = app.tenant_atual()), p.numero_cnj, p.orgao, p.tipo_comunicacao,
       p.data_disponibilizacao, p.data_publicacao, p.teor,
       case when pr.id is null then 'incerto' else 'oab_uf' end::app.criterio_match,
       case when pr.id is null then 'verificar' else 'pendente' end::app.status_intimacao
  from ingest.publicacoes p
  left join app.processos pr on pr.numero_cnj = p.numero_cnj and pr.escritorio_id = app.tenant_atual()
 where p.id between 900001 and 900003;

-- Audiência hoje às 14h (horário de Brasília)
insert into app.eventos (id, processo_id, tipo, titulo, inicio, fim, modalidade, link_sala, criado_por)
values ('5c1ad000-0000-4000-8000-00000000a501', '5c1ad000-0000-4000-8000-00000000f003', 'audiencia',
        'Audiência de instrução e julgamento',
        (current_date + time '14:00') at time zone 'America/Sao_Paulo',
        (current_date + time '15:00') at time zone 'America/Sao_Paulo',
        'virtual', 'https://meet.example.com/sala-demo', '5c1ad000-0000-4000-8000-0000000000a2');
insert into app.evento_participantes (evento_id, usuario_id) values
  ('5c1ad000-0000-4000-8000-00000000a501', '5c1ad000-0000-4000-8000-0000000000a3');

-- Alerta crítico sem ciência para a sócia — só quando o recurso vence mesmo nos próximos dias.
-- No recesso o vencimento vai para depois de 20/01, e um "perto do vencimento" seria mentira.
insert into app.alertas (destinatario_id, nivel, tipo, titulo, corpo, processo_id, prazo_id, chave_dedup, escalonar_em)
select '5c1ad000-0000-4000-8000-0000000000a1', 'critico', 'prazo_fatal_24h',
       'Recurso ordinário perto do vencimento e ainda sem protocolo',
       'Processo de Marcos Pereira (TRT3). A revisão está com você.',
       '5c1ad000-0000-4000-8000-00000000f002', '5c1ad000-0000-4000-8000-00000000e001',
       'prazo_fatal_24h:5c1ad000-0000-4000-8000-00000000e001', now() + interval '4 hours'
 where (select data_vencimento from app.prazos where id = '5c1ad000-0000-4000-8000-00000000e001')
       <= current_date + 3;

-- Limpa o contexto: a sessão do PGlite é compartilhada com as conexões da API.
select set_config('app.tenant_id', '', false), set_config('app.user_id', '', false);
