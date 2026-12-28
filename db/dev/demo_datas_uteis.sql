-- demo_datas_uteis.sql
-- A demonstração (demo.sql) somava dias corridos às datas e marcava prazo fatal em feriado, fim de
-- semana e recesso (fatal em 01/01, revisão no Natal). Quem abria o SciAdv pela primeira vez
-- concluía que ele calcula prazo errado. Aqui os quatro prazos da demonstração passam a vencer em
-- dias de expediente contados a partir de hoje, sem contar o recesso (CPC, art. 220), e os marcos
-- internos caem em dias de expediente. Só mexe nos prazos da demonstração; se ela já foi apagada,
-- não faz nada. demo.sql não pode ser alterado: já foi publicado e rodou nos escritórios.

-- Dia de expediente: nem fim de semana, nem feriado nacional do calendário (seeds/0003).
create function pg_temp.demo_expediente(d date) returns boolean language sql as $$
  select extract(isodow from d) < 6
     and not exists (select 1 from ref.calendario_eventos ce
                      where ce.nivel = 'nacional' and ce.efeito = 'dia_nao_util' and d between ce.data_inicio and ce.data_fim)
$$;

-- n dias de expediente depois de d, sem contar a suspensão de prazos.
create function pg_temp.demo_uteis_adiante(d date, n int) returns date language plpgsql as $$
begin
  while n > 0 loop
    d := d + 1;
    if pg_temp.demo_expediente(d) and not exists (
         select 1 from ref.calendario_eventos ce
          where ce.nivel = 'nacional' and ce.efeito = 'suspensao_prazos' and d between ce.data_inicio and ce.data_fim)
    then n := n - 1; end if;
  end loop;
  return d;
end $$;

-- n dias de expediente antes de d (marcos internos: minuta, revisão, protocolo).
create function pg_temp.demo_uteis_atras(d date, n int) returns date language plpgsql as $$
begin
  while n > 0 loop
    d := d - 1;
    if pg_temp.demo_expediente(d) then n := n - 1; end if;
  end loop;
  return d;
end $$;

-- Mesma distância de demo.sql (1, 3, 4 e 12), agora em dias úteis de contagem.
update app.prazos p
   set data_vencimento = pg_temp.demo_uteis_adiante(current_date, v.dias),
       vencimento_calculado = pg_temp.demo_uteis_adiante(current_date, v.dias)
  from (values ('5c1ad000-0000-4000-8000-00000000e001'::uuid, 1), ('5c1ad000-0000-4000-8000-00000000e002'::uuid, 3),
               ('5c1ad000-0000-4000-8000-00000000e003'::uuid, 4), ('5c1ad000-0000-4000-8000-00000000e004'::uuid, 12)) v(id, dias)
 where p.id = v.id and p.status = 'aberto' and p.versao_motor = 'demo';

update app.prazo_marcos m
   set limite_em = (pg_temp.demo_uteis_atras(p.data_vencimento, m.dias_uteis_antes) + (m.limite_em at time zone 'America/Sao_Paulo')::time)
                   at time zone 'America/Sao_Paulo',
       concluido_em = case when pg_temp.demo_uteis_atras(p.data_vencimento, m.dias_uteis_antes) < current_date then coalesce(m.concluido_em, now()) end
  from app.prazos p
 where p.id = m.prazo_id and p.versao_motor = 'demo' and p.status = 'aberto';

-- O alerta "perto do vencimento" da demonstração só fica se o recurso vence mesmo nos próximos dias
-- (no recesso o vencimento vai para depois de 20/01).
delete from app.alertas a
 using app.prazos p
 where a.chave_dedup = 'prazo_fatal_24h:5c1ad000-0000-4000-8000-00000000e001'
   and p.id = '5c1ad000-0000-4000-8000-00000000e001' and p.data_vencimento > current_date + 3;
