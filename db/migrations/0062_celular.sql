-- Celular e acesso (backlog 291 a 300).

-- 294: modo audiência: o resultado registrado no próprio compromisso.
alter table app.eventos add column if not exists resultado text check (resultado is null or length(resultado) between 3 and 5000);
alter table app.eventos add column if not exists realizado_em timestamptz;
alter table app.eventos add column if not exists resultado_por uuid;

-- 296: assinatura do cliente na tela do celular: o documento assinado aponta para o original.
alter table app.documentos add column if not exists assinado_na_tela_de uuid;
