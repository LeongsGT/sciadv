-- 0012_onboarding.sql
-- Criação de escritório e dados iniciais por escritório.
--
-- Cadastro (RF-M1.1), feito pela API numa única transação:
--   1. gera um uuid novo e faz set_config('app.tenant_id', <uuid>, true);
--   2. insert into app.escritorios (id, nome, ...) values (<uuid>, ...);   -- a RLS aceita: id = tenant
--   3. insert into app.usuarios (...) com papel 'socio_admin' e set_config('app.user_id', ...);
--   4. select app.semear_escritorio();

create or replace function app.semear_escritorio() returns void
  language plpgsql
as $$
declare
  v_modelo uuid;
begin
  if app.tenant_atual() is null then
    raise exception 'app.tenant_id não definido na sessão';
  end if;

  -- Preferências padrão de alerta para cada usuário existente são criadas pela API ao convidar;
  -- aqui ficam só os 6 modelos de esteira (RF-M6.3). Dias = dias úteis antes do prazo fatal.

  insert into app.esteira_modelos (codigo, nome) values ('contestacao', 'Contestação') returning id into v_modelo;
  insert into app.esteira_modelo_etapas (modelo_id, ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, status_inicial) values
    (v_modelo, 1, 'Reunir documentos e informações com o cliente', 'estagiario', 6, 'a_fazer'),
    (v_modelo, 2, 'Redigir contestação', 'associado', 4, 'bloqueada'),
    (v_modelo, 3, 'Revisar contestação', 'socio_admin', 2, 'bloqueada'),
    (v_modelo, 4, 'Protocolar e anexar comprovante', 'estagiario', 1, 'bloqueada');

  insert into app.esteira_modelos (codigo, nome) values ('recurso', 'Recurso (apelação, agravo, recurso especial)') returning id into v_modelo;
  insert into app.esteira_modelo_etapas (modelo_id, ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, status_inicial) values
    (v_modelo, 1, 'Analisar decisão e viabilidade do recurso', 'associado', 8, 'a_fazer'),
    (v_modelo, 2, 'Redigir recurso', 'associado', 4, 'bloqueada'),
    (v_modelo, 3, 'Revisar recurso e conferir preparo', 'socio_admin', 2, 'bloqueada'),
    (v_modelo, 4, 'Protocolar e anexar comprovante', 'estagiario', 1, 'bloqueada');

  insert into app.esteira_modelos (codigo, nome) values ('contrarrazoes', 'Contrarrazões') returning id into v_modelo;
  insert into app.esteira_modelo_etapas (modelo_id, ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, status_inicial) values
    (v_modelo, 1, 'Redigir contrarrazões', 'associado', 4, 'a_fazer'),
    (v_modelo, 2, 'Revisar contrarrazões', 'socio_admin', 2, 'bloqueada'),
    (v_modelo, 3, 'Protocolar e anexar comprovante', 'estagiario', 1, 'bloqueada');

  insert into app.esteira_modelos (codigo, nome) values ('embargos_declaracao', 'Embargos de declaração') returning id into v_modelo;
  insert into app.esteira_modelo_etapas (modelo_id, ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, status_inicial) values
    (v_modelo, 1, 'Redigir embargos', 'associado', 2, 'a_fazer'),
    (v_modelo, 2, 'Revisar e protocolar', 'socio_admin', 1, 'bloqueada');

  insert into app.esteira_modelos (codigo, nome) values ('manifestacao', 'Manifestação simples') returning id into v_modelo;
  insert into app.esteira_modelo_etapas (modelo_id, ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, status_inicial) values
    (v_modelo, 1, 'Redigir manifestação', 'associado', 2, 'a_fazer'),
    (v_modelo, 2, 'Protocolar e anexar comprovante', 'estagiario', 1, 'bloqueada');

  insert into app.esteira_modelos (codigo, nome) values ('recurso_trabalhista', 'Recurso ordinário trabalhista') returning id into v_modelo;
  insert into app.esteira_modelo_etapas (modelo_id, ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, status_inicial) values
    (v_modelo, 1, 'Analisar sentença e viabilidade do recurso', 'associado', 6, 'a_fazer'),
    (v_modelo, 2, 'Redigir recurso e calcular depósito recursal', 'associado', 3, 'bloqueada'),
    (v_modelo, 3, 'Revisar recurso', 'socio_admin', 2, 'bloqueada'),
    (v_modelo, 4, 'Protocolar e anexar comprovante', 'estagiario', 1, 'bloqueada');
end $$;

grant execute on function app.semear_escritorio() to sciadv_app;
