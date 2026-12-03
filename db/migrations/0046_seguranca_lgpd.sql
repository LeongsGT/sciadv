-- 0046_seguranca_lgpd.sql
-- Segurança e LGPD (backlog 131 a 140).

-- 140: somente leitura e acesso temporário ------------------------------------------------
alter table app.usuarios
  add column if not exists somente_leitura boolean not null default false,
  add column if not exists acesso_ate date;

-- 132 e 134: guarda dos dados de processos encerrados e marca d'água ------------------------
alter table app.escritorios
  add column if not exists guarda_anos smallint default 10 check (guarda_anos is null or guarda_anos between 1 and 100),
  add column if not exists marca_dagua boolean not null default true;
alter table app.processos add column if not exists dados_eliminados_em timestamptz;
alter table app.documentos add column if not exists arquivo_eliminado_em timestamptz;

-- 135 e 136: sessões por dispositivo -----------------------------------------------------
create table if not exists auth.sessoes (
  id            uuid primary key default gen_random_uuid(),
  usuario_id    uuid not null references app.usuarios(id) on delete cascade,
  escritorio_id uuid not null references app.escritorios(id),
  meio          text not null check (meio in ('senha', 'google', 'microsoft', 'convite', 'primeiro_acesso', 'renovada')),
  navegador     text,
  sistema       text,
  ip            inet,
  externo       boolean not null default false,
  criada_em     timestamptz not null default now(),
  ultimo_uso_em timestamptz not null default now(),
  expira_em     timestamptz not null,
  encerrada_em  timestamptz,
  encerrada_por uuid
);
create index if not exists sessoes_usuario on auth.sessoes (usuario_id, criada_em desc);
revoke all on auth.sessoes from public, sciadv_app;
grant select, delete on auth.sessoes to sciadv_worker;

-- Abre a sessão no login (antes de existir contexto). Diz se o aparelho é novo para a pessoa
-- (navegador e sistema não vistos em 180 dias), se é a primeira sessão e a hora local do escritório.
create or replace function auth.sessao_abrir(p_usuario uuid, p_escritorio uuid, p_meio text, p_navegador text, p_sistema text,
                                             p_ip text, p_externo boolean, p_validade_s integer)
  returns table (id uuid, aparelho_novo boolean, primeira boolean, hora_local integer)
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare
  v_id uuid;
  v_novo boolean;
  v_primeira boolean;
begin
  if not exists (select 1 from app.usuarios u where u.id = p_usuario and u.escritorio_id = p_escritorio) then
    raise exception 'Usuário não encontrado neste escritório' using errcode = '42501';
  end if;
  select not exists (select 1 from auth.sessoes s where s.usuario_id = p_usuario) into v_primeira;
  select not exists (select 1 from auth.sessoes s where s.usuario_id = p_usuario and s.criada_em > now() - interval '180 days'
                        and s.navegador is not distinct from p_navegador and s.sistema is not distinct from p_sistema) into v_novo;
  insert into auth.sessoes (usuario_id, escritorio_id, meio, navegador, sistema, ip, externo, expira_em)
  values (p_usuario, p_escritorio, p_meio, left(p_navegador, 60), left(p_sistema, 60),
          case when p_ip ~ '^[0-9a-fA-F:.]+$' then p_ip::inet end, p_externo, now() + make_interval(secs => p_validade_s))
  returning sessoes.id into v_id;
  -- Guarda 180 dias de histórico.
  delete from auth.sessoes s where s.usuario_id = p_usuario and s.criada_em < now() - interval '180 days';
  return query select v_id, v_novo and not v_primeira, v_primeira,
    extract(hour from now() at time zone (select e.fuso_horario from app.escritorios e where e.id = p_escritorio))::integer;
end $$;

-- Confere a cada pedido (com cache de 15 s na API): a sessão continua aberta? Anota o último uso.
create or replace function auth.sessao_conferir(p_id uuid) returns boolean
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  update auth.sessoes set ultimo_uso_em = now()
   where id = p_id and encerrada_em is null and expira_em > now() and ultimo_uso_em < now() - interval '2 minutes';
  return exists (select 1 from auth.sessoes where id = p_id and encerrada_em is null and expira_em > now());
end $$;

-- Sessões abertas de uma pessoa (ela mesma, ou o sócio administrador).
create or replace function auth.sessoes_de(p_usuario uuid)
  returns table (id uuid, meio text, navegador text, sistema text, ip text, externo boolean, criada_em timestamptz, ultimo_uso_em timestamptz)
  language plpgsql stable security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  perform auth.exigir_si_ou_socio(p_usuario);
  return query
    select s.id, s.meio, s.navegador, s.sistema, host(s.ip), s.externo, s.criada_em, s.ultimo_uso_em
      from auth.sessoes s left join auth.credenciais c on c.usuario_id = s.usuario_id
     where s.usuario_id = p_usuario and s.encerrada_em is null and s.expira_em > now()
       and s.criada_em >= coalesce(c.sessoes_desde, '-infinity'::timestamptz)
     order by s.ultimo_uso_em desc;
end $$;

create or replace function auth.sessao_encerrar(p_id uuid) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare
  v_usuario uuid;
begin
  select s.usuario_id into v_usuario from auth.sessoes s where s.id = p_id;
  if v_usuario is null then raise exception 'Sessão não encontrada' using errcode = '22023'; end if;
  perform auth.exigir_si_ou_socio(v_usuario);
  update auth.sessoes set encerrada_em = now(), encerrada_por = app.usuario_atual() where id = p_id and encerrada_em is null;
  perform audit.evento(app.tenant_atual(), v_usuario, 'sessao_encerrada', jsonb_build_object('sessao', p_id));
end $$;

-- 139: chaves de segurança (passkey/FIDO2) como segundo fator -------------------------------
create table if not exists auth.passkeys (
  id            uuid primary key default gen_random_uuid(),
  usuario_id    uuid not null references app.usuarios(id) on delete cascade,
  credencial    text not null unique,          -- id da credencial (base64url)
  chave_publica bytea not null,                -- COSE
  contador      bigint not null default 0,
  transportes   text[] not null default '{}',
  nome          text not null check (length(nome) between 1 and 60),
  criada_em     timestamptz not null default now(),
  ultimo_uso_em timestamptz
);
revoke all on auth.passkeys from public, sciadv_app;

create or replace function auth.passkey_adicionar(p_credencial text, p_chave bytea, p_contador bigint, p_transportes text[], p_nome text) returns uuid
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare
  v_id uuid;
begin
  perform auth.exigir_si_ou_socio(app.usuario_atual());
  if (select count(*) from auth.passkeys where usuario_id = app.usuario_atual()) >= 10 then
    raise exception 'No máximo 10 chaves por pessoa' using errcode = '22023';
  end if;
  insert into auth.passkeys (usuario_id, credencial, chave_publica, contador, transportes, nome)
  values (app.usuario_atual(), p_credencial, p_chave, p_contador, coalesce(p_transportes, '{}'), p_nome) returning id into v_id;
  perform audit.evento(app.tenant_atual(), app.usuario_atual(), 'passkey_adicionada', jsonb_build_object('nome', p_nome));
  return v_id;
end $$;

create or replace function auth.passkeys_de(p_usuario uuid)
  returns table (id uuid, nome text, criada_em timestamptz, ultimo_uso_em timestamptz)
  language plpgsql stable security definer
  set search_path = pg_catalog, app, auth
as $$
begin
  perform auth.exigir_si_ou_socio(p_usuario);
  return query select k.id, k.nome, k.criada_em, k.ultimo_uso_em from auth.passkeys k where k.usuario_id = p_usuario order by k.criada_em;
end $$;

create or replace function auth.passkey_remover(p_id uuid) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, auth
as $$
declare
  v_usuario uuid;
  v_nome text;
begin
  select k.usuario_id, k.nome into v_usuario, v_nome from auth.passkeys k where k.id = p_id;
  if v_usuario is null then raise exception 'Chave não encontrada' using errcode = '22023'; end if;
  perform auth.exigir_si_ou_socio(v_usuario);
  delete from auth.passkeys where id = p_id;
  perform audit.evento(app.tenant_atual(), v_usuario, 'passkey_removida', jsonb_build_object('nome', v_nome));
end $$;

-- No login (sem contexto): só as chaves públicas da pessoa, para conferir a assinatura.
create or replace function auth.passkeys_login(p_usuario uuid)
  returns table (credencial text, chave_publica bytea, contador bigint, transportes text[])
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select k.credencial, k.chave_publica, k.contador, k.transportes from auth.passkeys k where k.usuario_id = p_usuario
$$;

create or replace function auth.passkey_usada(p_usuario uuid, p_credencial text, p_contador bigint) returns void
  language sql security definer
  set search_path = pg_catalog, app, auth
as $$
  update auth.passkeys set contador = greatest(contador, p_contador), ultimo_uso_em = now()
   where usuario_id = p_usuario and credencial = p_credencial
$$;

-- Login e estado da sessão passam a considerar a chave de segurança (segundo fator), o acesso
-- temporário (acesso_ate) e o modo somente leitura.
drop function if exists auth.dados_login(text);
create function auth.dados_login(p_email text)
  returns table (usuario_id uuid, escritorio_id uuid, papel app.papel, ativo boolean,
                 senha_hash text, totp_ativo boolean, totp_segredo text, bloqueado_ate timestamptz, passkeys integer)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.id, u.escritorio_id, u.papel,
         u.ativo and (u.acesso_ate is null or u.acesso_ate >= (now() at time zone e.fuso_horario)::date),
         c.senha_hash, c.totp_ativado_em is not null and c.totp_segredo is not null, c.totp_segredo, c.bloqueado_ate,
         (select count(*)::integer from auth.passkeys k where k.usuario_id = u.id)
    from app.usuarios u
    join app.escritorios e on e.id = u.escritorio_id
    left join auth.credenciais c on c.usuario_id = u.id
   where lower(u.email) = lower(p_email)
$$;
grant execute on function auth.dados_login(text) to sciadv_app;

drop function if exists auth.minha_seguranca();
create function auth.minha_seguranca()
  returns table (ativo boolean, sessoes_desde timestamptz, totp_ativo boolean, totp_pendente text,
                 senha_vencida boolean, precisa_2fa boolean, inatividade_minutos smallint,
                 passkeys integer, somente_leitura boolean, acesso_ate date)
  language sql stable security definer
  set search_path = pg_catalog, app, auth
as $$
  select u.ativo and (u.acesso_ate is null or u.acesso_ate >= (now() at time zone e.fuso_horario)::date),
         c.sessoes_desde, c.totp_ativado_em is not null and c.totp_segredo is not null, c.totp_pendente,
         coalesce(e.senha_validade_dias is not null and c.senha_hash is not null
                  and coalesce(c.senha_definida_em, c.atualizado_em) < now() - make_interval(days => e.senha_validade_dias), false),
         e.exigir_2fa and not coalesce(c.totp_ativado_em is not null and c.totp_segredo is not null, false)
           and not exists (select 1 from auth.passkeys k where k.usuario_id = u.id),
         e.inatividade_minutos,
         (select count(*)::integer from auth.passkeys k where k.usuario_id = u.id),
         u.somente_leitura, u.acesso_ate
    from app.usuarios u
    join app.escritorios e on e.id = u.escritorio_id
    left join auth.credenciais c on c.usuario_id = u.id
   where u.id = app.usuario_atual() and u.escritorio_id = app.tenant_atual()
$$;

grant execute on function auth.minha_seguranca(), auth.sessao_abrir(uuid, uuid, text, text, text, text, boolean, integer),
  auth.sessao_conferir(uuid), auth.sessoes_de(uuid), auth.sessao_encerrar(uuid),
  auth.passkey_adicionar(text, bytea, bigint, text[], text), auth.passkeys_de(uuid), auth.passkey_remover(uuid),
  auth.passkeys_login(uuid), auth.passkey_usada(uuid, text, bigint) to sciadv_app;

-- 131: pedidos do titular (LGPD art. 18): acesso, correção, eliminação... prazo de 15 dias ----
create table if not exists app.solicitacoes_titular (
  id            uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null default app.tenant_atual() references app.escritorios(id),
  pessoa_id     uuid,
  titular       text not null check (length(titular) between 2 and 200),
  tipo          text not null check (tipo in ('confirmacao', 'acesso', 'correcao', 'eliminacao', 'portabilidade', 'informacao', 'revogacao', 'oposicao')),
  descricao     text check (descricao is null or length(descricao) <= 4000),
  canal         text check (canal is null or length(canal) <= 60),
  recebida_em   date not null,
  prazo         date not null,
  status        text not null default 'aberta' check (status in ('aberta', 'atendida', 'negada')),
  resposta      text check (resposta is null or length(resposta) <= 4000),
  respondida_em timestamptz,
  respondida_por uuid,
  criado_por    uuid not null default app.usuario_atual(),
  criado_em     timestamptz not null default now(),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id)
);
create index if not exists solicitacoes_titular_abertas on app.solicitacoes_titular (escritorio_id, prazo) where status = 'aberta';
alter table app.solicitacoes_titular enable row level security;
alter table app.solicitacoes_titular force row level security;
drop policy if exists isolamento_escritorio on app.solicitacoes_titular;
create policy isolamento_escritorio on app.solicitacoes_titular
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
drop policy if exists so_gestao on app.solicitacoes_titular;
create policy so_gestao on app.solicitacoes_titular as restrictive
  using (app.papel_atual() in ('socio_admin', 'coordenador')) with check (app.papel_atual() in ('socio_admin', 'coordenador'));
grant select, insert, update on app.solicitacoes_titular to sciadv_app;
grant select on app.solicitacoes_titular to sciadv_worker;
drop trigger if exists auditoria on app.solicitacoes_titular;
create trigger auditoria after insert or update or delete on app.solicitacoes_titular
  for each row execute function audit.registrar();

-- 133: leituras de documentos na trilha de auditoria (lista completa de eventos) --------------
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado',
                    'portal_acesso', 'portal_documento',
                    'documento_aberto', 'sessao_encerrada', 'login_suspeito', 'passkey_adicionada', 'passkey_removida',
                    'titular_relatorio', 'titular_eliminado', 'guarda_eliminada', 'somente_leitura_recusado') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  -- Acesso do cliente pelo portal não tem usuário: o registro é o cliente.
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
end $$;

-- A trilha de auditoria é só inserção. Exceção controlada: a eliminação de um titular (LGPD) pode
-- redigir o conteúdo de linhas antigas (o registro de que houve a operação continua). Só funções do
-- dono do banco fazem UPDATE em audit.logs; a API não tem essa permissão.
create or replace function audit.bloquear_alteracao() returns trigger
  language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and current_setting('sciadv.redigindo', true) = 'sim'
     and new.id = old.id and new.criado_em = old.criado_em and new.tabela = old.tabela and new.operacao = old.operacao then
    return new;
  end if;
  raise exception 'audit.logs é somente inserção' using errcode = '42501';
end $$;

-- 131 e 132: motivos de guarda e eliminação ---------------------------------------------------
-- Por que os dados de uma pessoa ainda precisam ficar (LGPD art. 16: obrigação legal e exercício
-- regular de direitos). Vazio = pode eliminar.
create or replace function app.motivos_guarda_titular(p_pessoa uuid)
  returns table (motivo text, ate date)
  language sql stable security definer
  set search_path = pg_catalog, app
as $$
  with e as (select coalesce(guarda_anos, 10) anos, fuso_horario from app.escritorios where id = app.tenant_atual()),
  procs as (
    select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.status, pr.dados_eliminados_em,
           coalesce(pr.encerrado_em, pr.atualizado_em::date) encerrado
      from app.processos pr
     where pr.escritorio_id = app.tenant_atual()
       and (exists (select 1 from app.processo_partes pp where pp.processo_id = pr.id and pp.pessoa_id = p_pessoa)
            or exists (select 1 from app.processo_contatos pc where pc.processo_id = pr.id and pc.pessoa_id = p_pessoa))
  )
  select 'Processo ' || numero || ' em andamento: os dados ficam enquanto durar o processo.', null::date
    from procs where status <> 'arquivado'
  union all
  select 'Processo ' || numero || ' encerrado: guarda do escritório até ' || to_char(encerrado + make_interval(years => e.anos), 'DD/MM/YYYY') || '.',
         (encerrado + make_interval(years => e.anos))::date
    from procs cross join e
   where status = 'arquivado' and dados_eliminados_em is null and encerrado + make_interval(years => e.anos) > (now() at time zone e.fuso_horario)::date
  union all
  select 'Lançamentos financeiros dos últimos 5 anos (obrigação fiscal).', (max(coalesce(l.pago_em::date, l.vencimento)) + interval '5 years')::date
    from app.lancamentos l where l.escritorio_id = app.tenant_atual() and l.pessoa_id = p_pessoa
  having max(coalesce(l.pago_em::date, l.vencimento)) > current_date - interval '5 years'
  union all
  select 'Contrato de honorários vigente.', null::date
    from app.contratos_honorarios ch where ch.escritorio_id = app.tenant_atual() and ch.pessoa_id = p_pessoa and ch.status = 'ativo'
$$;

-- Elimina os dados de uma pessoa (sócio administrador), se não houver motivo de guarda. A pessoa fica
-- como "Titular eliminado" (o que é financeiro antigo continua ligado a ela, sem dados pessoais).
-- Devolve as chaves dos arquivos dos documentos, que a API apaga do disco, do backup e do S3.
create or replace function app.eliminar_titular(p_pessoa uuid) returns table (storage_key text)
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  v_chaves text[];
  v_hoje date := (now() at time zone (select fuso_horario from app.escritorios where id = app.tenant_atual()))::date;
begin
  if app.papel_atual() is distinct from 'socio_admin' then
    raise exception 'Somente o sócio administrador elimina dados de um titular' using errcode = '42501';
  end if;
  if not exists (select 1 from app.pessoas where id = p_pessoa and escritorio_id = app.tenant_atual()) then
    raise exception 'Pessoa não encontrada' using errcode = '22023';
  end if;
  if exists (select 1 from app.motivos_guarda_titular(p_pessoa)) then
    raise exception 'Há dados que precisam ser guardados: confira os motivos no relatório do titular' using errcode = '22023';
  end if;
  select array_agg(d.storage_key) into v_chaves from app.documentos d
   where d.escritorio_id = app.tenant_atual() and d.pessoa_id = p_pessoa and d.arquivo_eliminado_em is null;
  update app.documentos set excluido_em = coalesce(excluido_em, now()), arquivo_eliminado_em = now(), texto = null,
         nome_arquivo = 'documento-eliminado', descricao = null, compartilhar_cliente = false
   where escritorio_id = app.tenant_atual() and pessoa_id = p_pessoa;
  delete from app.atendimentos where escritorio_id = app.tenant_atual() and pessoa_id = p_pessoa;
  delete from app.oportunidades where escritorio_id = app.tenant_atual() and pessoa_id = p_pessoa;
  delete from app.portal_acessos where escritorio_id = app.tenant_atual() and pessoa_id = p_pessoa;
  delete from app.processo_contatos where escritorio_id = app.tenant_atual() and pessoa_id = p_pessoa;
  update app.processo_partes set nome = 'Titular eliminado', documento = null, pessoa_id = null
   where escritorio_id = app.tenant_atual() and pessoa_id = p_pessoa;
  update app.pessoas set nome = 'Titular eliminado em ' || to_char(v_hoje, 'DD/MM/YYYY'), documento = null, email = null, telefone = null,
         observacoes = null, rg = null, nascimento = null, nacionalidade = null, estado_civil = null, profissao = null,
         representante = null, whatsapp = null, cep = null, logradouro = null, numero = null, complemento = null, bairro = null,
         cidade = null, uf = null, oab = null, categorias = '{}', eh_cliente = false, ativo = false
   where id = p_pessoa and escritorio_id = app.tenant_atual();
  -- Redige o conteúdo da auditoria das oportunidades da pessoa (apagadas acima).
  perform set_config('sciadv.redigindo', 'sim', true);
  update audit.logs set antes = case when antes is null then null else jsonb_build_object('redigido', 'titular eliminado') end,
         depois = case when depois is null then null else jsonb_build_object('redigido', 'titular eliminado') end
   where escritorio_id = app.tenant_atual() and tabela = 'app.oportunidades'
     and (antes->>'pessoa_id' = p_pessoa::text or depois->>'pessoa_id' = p_pessoa::text);
  perform set_config('sciadv.redigindo', '', true);
  perform audit.evento(app.tenant_atual(), app.usuario_atual(), 'titular_eliminado', jsonb_build_object('pessoa_id', p_pessoa, 'documentos', coalesce(array_length(v_chaves, 1), 0)));
  return query select unnest(coalesce(v_chaves, '{}'));
end $$;

-- Fim da guarda de um processo encerrado (132): apaga os documentos e o texto das intimações; ficam
-- o número, as partes e os andamentos públicos. Devolve as chaves dos arquivos.
create or replace function app.eliminar_guarda(p_processo uuid) returns table (storage_key text)
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  v_chaves text[];
  v_anos integer;
  v_fuso text;
begin
  if app.papel_atual() is distinct from 'socio_admin' then
    raise exception 'Somente o sócio administrador elimina dados de processos' using errcode = '42501';
  end if;
  select coalesce(guarda_anos, 10), fuso_horario into v_anos, v_fuso from app.escritorios where id = app.tenant_atual();
  if not exists (select 1 from app.processos pr where pr.id = p_processo and pr.escritorio_id = app.tenant_atual() and pr.status = 'arquivado'
                    and coalesce(pr.encerrado_em, pr.atualizado_em::date) + make_interval(years => v_anos) <= (now() at time zone v_fuso)::date) then
    raise exception 'Este processo ainda está no prazo de guarda' using errcode = '22023';
  end if;
  select array_agg(d.storage_key) into v_chaves from app.documentos d
   where d.escritorio_id = app.tenant_atual() and d.processo_id = p_processo and d.arquivo_eliminado_em is null;
  update app.documentos set excluido_em = coalesce(excluido_em, now()), arquivo_eliminado_em = now(), texto = null, compartilhar_cliente = false
   where escritorio_id = app.tenant_atual() and processo_id = p_processo and arquivo_eliminado_em is null;
  update app.intimacoes set teor = '[eliminado ao fim da guarda]' where escritorio_id = app.tenant_atual() and processo_id = p_processo;
  delete from app.atendimentos where escritorio_id = app.tenant_atual() and processo_id = p_processo;
  update app.processos set dados_eliminados_em = now() where id = p_processo;
  perform audit.evento(app.tenant_atual(), app.usuario_atual(), 'guarda_eliminada', jsonb_build_object('processo_id', p_processo, 'documentos', coalesce(array_length(v_chaves, 1), 0)));
  return query select unnest(coalesce(v_chaves, '{}'));
end $$;

revoke all on function app.motivos_guarda_titular(uuid), app.eliminar_titular(uuid), app.eliminar_guarda(uuid) from public;
grant execute on function app.motivos_guarda_titular(uuid), app.eliminar_titular(uuid), app.eliminar_guarda(uuid) to sciadv_app;
