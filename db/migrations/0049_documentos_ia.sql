-- Documentos e IA (backlog 161 a 170).

-- Até aqui só textos públicos do processo iam para a IA. Rascunho, resumo, revisão de contrato e
-- perguntas ao acervo mandam o conteúdo de documentos do escritório: fica desligado até o sócio
-- ligar, sabendo disso. Cada envio fica na auditoria.
alter table app.config_ia add column if not exists enviar_documentos boolean not null default false;

-- 165: pastas e etiquetas; 162 e 167: resultado da IA guardado; 163: número da versão atual;
-- 161: rascunho da IA marcado até alguém revisar; 170: dados da assinatura com certificado.
alter table app.documentos
  add column if not exists pasta text check (pasta is null or length(pasta) between 1 and 80),
  add column if not exists etiquetas text[] not null default '{}',
  add column if not exists versao integer not null default 1 check (versao >= 1),
  add column if not exists resumo_ia text check (resumo_ia is null or length(resumo_ia) <= 20000),
  add column if not exists resumo_ia_em timestamptz,
  add column if not exists revisao_ia jsonb,
  add column if not exists revisao_ia_em timestamptz,
  add column if not exists rascunho_ia boolean not null default false,
  add column if not exists revisado_por uuid,
  add column if not exists revisado_em timestamptz,
  add column if not exists assinatura_icp jsonb;
create index if not exists documentos_etiquetas on app.documentos using gin (etiquetas);
create index if not exists documentos_pasta on app.documentos (escritorio_id, pasta) where pasta is not null;

-- 163: versões anteriores. A linha de app.documentos é sempre a versão atual (as listas não mudam);
-- ao enviar uma nova, a anterior vem para cá com o arquivo e o texto de então.
create table if not exists app.documento_versoes (
  id              uuid primary key default gen_random_uuid(),
  escritorio_id   uuid not null default app.tenant_atual() references app.escritorios(id),
  documento_id    uuid not null references app.documentos(id) on delete cascade,
  versao          integer not null check (versao >= 1),
  nome_arquivo    text not null,
  storage_key     text not null,
  mime_type       text not null,
  tamanho_bytes   bigint not null,
  sha256          text not null,
  texto           text,
  enviado_por     uuid,
  enviado_em      timestamptz not null,
  substituida_em  timestamptz not null default now(),
  substituida_por uuid default app.usuario_atual(),
  nota            text check (nota is null or length(nota) <= 500),
  unique (documento_id, versao)
);
alter table app.documento_versoes enable row level security;
alter table app.documento_versoes force row level security;
drop policy if exists isolamento_escritorio on app.documento_versoes;
create policy isolamento_escritorio on app.documento_versoes
  using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
-- Sigilo: só vê as versões quem vê o documento (que já respeita o sigilo do processo).
drop policy if exists sigilo_interno on app.documento_versoes;
create policy sigilo_interno on app.documento_versoes as restrictive
  using (exists (select 1 from app.documentos d where d.id = documento_id));
grant select, insert on app.documento_versoes to sciadv_app;
grant select on app.documento_versoes to sciadv_worker;

-- 167: pontos de atenção do escritório na revisão de contratos (o sócio edita em Configurações).
alter table app.escritorios add column if not exists pontos_revisao_contrato text[] not null default array[
  'Partes corretamente qualificadas (nome, CPF/CNPJ, endereço, representante)',
  'Objeto claro e delimitado',
  'Valor, forma e prazo de pagamento',
  'Multa por atraso ou descumprimento (percentual e limite legal)',
  'Juros e índice de correção monetária',
  'Prazo de vigência, renovação e rescisão (aviso prévio e multa rescisória)',
  'Responsabilidades e limitação de responsabilidade',
  'Confidencialidade e proteção de dados pessoais (LGPD)',
  'Foro de eleição ou cláusula arbitral',
  'Assinaturas, testemunhas e data'
]::text[];

-- Auditoria: envio de documento para a IA e assinatura com certificado entram na lista fechada.
create or replace function audit.evento(p_escritorio uuid, p_usuario uuid, p_acao text, p_detalhe jsonb default null) returns void
  language plpgsql security definer
  set search_path = pg_catalog, app, audit
as $$
begin
  if p_acao not in ('login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado', '2fa_desligado', 'sessoes_encerradas',
                    'exportacao_completa', 'exportacao_cliente', 'acesso_externo_recusado', 'offline_sincronizado',
                    'portal_acesso', 'portal_documento',
                    'documento_aberto', 'sessao_encerrada', 'login_suspeito', 'passkey_adicionada', 'passkey_removida',
                    'titular_relatorio', 'titular_eliminado', 'guarda_eliminada', 'somente_leitura_recusado',
                    'documento_ia', 'documento_assinado_icp') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
end $$;
