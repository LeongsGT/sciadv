-- 0069_documentos_protocolo.sql
-- Documentos, arquivo e protocolo (backlog 419 a 425, 431 e 432).
--
-- O escritório que vive de papel tem três perguntas que nenhum sistema respondia aqui: onde está a
-- pasta física, quem tem poderes neste processo, e o que saiu no malote de hoje. Junto com elas
-- entram o timbre (o que sai impresso tem de parecer do escritório), o carimbo de páginas por
-- padrão cadastrado, e os dados do protocolo guardados com o comprovante — porque "cumprido" sem o
-- número do protocolo é uma afirmação que ninguém consegue conferir depois.

-- 1. Arquivo físico (422) -----------------------------------------------------------------------
-- Onde a pasta de papel está, de verdade: prédio, sala, armário, prateleira, caixa. O endereço é
-- livre em níveis porque cada escritório organiza o seu de um jeito, e uma coluna "localizacao"
-- de texto solto não permite listar "tudo que está no armário 3".
create table if not exists app.locais_arquivo (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 1 and 80),
  -- A filial no SciAdv é outro escritório do mesmo grupo, então a RLS já separa o arquivo de cada
  -- uma. O endereço aqui é para o outro caso: guarda terceirizada, depósito, a sala alugada.
  endereco       text check (endereco is null or length(trim(endereco)) between 3 and 300),
  -- Quem guarda, quando não é o próprio escritório.
  guardiao       text check (guardiao is null or length(trim(guardiao)) between 2 and 200),
  -- O caminho até a pasta, do mais geral para o mais específico: {'Sala 2','Armário 3','Prateleira B'}.
  caminho        text[] not null default '{}' check (array_length(caminho, 1) is null or array_length(caminho, 1) <= 6),
  -- Quantas pastas cabem; serve para avisar que o armário encheu, não para impedir.
  capacidade     integer check (capacidade is null or capacidade between 1 and 100000),
  observacao     text check (observacao is null or length(observacao) <= 1000),
  ativo          boolean not null default true,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, id),
  unique (escritorio_id, nome)
);

-- A pasta de papel. O protocolo (o código da etiqueta) é o que o QR Code carrega: quem acha a pasta
-- perdida em cima de uma mesa lê a etiqueta e descobre de quem é, sem precisar abrir.
create table if not exists app.pastas_fisicas (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  -- Código curto e legível, impresso na etiqueta junto do QR. Gerado pelo sistema, não digitado.
  codigo         text not null check (codigo ~ '^[A-Z0-9-]{4,20}$'),
  processo_id    uuid,
  pessoa_id      uuid,
  -- Pasta que não é de processo nem de cliente (contratos do escritório, documentos societários).
  descricao      text check (descricao is null or length(trim(descricao)) between 3 and 200),
  local_id       uuid,
  -- Quantos volumes a pasta tem: processo antigo vira três pastas, e elas andam juntas.
  volumes        integer not null default 1 check (volumes between 1 and 99),
  estado         text not null default 'no_lugar'
                 check (estado in ('no_lugar', 'emprestada', 'em_transito', 'arquivo_morto', 'devolvida_cliente', 'descartada')),
  -- Preenchido quando o estado é 'descartada': descarte de papel precisa de data e de motivo.
  descartada_em  date,
  descarte_motivo text check (descarte_motivo is null or length(trim(descarte_motivo)) between 3 and 500),
  observacao     text check (observacao is null or length(observacao) <= 1000),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  -- A pasta é de alguma coisa: de um processo, de um cliente, ou tem descrição própria.
  check (num_nonnulls(processo_id, pessoa_id, descricao) >= 1),
  check ((estado = 'descartada') = (descartada_em is not null)),
  check (estado <> 'descartada' or descarte_motivo is not null),
  unique (escritorio_id, id),
  unique (escritorio_id, codigo),
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, local_id) references app.locais_arquivo(escritorio_id, id) on delete set null
);

-- Quem pegou a pasta e quando devolve. É um histórico, e não um campo "com quem está": o campo
-- perderia justamente a informação que importa na auditoria — quem estava com ela em março.
create table if not exists app.pasta_emprestimos (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  pasta_id       uuid not null,
  -- Quem pegou: alguém da equipe, ou um terceiro nomeado (perito, cliente, correspondente).
  usuario_id     uuid,
  quem_externo   text check (quem_externo is null or length(trim(quem_externo)) between 3 and 200),
  retirada_em    timestamptz not null default now(),
  devolver_ate   date,
  devolvida_em   timestamptz,
  recebida_por   uuid,
  motivo         text check (motivo is null or length(motivo) <= 500),
  -- A volta tem informação própria ("voltou com a última folha rasgada"), que não é o motivo da
  -- saída. Sem coluna separada as duas acabariam concatenadas no mesmo campo.
  observacao_devolucao text check (observacao_devolucao is null or length(observacao_devolucao) <= 1000),
  criado_por     uuid not null default app.usuario_atual(),
  check (num_nonnulls(usuario_id, quem_externo) = 1),
  check (devolvida_em is null or devolvida_em >= retirada_em),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pasta_id) references app.pastas_fisicas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, usuario_id) references app.usuarios(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, recebida_por) references app.usuarios(escritorio_id, id) on delete set null
);

-- Uma pasta não pode estar emprestada a duas pessoas ao mesmo tempo.
create unique index if not exists pasta_emprestimo_aberto
  on app.pasta_emprestimos (escritorio_id, pasta_id) where devolvida_em is null;

create index if not exists pastas_por_local on app.pastas_fisicas (escritorio_id, local_id) where estado <> 'descartada';
create index if not exists pastas_por_processo on app.pastas_fisicas (escritorio_id, processo_id) where processo_id is not null;
create index if not exists emprestimos_a_devolver on app.pasta_emprestimos (escritorio_id, devolver_ate) where devolvida_em is null;

-- 2. Malote e protocolo físico (425) ------------------------------------------------------------
-- O que saiu do escritório em papel, com quem foi e o que voltou. O malote é a remessa; cada item
-- é uma peça, uma pasta ou um documento dentro dela.
create table if not exists app.malotes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  -- Número sequencial por escritório, para a equipe falar "o malote 42".
  numero         integer not null,
  destino        text not null check (length(trim(destino)) between 2 and 200),
  -- Quem levou: alguém da equipe, o correspondente, ou a transportadora.
  portador_id    uuid,
  portador_externo text check (portador_externo is null or length(trim(portador_externo)) between 3 and 200),
  especie        text not null default 'malote'
                 check (especie in ('malote', 'protocolo_balcao', 'correio', 'transportadora', 'motoboy')),
  -- Rastreio dos Correios ou da transportadora, quando houver.
  rastreio       text check (rastreio is null or length(trim(rastreio)) between 5 and 60),
  saiu_em        timestamptz not null default now(),
  previsto_para  date,
  voltou_em      timestamptz,
  recebido_por   uuid,
  estado         text not null default 'aberto'
                 check (estado in ('aberto', 'em_transito', 'entregue', 'voltou', 'extraviado')),
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (num_nonnulls(portador_id, portador_externo) = 1),
  check (voltou_em is null or voltou_em >= saiu_em),
  -- 'extraviado' precisa de explicação: é o estado que gera responsabilidade.
  check (estado <> 'extraviado' or observacao is not null),
  unique (escritorio_id, id),
  unique (escritorio_id, numero),
  foreign key (escritorio_id, portador_id) references app.usuarios(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, recebido_por) references app.usuarios(escritorio_id, id) on delete set null
);

create table if not exists app.malote_itens (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  malote_id      uuid not null,
  descricao      text not null check (length(trim(descricao)) between 3 and 300),
  processo_id    uuid,
  pasta_id       uuid,
  documento_id   uuid,
  -- O prazo que esta peça cumpre, quando é protocolo físico: fecha o laço com a baixa do prazo.
  prazo_id       uuid,
  -- O comprovante do balcão, digitalizado na volta.
  comprovante_id uuid,
  protocolado_em date,
  -- Número que o balcão deu ao protocolo físico.
  numero_protocolo text check (numero_protocolo is null or length(trim(numero_protocolo)) between 1 and 80),
  estado         text not null default 'pendente'
                 check (estado in ('pendente', 'protocolado', 'recusado', 'voltou_sem_protocolo')),
  motivo_recusa  text check (motivo_recusa is null or length(trim(motivo_recusa)) between 3 and 1000),
  criado_em      timestamptz not null default now(),
  -- Quem afirmou que isto foi protocolado, e quando. É o dado conferível do item: sem ele, a
  -- resposta para "quem disse que protocolou?" não está na tabela.
  atualizado_por uuid,
  atualizado_em  timestamptz not null default now(),
  check (estado <> 'recusado' or motivo_recusa is not null),
  check ((estado = 'protocolado') = (protocolado_em is not null)),
  unique (escritorio_id, id),
  foreign key (escritorio_id, malote_id) references app.malotes(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, pasta_id) references app.pastas_fisicas(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, prazo_id) references app.prazos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, comprovante_id) references app.documentos(escritorio_id, id) on delete set null,
  foreign key (escritorio_id, atualizado_por) references app.usuarios(escritorio_id, id) on delete set null
);

create index if not exists malote_itens_pendentes on app.malote_itens (escritorio_id, malote_id) where estado = 'pendente';
create index if not exists malotes_em_transito on app.malotes (escritorio_id, saiu_em desc) where voltou_em is null;

-- O número do malote é por escritório e não pode repetir nem com dois usuários salvando junto.
create or replace function app.proximo_numero_malote() returns trigger
language plpgsql security definer set search_path = pg_catalog, app as $$
begin
  if new.numero is null or new.numero = 0 then
    select coalesce(max(numero), 0) + 1 into new.numero
      from app.malotes where escritorio_id = new.escritorio_id;
  end if;
  return new;
end $$;

-- 3. Timbre e marca do escritório (423) ---------------------------------------------------------
-- O logo não vira coluna em app.escritorios porque é arquivo, e arquivo neste projeto mora cifrado
-- no disco com storage_key. Uma linha por escritório: o timbre é do escritório, não do usuário.
--
-- O nome da tabela não começa com "config_" de propósito: a exportação do escritório tira todas as
-- config_* por conterem credencial, e o timbre tem de ir no arquivo exportado — é identidade, não
-- segredo.
create table if not exists app.timbre (
  escritorio_id   uuid primary key default app.tenant_atual() references app.escritorios(id),
  logo_storage_key text unique,
  logo_mime       text check (logo_mime is null or logo_mime in ('image/png', 'image/jpeg', 'image/svg+xml')),
  logo_bytes      integer check (logo_bytes is null or logo_bytes between 1 and 2097152),
  logo_largura    integer check (logo_largura is null or logo_largura between 1 and 4000),
  logo_altura     integer check (logo_altura is null or logo_altura between 1 and 4000),
  -- Cabeçalho e rodapé de tudo que sai impresso. Texto, e não HTML: isto entra em PDF e em tela.
  cabecalho       text check (cabecalho is null or length(cabecalho) <= 500),
  rodape          text check (rodape is null or length(rodape) <= 500),
  -- Cor da marca, usada em filete e título. Hexadecimal para a tela e para o PDF concordarem.
  cor             text check (cor is null or cor ~ '^#[0-9A-Fa-f]{6}$'),
  -- Onde o timbre aparece. O escritório decide: tem quem não queira logo na petição.
  nas_impressoes  boolean not null default true,
  nos_relatorios  boolean not null default true,
  nas_pecas       boolean not null default false,
  atualizado_por  uuid,
  atualizado_em   timestamptz not null default now(),
  foreign key (escritorio_id, atualizado_por) references app.usuarios(escritorio_id, id) on delete set null,
  -- Logo é arquivo: ou tem tudo, ou não tem nada. Meia referência quebra a impressão em silêncio.
  check (num_nonnulls(logo_storage_key, logo_mime, logo_bytes) in (0, 3))
);

-- 4. Carimbo e numeração por padrão cadastrado (431) --------------------------------------------
-- A numeração do PDF de protocolo era fixa no código ("Página N de M", embaixo à direita). Aqui ela
-- vira cadastro, porque cada tribunal e cada sistema pede de um jeito, e o escritório é quem sabe
-- qual. O SciAdv não inventa o padrão de nenhum tribunal: nasce com dois pontos de partida óbvios
-- e quem cadastra é o escritório.
create table if not exists app.padroes_carimbo (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  nome           text not null check (length(trim(nome)) between 2 and 80),
  -- Em que sistema/tribunal este padrão é usado; livre porque o cadastro de perfis já é livre.
  sistema        text check (sistema is null or length(trim(sistema)) between 2 and 40),
  -- Campos aceitos: {n}, {total}, {inicio}, {prefixo}.
  formato        text not null default 'Página {n} de {total}' check (length(trim(formato)) between 1 and 120),
  canto          text not null default 'inferior_direito'
                 check (canto in ('inferior_direito', 'inferior_esquerdo', 'inferior_centro', 'superior_direito', 'superior_esquerdo')),
  -- Em pontos PDF (1/72 de polegada).
  margem         numeric(6, 2) not null default 16 check (margem between 0 and 200),
  tamanho_fonte  numeric(5, 2) not null default 8 check (tamanho_fonte between 4 and 48),
  primeiro_numero integer not null default 1 check (primeiro_numero between 1 and 1000000),
  -- Páginas que não recebem carimbo (capa, índice) e que também não consomem número.
  pular_paginas  integer[] not null default '{}',
  prefixo        text check (prefixo is null or length(prefixo) <= 80),
  padrao         boolean not null default false,
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (escritorio_id, id),
  unique (escritorio_id, nome)
);

-- Um padrão preferido por escritório, não dois.
create unique index if not exists carimbo_padrao_unico
  on app.padroes_carimbo (escritorio_id) where padrao;

-- 5. Dados do protocolo junto do comprovante (424) ----------------------------------------------
-- A baixa do prazo já exige comprovante, e já tem o escape registrado (gestor + justificativa).
-- O que faltava era o dado conferível: o número que o sistema do tribunal devolveu, em que sistema,
-- e quando. Sem isso o comprovante é um PDF que ninguém cruza com nada.
alter table app.prazos add column if not exists numero_protocolo text;
alter table app.prazos add column if not exists protocolo_sistema text;
alter table app.prazos add column if not exists protocolado_em timestamptz;
-- Protocolo físico: aponta o item do malote que levou a peça ao balcão. A chave é composta, como
-- todas as outras daqui: sem ela a coluna aceitaria o id de um item de outro escritório, e qualquer
-- junção futura atravessaria a fronteira entre inquilinos.
alter table app.prazos add column if not exists malote_item_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'prazos_malote_item_fk') then
    alter table app.prazos add constraint prazos_malote_item_fk
      foreign key (escritorio_id, malote_item_id) references app.malote_itens(escritorio_id, id) on delete set null;
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'prazos_numero_protocolo_tamanho') then
    alter table app.prazos add constraint prazos_numero_protocolo_tamanho
      check (numero_protocolo is null or length(trim(numero_protocolo)) between 1 and 80);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'prazos_protocolo_sistema_tamanho') then
    alter table app.prazos add constraint prazos_protocolo_sistema_tamanho
      check (protocolo_sistema is null or length(trim(protocolo_sistema)) between 2 and 40);
  end if;
end $$;

-- Pasta física ligada ao processo: atalho para "onde está o papel deste caso".
create index if not exists prazos_sem_dados_protocolo
  on app.prazos (escritorio_id, data_vencimento)
  where status = 'cumprido' and numero_protocolo is null;

-- 6. Assinatura pelo próprio SciAdv (420) -------------------------------------------------------
-- A assinatura por serviço de fora (ZapSign) já existe. Esta é a do próprio SciAdv: um link por
-- signatário, que abre uma página aberta, mostra o documento e colhe o aceite. Vale para contrato e
-- procuração do dia a dia; não substitui o certificado ICP-Brasil onde o tribunal o exige.
alter table app.assinaturas drop constraint if exists assinaturas_provedor_check;
alter table app.assinaturas add constraint assinaturas_provedor_check
  check (provedor in ('zapsign', 'manual', 'sciadv'));

-- Um signatário, um link. O token nunca é guardado: só o sha-256 dele, como em todo link aberto
-- deste projeto (portal do cliente, canal de denúncia).
create table if not exists app.assinatura_signatarios (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  assinatura_id  uuid not null,
  nome           text not null check (length(trim(nome)) between 3 and 200),
  email          text check (email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  telefone       text check (telefone is null or telefone ~ '^[0-9+() -]{8,20}$'),
  -- O documento de quem assina, conferido na página: a pessoa digita e o sistema compara.
  documento      text check (documento is null or documento ~ '^[0-9]{11,14}$'),
  token_hash     text not null unique,
  expira_em      timestamptz not null,
  ordem          smallint not null default 1 check (ordem between 1 and 20),
  estado         text not null default 'pendente'
                 check (estado in ('pendente', 'aberto', 'assinado', 'recusado', 'expirado')),
  aberto_em      timestamptz,
  assinado_em    timestamptz,
  recusado_em    timestamptz,
  recusa_motivo  text check (recusa_motivo is null or length(trim(recusa_motivo)) between 3 and 1000),
  -- A prova do ato: quem abriu, de onde, com que navegador, e o hash do PDF no momento da assinatura.
  ip             inet,
  agente         text check (agente is null or length(agente) <= 400),
  sha256_assinado char(64),
  -- O desenho do traço, quando a pessoa assina com o dedo ou o mouse. Imagem pequena, em base64.
  rubrica        text check (rubrica is null or length(rubrica) <= 200000),
  criado_em      timestamptz not null default now(),
  check ((estado = 'assinado') = (assinado_em is not null)),
  check ((estado = 'recusado') = (recusado_em is not null)),
  check (estado <> 'recusado' or recusa_motivo is not null),
  -- Assinado sem o hash do documento é assinatura que não prova nada: o PDF pode ter mudado depois.
  check (estado <> 'assinado' or sha256_assinado is not null),
  unique (escritorio_id, id),
  foreign key (escritorio_id, assinatura_id) references app.assinaturas(escritorio_id, id) on delete cascade
);

create index if not exists signatarios_pendentes
  on app.assinatura_signatarios (escritorio_id, expira_em) where estado in ('pendente', 'aberto');

-- Validação pública do documento assinado: o código impresso no rodapé do PDF. Quem recebe o
-- documento confere sem ter conta, e o que a página mostra é o mínimo — se mostrasse o documento,
-- o código viraria um link de acesso ao acervo.
create table if not exists app.validacoes_documento (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  documento_id   uuid not null,
  assinatura_id  uuid,
  -- Curto e legível ao telefone, impresso no documento. Não é segredo: é identificador público.
  codigo         text not null check (codigo ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  sha256         char(64) not null,
  -- O que a página aberta pode dizer. Nome do escritório e data sempre; o resto o escritório decide.
  mostrar_signatarios boolean not null default true,
  conferencias   integer not null default 0,
  ultima_conferencia_em timestamptz,
  revogado_em    timestamptz,
  revogado_motivo text check (revogado_motivo is null or length(trim(revogado_motivo)) between 3 and 500),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  check ((revogado_em is null) = (revogado_motivo is null)),
  unique (escritorio_id, id),
  unique (codigo),
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, assinatura_id) references app.assinaturas(escritorio_id, id) on delete set null
);

-- 7. Procurações e substabelecimentos (421) ----------------------------------------------------
-- Quem tem poderes em cada processo. Hoje o texto dos poderes só existe dentro do modelo, e o
-- sistema não sabe responder "falta procuração neste caso" — que é a pergunta que faz perder prazo.
create table if not exists app.procuracoes (
  id             uuid primary key default gen_random_uuid(),
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  especie        text not null default 'procuracao'
                 check (especie in ('procuracao', 'substabelecimento')),
  -- Quem outorga: o cliente. No substabelecimento, quem substabelece é um advogado nosso.
  pessoa_id      uuid,
  outorgante_nome text check (outorgante_nome is null or length(trim(outorgante_nome)) between 3 and 200),
  -- Substabelecimento: de qual procuração ele deriva, e se há reserva de poderes.
  origem_id      uuid,
  com_reserva    boolean,
  -- Para quem vão os poderes: gente da equipe e/ou advogado de fora, nomeado.
  outorgados     jsonb not null default '[]',
  -- Os poderes concedidos, por código. 'ad_judicia' é o do art. 105 do CPC; os especiais vêm à parte
  -- porque é a falta deles que invalida o ato (confessar, transigir, receber, dar quitação).
  poderes        text[] not null default '{}',
  poderes_texto  text check (poderes_texto is null or length(poderes_texto) <= 4000),
  -- Geral (vale para todos os processos do cliente) ou restrita aos processos vinculados.
  abrangencia    text not null default 'geral' check (abrangencia in ('geral', 'processos')),
  assinada_em    date,
  valida_ate     date,
  -- O PDF assinado. Procuração sem documento é anotação, e o sistema diz isso na tela.
  documento_id   uuid,
  estado         text not null default 'vigente'
                 check (estado in ('rascunho', 'aguardando_assinatura', 'vigente', 'revogada', 'vencida', 'substituida')),
  revogada_em    date,
  revogacao_motivo text check (revogacao_motivo is null or length(trim(revogacao_motivo)) between 3 and 1000),
  observacao     text check (observacao is null or length(observacao) <= 2000),
  criado_por     uuid not null default app.usuario_atual(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  check (num_nonnulls(pessoa_id, outorgante_nome) >= 1),
  check ((especie = 'substabelecimento') = (origem_id is not null)),
  check (especie <> 'substabelecimento' or com_reserva is not null),
  check ((estado = 'revogada') = (revogada_em is not null)),
  check (estado <> 'revogada' or revogacao_motivo is not null),
  check (valida_ate is null or assinada_em is null or valida_ate >= assinada_em),
  check (jsonb_typeof(outorgados) = 'array'),
  unique (escritorio_id, id),
  foreign key (escritorio_id, pessoa_id) references app.pessoas(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, origem_id) references app.procuracoes(escritorio_id, id) on delete restrict,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null
);

-- Em que processos a procuração restrita vale.
create table if not exists app.procuracao_processos (
  escritorio_id  uuid not null default app.tenant_atual() references app.escritorios(id),
  procuracao_id  uuid not null,
  processo_id    uuid not null,
  juntada_em     date,
  -- O documento da juntada no processo, quando protocolada.
  documento_id   uuid,
  criado_em      timestamptz not null default now(),
  primary key (escritorio_id, procuracao_id, processo_id),
  foreign key (escritorio_id, procuracao_id) references app.procuracoes(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, processo_id) references app.processos(escritorio_id, id) on delete cascade,
  foreign key (escritorio_id, documento_id) references app.documentos(escritorio_id, id) on delete set null
);

create index if not exists procuracoes_vencendo
  on app.procuracoes (escritorio_id, valida_ate) where estado = 'vigente' and valida_ate is not null;
create index if not exists procuracoes_por_pessoa
  on app.procuracoes (escritorio_id, pessoa_id) where estado = 'vigente';

-- 8. Validade de documento (432) ---------------------------------------------------------------
-- Certidão, procuração e contrato vencem. A validade da certidão já existia em app.certidoes; aqui
-- ela passa a valer para qualquer documento do acervo, com aviso antes de vencer.
alter table app.documentos add column if not exists valido_ate date;
alter table app.documentos add column if not exists validade_avisada_em date;

create index if not exists documentos_vencendo
  on app.documentos (escritorio_id, valido_ate)
  where valido_ate is not null and excluido_em is null;

-- 9. Gatilhos, RLS e permissões ----------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['locais_arquivo', 'pastas_fisicas', 'pasta_emprestimos', 'malotes',
                           'malote_itens', 'timbre', 'padroes_carimbo', 'assinatura_signatarios',
                           'validacoes_documento', 'procuracoes', 'procuracao_processos'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('drop policy if exists isolamento_escritorio on app.%I', t);
    execute format('create policy isolamento_escritorio on app.%I using (escritorio_id = app.tenant_atual()) with check (escritorio_id = app.tenant_atual())', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_app', t);
    execute format('grant select, insert, update, delete on app.%I to sciadv_worker', t);
  end loop;
  foreach t in array array['locais_arquivo', 'pastas_fisicas', 'malotes', 'malote_itens', 'padroes_carimbo', 'procuracoes'] loop
    execute format('drop trigger if exists %I_atualizado on app.%I', t, t);
    execute format('create trigger %I_atualizado before update on app.%I for each row execute function app.tocar_atualizado_em()', t, t);
  end loop;
  -- A pasta que saiu, o malote que se extraviou, a procuração e o documento assinado são prova:
  -- ficam na trilha. O timbre também, porque muda a cara de tudo que o escritório emite.
  foreach t in array array['pastas_fisicas', 'pasta_emprestimos', 'malotes', 'malote_itens', 'procuracoes',
                           'assinatura_signatarios', 'validacoes_documento', 'timbre'] loop
    execute format('drop trigger if exists auditoria on app.%I', t);
    execute format('create trigger auditoria after insert or update or delete on app.%I for each row execute function audit.registrar()', t);
  end loop;
end $$;

drop trigger if exists malote_numero on app.malotes;
create trigger malote_numero before insert on app.malotes
  for each row execute function app.proximo_numero_malote();

-- O timbre, a estrutura do arquivo e o padrão de carimbo são decisão do escritório: todo mundo lê
-- (quem imprime precisa do timbre, quem procura a pasta precisa do local), a gestão é que muda.
do $$
declare t text;
begin
  foreach t in array array['timbre', 'locais_arquivo', 'padroes_carimbo'] loop
    execute format('drop policy if exists so_gestao on app.%I', t);
    execute format($q$create policy so_gestao on app.%I as restrictive
      using (true) with check (app.papel_atual() in ('socio_admin', 'coordenador'))$q$, t);
    -- `with check` vale para insert e update; quem manda no delete é o `using`. Sem esta segunda
    -- política, qualquer papel apagaria a linha — e apagar é mais grave do que alterar.
    -- Ela é `for delete` de propósito: um `using` restritivo geral tiraria também o select, e todo
    -- mundo precisa ler o timbre para imprimir e o local para achar a pasta.
    execute format('drop policy if exists so_gestao_apagar on app.%I', t);
    execute format($q$create policy so_gestao_apagar on app.%I as restrictive for delete
      using (app.papel_atual() in ('socio_admin', 'coordenador'))$q$, t);
  end loop;
end $$;

-- Revogar a validação de um documento já entregue é dizer ao mundo que aquele PDF não vale mais:
-- é ato de gestão, como a revogação da procuração.
drop policy if exists so_gestao on app.validacoes_documento;
create policy so_gestao on app.validacoes_documento as restrictive
  using (true)
  with check (revogado_em is null or app.papel_atual() in ('socio_admin', 'coordenador'));
-- Apagar a validação é pior do que revogá-la: o código impresso no documento deixa de fechar e não
-- fica registro nenhum de que alguém decidiu isso.
drop policy if exists so_gestao_apagar on app.validacoes_documento;
create policy so_gestao_apagar on app.validacoes_documento as restrictive for delete
  using (app.papel_atual() in ('socio_admin', 'coordenador'));

-- 10. Eventos de auditoria novos ---------------------------------------------------------------
-- A lista é fechada de propósito: evento com nome errado tem de estourar na hora, e não virar uma
-- linha que ninguém encontra depois. Por isso a função é reescrita inteira a cada migração.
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
                    'documento_ia', 'documento_assinado_icp',
                    'processo_aberto', 'quebra_do_vidro', 'cofre_uso', 'documento_descartado', 'codigo_recuperacao_usado',
                    'codigos_recuperacao_gerados', 'auditoria_exportada', 'incidente_registrado',
                    -- Áreas do direito (backlog 361 a 385)
                    'acordo_descumprido', 'cumprimento_aberto', 'lote_para_protocolo', 'triagem_aplicada',
                    -- Cliente empresa (backlog 386 a 400)
                    'aprovacao_cliente',
                    -- Documentos, arquivo e protocolo (backlog 419 a 434)
                    'documento_assinado_sciadv', 'documento_validado', 'procuracao_revogada',
                    'pasta_emprestada', 'malote_extraviado', 'assinatura_recusada') then
    raise exception 'Evento de auditoria desconhecido: %', p_acao using errcode = '22023';
  end if;
  if app.tenant_atual() is not null and p_escritorio is distinct from app.tenant_atual() then
    raise exception 'Evento de outro escritório' using errcode = '42501';
  end if;
  insert into audit.logs (escritorio_id, usuario_id, ip, tabela, registro_id, operacao, depois)
  values (p_escritorio, coalesce(app.usuario_atual(), p_usuario), app.ip_atual(), 'acesso',
          coalesce(p_usuario::text, p_detalhe->>'pessoa_id', '-'), 'EVENTO',
          jsonb_build_object('acao', p_acao) || coalesce(p_detalhe, '{}'::jsonb));
  perform audit.conferir_comportamento(p_escritorio, coalesce(app.usuario_atual(), p_usuario), p_acao);
end $$;
