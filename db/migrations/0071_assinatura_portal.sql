-- 0071_assinatura_portal.sql
-- Assinatura própria do SciAdv e validação pública (backlog 420): funções no schema `portal` para
-- a página aberta de assinar (/assinar/:token) e de conferir o código (/validar/:codigo), sem
-- sessão de escritório. Segue o padrão de 0043_ocr_portal_celular.sql: security definer,
-- search_path fixo, revoke de public, grant para sciadv_app e sciadv_worker.

create schema if not exists portal;
grant usage on schema portal to sciadv_app, sciadv_worker;

-- Preferência escolhida ao criar a assinatura própria: se a página pública de validação mostra ou
-- oculta os nomes dos signatários. Coluna própria para não ser sobrescrita ao sincronizar o jsonb.
alter table app.assinaturas
  add column if not exists mostrar_signatarios boolean not null default true;

/** Atualiza o resumo jsonb em app.assinaturas a partir de app.assinatura_signatarios. */
create or replace function portal.sincronizar_signatarios_assinatura(p_assinatura uuid) returns void
  language sql security definer
  set search_path = pg_catalog, app
as $$
  update app.assinaturas a
     set signatarios = coalesce((
           select jsonb_agg(jsonb_build_object(
             'nome', s.nome, 'email', s.email, 'telefone', s.telefone,
             'status', case s.estado
               when 'pendente' then 'aguardando'
               when 'aberto' then 'abriu o link'
               when 'assinado' then 'assinou'
               when 'recusado' then 'recusou'
               else s.estado end,
             'link', null, 'assinado_em', s.assinado_em
           ) order by s.ordem, s.criado_em)
             from app.assinatura_signatarios s
            where s.assinatura_id = p_assinatura
         ), '[]'::jsonb)
   where a.id = p_assinatura
$$;

/** Abre a página de assinatura pelo hash do token. Marca como aberto na primeira visita. */
create or replace function portal.assinatura_abrir(p_hash text) returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  s record;
  v jsonb;
begin
  select sg.id, sg.escritorio_id, sg.assinatura_id, sg.nome, sg.documento, sg.ordem, sg.estado,
         sg.expira_em, sg.aberto_em, sg.assinado_em, sg.recusado_em, sg.recusa_motivo,
         a.status assinatura_status, a.assinado_em assinatura_assinada_em, a.criado_em assinatura_criada_em,
         d.id documento_id, d.nome_arquivo, d.descricao, d.sha256 documento_sha256
    into s
    from app.assinatura_signatarios sg
    join app.assinaturas a on a.id = sg.assinatura_id and a.escritorio_id = sg.escritorio_id
    join app.documentos d on d.id = a.documento_id and d.escritorio_id = a.escritorio_id and d.excluido_em is null
   where sg.token_hash = p_hash;
  if not found then return null; end if;

  if s.estado = 'pendente' and s.assinatura_status = 'pendente' and s.expira_em > now() then
    update app.assinatura_signatarios
       set estado = 'aberto', aberto_em = coalesce(aberto_em, now())
     where id = s.id;
    s.estado := 'aberto';
    perform portal.sincronizar_signatarios_assinatura(s.assinatura_id);
  end if;

  select jsonb_build_object(
    'escritorio', (select jsonb_build_object('nome', e.nome, 'cidade', e.cidade, 'uf', e.uf)
                     from app.escritorios e where e.id = s.escritorio_id),
    'documento', jsonb_build_object('id', s.documento_id, 'nome', s.nome_arquivo, 'descricao', s.descricao, 'sha256', s.documento_sha256),
    'assinatura', jsonb_build_object(
      'id', s.assinatura_id, 'status', s.assinatura_status,
      'assinado_em', s.assinatura_assinada_em, 'criado_em', s.assinatura_criada_em,
      'codigo_validacao', (select vd.codigo from app.validacoes_documento vd
                            where vd.assinatura_id = s.assinatura_id and vd.revogado_em is null
                            order by vd.criado_em desc limit 1)
    ),
    'signatario', jsonb_build_object(
      'id', s.id, 'nome', s.nome, 'ordem', s.ordem, 'estado', s.estado,
      'exige_documento', s.documento is not null,
      'expira_em', s.expira_em, 'vencido', s.expira_em <= now(),
      'assinado_em', s.assinado_em, 'recusado_em', s.recusado_em, 'recusa_motivo', s.recusa_motivo
    ),
    'signatarios', coalesce((
      select jsonb_agg(jsonb_build_object('nome', x.nome, 'ordem', x.ordem, 'estado', x.estado, 'assinado_em', x.assinado_em)
                       order by x.ordem, x.criado_em)
        from app.assinatura_signatarios x where x.assinatura_id = s.assinatura_id
    ), '[]'::jsonb)
  ) into v;
  return v;
end $$;

/** Arquivo PDF a assinar (ou o já assinado, quando concluído) para o portador do link. */
create or replace function portal.assinatura_arquivo(p_hash text)
  returns table (storage_key text, nome_arquivo text, mime_type text)
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
begin
  return query
    select d.storage_key, d.nome_arquivo, d.mime_type
      from app.assinatura_signatarios sg
      join app.assinaturas a on a.id = sg.assinatura_id and a.escritorio_id = sg.escritorio_id
      join app.documentos d on d.id = coalesce(a.documento_assinado_id, a.documento_id)
                           and d.escritorio_id = a.escritorio_id and d.excluido_em is null
     where sg.token_hash = p_hash and a.status <> 'cancelado';
end $$;

/** Registra o aceite do signatário com a prova do ato (IP, agente, data e sha-256 do PDF). */
create or replace function portal.assinatura_assinar(
  p_hash text, p_documento text, p_ip inet, p_agente text, p_sha256 char(64), p_rubrica text default null
) returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  s record;
  doc_limpo text;
  faltam integer;
begin
  select sg.id, sg.escritorio_id, sg.assinatura_id, sg.nome, sg.documento, sg.estado, sg.expira_em,
         a.status assinatura_status, a.documento_id, a.criado_por
    into s
    from app.assinatura_signatarios sg
    join app.assinaturas a on a.id = sg.assinatura_id and a.escritorio_id = sg.escritorio_id
   where sg.token_hash = p_hash
   for update of sg;
  if not found then return null; end if;

  if s.assinatura_status = 'cancelado' then
    return jsonb_build_object('ok', false, 'erro', 'Este pedido de assinatura foi cancelado pelo escritório.');
  end if;
  if s.assinatura_status = 'recusado' then
    return jsonb_build_object('ok', false, 'erro', 'Esta assinatura foi recusada e não está mais aberta.');
  end if;
  if s.estado = 'assinado' then
    return jsonb_build_object('ok', false, 'erro', 'Você já assinou este documento.');
  end if;
  if s.expira_em <= now() then
    update app.assinatura_signatarios set estado = 'expirado' where id = s.id;
    perform portal.sincronizar_signatarios_assinatura(s.assinatura_id);
    return jsonb_build_object('ok', false, 'erro', 'Este link venceu. Peça um novo ao escritório.');
  end if;

  if s.documento is not null then
    doc_limpo := regexp_replace(coalesce(p_documento, ''), '[^0-9]', '', 'g');
    if doc_limpo <> s.documento then
      return jsonb_build_object('ok', false, 'erro', 'O CPF ou CNPJ informado não confere com o cadastrado para este signatário.');
    end if;
  end if;

  update app.assinatura_signatarios
     set estado = 'assinado',
         aberto_em = coalesce(aberto_em, now()),
         assinado_em = now(),
         ip = p_ip,
         agente = nullif(left(coalesce(p_agente, ''), 400), ''),
         sha256_assinado = p_sha256,
         rubrica = nullif(p_rubrica, '')
   where id = s.id;

  perform portal.sincronizar_signatarios_assinatura(s.assinatura_id);
  perform audit.evento(s.escritorio_id, null, 'documento_assinado_sciadv', jsonb_build_object(
    'assinatura_id', s.assinatura_id, 'signatario_id', s.id, 'documento_id', s.documento_id, 'sha256', p_sha256
  ));

  select count(*) into faltam
    from app.assinatura_signatarios
   where assinatura_id = s.assinatura_id and estado <> 'assinado';

  return jsonb_build_object(
    'ok', true,
    'todos_assinaram', faltam = 0,
    'escritorio_id', s.escritorio_id,
    'assinatura_id', s.assinatura_id,
    'documento_id', s.documento_id,
    'criado_por', s.criado_por
  );
end $$;

/** Registra a recusa do signatário com motivo obrigatório. */
create or replace function portal.assinatura_recusar(
  p_hash text, p_motivo text, p_ip inet, p_agente text
) returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  s record;
  motivo text := trim(coalesce(p_motivo, ''));
begin
  select sg.id, sg.escritorio_id, sg.assinatura_id, sg.estado, sg.expira_em, a.status assinatura_status
    into s
    from app.assinatura_signatarios sg
    join app.assinaturas a on a.id = sg.assinatura_id and a.escritorio_id = sg.escritorio_id
   where sg.token_hash = p_hash
   for update of sg;
  if not found then return null; end if;

  if s.assinatura_status <> 'pendente' or s.estado not in ('pendente', 'aberto') then
    return jsonb_build_object('ok', false, 'erro', 'Esta assinatura não pode mais ser recusada.');
  end if;
  if s.expira_em <= now() then
    return jsonb_build_object('ok', false, 'erro', 'Este link venceu.');
  end if;
  if length(motivo) < 3 or length(motivo) > 1000 then
    return jsonb_build_object('ok', false, 'erro', 'Informe o motivo da recusa (mínimo 3 caracteres).');
  end if;

  update app.assinatura_signatarios
     set estado = 'recusado',
         recusado_em = now(),
         recusa_motivo = motivo,
         ip = p_ip,
         agente = nullif(left(coalesce(p_agente, ''), 400), '')
   where id = s.id;

  update app.assinaturas set status = 'recusado' where id = s.assinatura_id;
  perform portal.sincronizar_signatarios_assinatura(s.assinatura_id);
  perform audit.evento(s.escritorio_id, null, 'assinatura_recusada', jsonb_build_object(
    'assinatura_id', s.assinatura_id, 'signatario_id', s.id, 'motivo', motivo
  ));

  return jsonb_build_object('ok', true);
end $$;

/**
 * Validação pública do documento assinado pelo código XXXX-XXXX-XXXX.
 * Mostra o mínimo: escritório, data, hash e (só se autorizado) os nomes de quem assinou. Nunca
 * entrega o arquivo do documento. Se p_sha256 vier preenchido, diz se o arquivo confere.
 */
create or replace function portal.validar_documento(p_codigo text, p_sha256 text default null) returns jsonb
  language plpgsql security definer
  set search_path = pg_catalog, app
as $$
declare
  v record;
  hash_limpo text := nullif(lower(trim(coalesce(p_sha256, ''))), '');
  integro boolean := null;
begin
  select vd.id, vd.escritorio_id, vd.assinatura_id, vd.codigo, vd.sha256,
         vd.mostrar_signatarios, vd.conferencias, vd.revogado_em, vd.revogado_motivo, vd.criado_em
    into v
    from app.validacoes_documento vd
   where vd.codigo = upper(trim(p_codigo));
  if not found then return null; end if;

  if hash_limpo is not null then
    integro := (hash_limpo = lower(v.sha256));
  end if;

  update app.validacoes_documento
     set conferencias = conferencias + 1, ultima_conferencia_em = now()
   where id = v.id;

  perform audit.evento(v.escritorio_id, null, 'documento_validado', jsonb_build_object(
    'validacao_id', v.id, 'codigo', v.codigo, 'conferiu_arquivo', hash_limpo is not null, 'integro', integro
  ));

  return jsonb_build_object(
    'codigo', v.codigo,
    'emitido_em', v.criado_em,
    'sha256', v.sha256,
    'conferencias', v.conferencias + 1,
    'revogado_em', v.revogado_em,
    'revogado_motivo', v.revogado_motivo,
    'integro', integro,
    'mostrar_signatarios', v.mostrar_signatarios,
    'escritorio', (select jsonb_build_object('nome', e.nome, 'cidade', e.cidade, 'uf', e.uf)
                     from app.escritorios e where e.id = v.escritorio_id),
    'signatarios', case
      when v.mostrar_signatarios and v.assinatura_id is not null then coalesce((
        select jsonb_agg(jsonb_build_object('nome', sg.nome, 'assinado_em', sg.assinado_em) order by sg.ordem, sg.criado_em)
          from app.assinatura_signatarios sg
         where sg.assinatura_id = v.assinatura_id and sg.estado = 'assinado'
      ), '[]'::jsonb)
      else null end
  );
end $$;

revoke all on function
  portal.sincronizar_signatarios_assinatura(uuid),
  portal.assinatura_abrir(text),
  portal.assinatura_arquivo(text),
  portal.assinatura_assinar(text, text, inet, text, char(64), text),
  portal.assinatura_recusar(text, text, inet, text),
  portal.validar_documento(text, text)
from public;

grant execute on function
  portal.assinatura_abrir(text),
  portal.assinatura_arquivo(text),
  portal.assinatura_assinar(text, text, inet, text, char(64), text),
  portal.assinatura_recusar(text, text, inet, text),
  portal.validar_documento(text, text)
to sciadv_app, sciadv_worker;
