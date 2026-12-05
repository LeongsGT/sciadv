-- Celular e acesso (backlog 291 a 300).

-- 294: modo audiência: o resultado registrado no próprio compromisso.
alter table app.eventos add column if not exists resultado text check (resultado is null or length(resultado) between 3 and 5000);
alter table app.eventos add column if not exists realizado_em timestamptz;
alter table app.eventos add column if not exists resultado_por uuid;

-- 296: assinatura do cliente na tela do celular: o documento assinado aponta para o original.
alter table app.documentos add column if not exists assinado_na_tela_de uuid;

-- Cadeia da auditoria (backlog 271): o número do registro sai do "default" antes da trava, e com
-- duas gravações ao mesmo tempo (PostgreSQL de verdade) a ordem dos números podia diferir da ordem
-- da cadeia, e a verificação acusava quebra. O número agora é tirado já dentro da trava.
create or replace function audit.encadear() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, audit
as $$
begin
  -- Um registro por vez em cada escritório, para a cadeia não bifurcar.
  perform pg_advisory_xact_lock(hashtext('audit:' || coalesce(new.escritorio_id::text, '-')));
  new.id := nextval(pg_get_serial_sequence('audit.logs', 'id'));
  select l.hash into new.hash_anterior from audit.logs l
   where l.escritorio_id is not distinct from new.escritorio_id order by l.id desc limit 1;
  new.hash := audit.hash_registro(new.hash_anterior, new);
  return new;
end $$;
