-- 0025_modelos_busca.sql
-- Documentos e modelos (backlog 76, 77, 78): modelos de peças e contratos com campos automáticos,
-- modelos padrão (procuração, contrato de honorários, declaração, substabelecimento) e busca
-- pelo texto de dentro dos documentos.

-- Cidade do escritório (para "Belo Horizonte, 29 de novembro de 2026" nos documentos).
alter table app.escritorios
  add column if not exists cidade text check (cidade is null or length(cidade) between 2 and 80),
  add column if not exists uf app.uf;

-- 1. Modelos ----------------------------------------------------------------------
-- escritorio_id nulo = modelo padrão do SciAdv (todos leem, ninguém altera; dá para duplicar).
create table if not exists app.modelos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid references app.escritorios(id),
  codigo         text unique,                         -- só nos padrão
  nome           text not null check (length(trim(nome)) between 3 and 120),
  categoria      text not null check (categoria in ('procuracao', 'contrato', 'peticao', 'declaracao', 'notificacao', 'outro')),
  descricao      text check (descricao is null or length(descricao) <= 300),
  conteudo       text not null check (length(conteudo) between 10 and 200000),
  ativo          boolean not null default true,
  criado_por     uuid,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);
create unique index if not exists modelos_nome on app.modelos (coalesce(escritorio_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(nome)) where ativo;
drop trigger if exists modelos_atualizado on app.modelos;
create trigger modelos_atualizado before update on app.modelos for each row execute function app.tocar_atualizado_em();
drop trigger if exists auditoria on app.modelos;
create trigger auditoria after insert or update or delete on app.modelos for each row execute function audit.registrar();

alter table app.modelos enable row level security;
alter table app.modelos force row level security;
drop policy if exists leitura on app.modelos;
create policy leitura on app.modelos for select using (escritorio_id is null or escritorio_id = app.tenant_atual());
drop policy if exists insercao on app.modelos;
create policy insercao on app.modelos for insert with check (escritorio_id = app.tenant_atual());
drop policy if exists alteracao on app.modelos;
create policy alteracao on app.modelos for update using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual());
grant select, insert, update on app.modelos to sciadv_app;
revoke delete on app.modelos from sciadv_app;
grant select on app.modelos to sciadv_worker;

-- Modelos padrão (backlog 77). Linhas começando com "# " saem centralizadas em negrito; **texto** sai em negrito.
insert into app.modelos (codigo, nome, categoria, descricao, conteudo) values
('procuracao_ad_judicia', 'Procuração ad judicia et extra', 'procuracao', 'Poderes gerais para o foro e poderes especiais usuais.', $m$# PROCURAÇÃO AD JUDICIA ET EXTRA

**OUTORGANTE:** {{cliente.qualificacao}}.

**OUTORGADO(S):** {{advogado.nome}}, advogado(a), inscrito(a) na {{advogado.oab}}, integrante de {{escritorio.nome}}{{escritorio.cnpj_texto}}, onde recebe intimações.

**PODERES:** pelo presente instrumento, o(a) outorgante nomeia e constitui o(s) outorgado(s) seu(s) procurador(es), conferindo-lhe(s) os poderes da cláusula ad judicia et extra para o foro em geral, em qualquer juízo, instância ou tribunal, podendo propor as ações competentes e defendê-lo(a) nas contrárias, seguindo umas e outras até final decisão, usando os recursos legais e acompanhando-os, e ainda os poderes especiais para confessar, reconhecer a procedência do pedido, transigir, desistir, renunciar ao direito sobre o qual se funda a ação, receber, dar quitação, firmar compromisso e substabelecer, com ou sem reserva de poderes, nos termos do art. 105 do Código de Processo Civil.

**FINALIDADE ESPECÍFICA:** {{processo.finalidade}}

{{local_data}}

_______________________________________________
{{cliente.nome}}
$m$),
('contrato_honorarios', 'Contrato de prestação de serviços advocatícios', 'contrato', 'Contrato de honorários com valor fixo e/ou percentual de êxito, ligado ao contrato cadastrado no Financeiro.', $m$# CONTRATO DE PRESTAÇÃO DE SERVIÇOS ADVOCATÍCIOS

**CONTRATANTE:** {{cliente.qualificacao}}.

**CONTRATADO(S):** {{escritorio.nome}}{{escritorio.cnpj_texto}}, neste ato representado por {{advogado.nome}}, inscrito(a) na {{advogado.oab}}.

As partes acima identificadas têm entre si justo e contratado o seguinte:

**CLÁUSULA 1ª – DO OBJETO.** O presente contrato tem por objeto a prestação de serviços advocatícios ao(à) CONTRATANTE, consistentes em: {{contrato.descricao}}. {{processo.descricao}}

**CLÁUSULA 2ª – DOS HONORÁRIOS.** Pelos serviços, o(a) CONTRATANTE pagará ao(s) CONTRATADO(S) {{contrato.honorarios_texto}}

**CLÁUSULA 3ª – DAS DESPESAS.** Custas processuais, emolumentos, perícias, deslocamentos e demais despesas necessárias ao andamento do serviço correm por conta do(a) CONTRATANTE e não estão incluídas nos honorários.

**CLÁUSULA 4ª – DOS HONORÁRIOS DE SUCUMBÊNCIA.** Os honorários de sucumbência eventualmente fixados pertencem ao(s) CONTRATADO(S), nos termos do art. 23 da Lei nº 8.906/1994, sem prejuízo dos honorários aqui contratados.

**CLÁUSULA 5ª – DAS OBRIGAÇÕES DO(A) CONTRATANTE.** O(A) CONTRATANTE se compromete a fornecer documentos e informações verdadeiros e completos, nos prazos solicitados, e a manter seus dados de contato atualizados.

**CLÁUSULA 6ª – DA RESCISÃO.** Este contrato pode ser rescindido por qualquer das partes, mediante comunicação por escrito, ficando devidos os honorários proporcionais aos serviços já prestados.

**CLÁUSULA 7ª – DO FORO.** Fica eleito o foro da comarca de {{escritorio.cidade}} para dirimir dúvidas oriundas deste contrato.

E, por estarem assim justas e contratadas, as partes assinam o presente em duas vias de igual teor.

{{local_data}}

_______________________________________________
{{cliente.nome}}
CONTRATANTE

_______________________________________________
{{advogado.nome}} – {{advogado.oab}}
CONTRATADO
$m$),
('declaracao_hipossuficiencia', 'Declaração de hipossuficiência', 'declaracao', 'Para o pedido de gratuidade da justiça (art. 98 e 99 do CPC).', $m$# DECLARAÇÃO DE HIPOSSUFICIÊNCIA ECONÔMICA

{{cliente.qualificacao}}, DECLARA, para os fins dos arts. 98 e 99 do Código de Processo Civil, que não possui condições de arcar com as custas e despesas processuais e com os honorários advocatícios sem prejuízo do próprio sustento e do de sua família, razão pela qual requer os benefícios da gratuidade da justiça.

Declara, ainda, estar ciente de que a falsidade desta declaração sujeita o(a) declarante às sanções civis e criminais cabíveis.

{{local_data}}

_______________________________________________
{{cliente.nome}}
$m$),
('substabelecimento', 'Substabelecimento com reserva de poderes', 'procuracao', 'Transfere os poderes da procuração a outro advogado, mantendo os do substabelecente.', $m$# SUBSTABELECIMENTO COM RESERVA DE PODERES

{{advogado.nome}}, advogado(a), inscrito(a) na {{advogado.oab}}, substabelece, COM RESERVA DE IGUAIS PODERES, ao(à) Dr(a). ______________________________, inscrito(a) na OAB/__ sob o nº ________, os poderes que lhe foram conferidos por {{cliente.nome}} nos autos do processo nº {{processo.numero}}, em trâmite perante {{processo.vara}}.

{{local_data}}

_______________________________________________
{{advogado.nome}} – {{advogado.oab}}
$m$)
on conflict (codigo) do update set nome = excluded.nome, categoria = excluded.categoria, descricao = excluded.descricao, conteudo = excluded.conteudo;

-- 2. Busca dentro dos documentos ------------------------------------------------------
-- Sem acento e em minúsculas, para "peticao" achar "petição" (o PGlite não tem a extensão unaccent).
create or replace function app.sem_acento(t text) returns text
  language sql immutable parallel safe
as $$
  select translate(lower(coalesce(t, '')), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')
$$;

alter table app.documentos
  add column if not exists texto text,
  add column if not exists texto_status text check (texto_status is null or texto_status in ('extraido', 'sem_texto', 'erro', 'nao_suportado')),
  add column if not exists texto_extraido_em timestamptz;
alter table app.documentos drop column if exists busca;
alter table app.documentos add column busca tsvector generated always as (
  to_tsvector('simple', app.sem_acento(coalesce(nome_arquivo, '') || ' ' || coalesce(descricao, '') || ' ' || left(coalesce(texto, ''), 900000)))
) stored;
create index if not exists documentos_busca on app.documentos using gin (busca);
