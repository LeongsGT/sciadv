# SciAdv: como o sistema é montado

Guia para quem for manter o projeto. Para o que o sistema faz, veja `docs/BACKLOG.md`,
`docs/BACKLOG-2.md`, `docs/BACKLOG-3.md` e `docs/BACKLOG-4.md`. Por que é assim: `docs/decisoes/`. Como contribuir:
`CONTRIBUTING.md`.

## Visão geral

```
apps/desktop   App Windows (Electron): sobe banco, API e web como processos filhos
apps/web       Interface (Next.js 16, App Router, Server Actions)
apps/api       API (NestJS 12, ESM), a única que fala com o banco
apps/e2e       Testes no navegador (Playwright)
packages/prazos Motor de cálculo de prazos (sem dependências; testes próprios)
packages/contratos Tipos das respostas da API, usados pela API e pela web (só tipos)
db/            Migrações SQL, sementes de demonstração e o servidor do banco (PGlite)
scripts/       Montagem do pacote do desktop
deploy/        Versão hospedada: Dockerfile e docker-compose (PostgreSQL, migrações, API, web)
```

Caminho de um pedido: navegador → web (Next, porta 3000 ou 47800) → API (127.0.0.1, porta
livre) → banco (PGlite, 127.0.0.1). Só a web fica exposta na rede. A API e o banco escutam
apenas no próprio computador.

## Banco (`db/`)

- **PGlite** (Postgres em WebAssembly) dentro do processo do banco. Aceita **uma conexão por vez**.
  Na API, `PG_POOL_MAX` é 1.
- **Migrações** em `db/migrations/NNNN_nome.sql`. São aplicadas em ordem, uma vez só, e não podem
  ser editadas depois de publicadas. Use sempre `create ... if not exists` e
  `drop ... if exists` antes de recriar.
- `pnpm db:verificar` testa um banco novo e a atualização a partir da versão 0.2.1.
- Cada arquivo de migração roda numa transação junto com o registro dele: se o processo cair no meio,
  o arquivo roda inteiro na próxima abertura (`db/tests/quedas.mjs` derruba a migração e o backup de propósito).
- **PostgreSQL de verdade** (opcional, escritórios maiores): `SCIADV_POSTGRES_URL` no processo do banco
  (`db/scripts/postgres.mjs`) aplica as migrações e não abre o PGlite. A API usa a mesma URL, com mais
  conexões. O CI roda a API inteira contra o PostgreSQL 18. Veja `docs/POSTGRES.md`.
- **Backup** (`db/scripts/backup.mjs`, processo do banco):
  - diário, ou a cada N horas (`agenda-backup.json`);
  - ficam todos os das últimas 48 horas e o último de cada dia por 14 dias;
  - teste de restauração mensal num PGlite separado (`teste-restauracao.json`).
- **Segurança no banco**:
  - RLS em toda tabela de escritório, com a política `isolamento_escritorio`, e camadas
    restritivas por cima: `sigilo_interno` (processo sigiloso), `so_gestao` (financeiro),
    `so_dono` (agenda externa, celular).
  - Papéis: `sciadv_app` (pedidos de usuário, com RLS) e `sciadv_worker` (rotinas do sistema,
    com `BYPASSRLS`).
  - Funções `SECURITY DEFINER` para o que precisa passar da RLS de forma controlada: login,
    portal do cliente, "está configurado?".
- **Auditoria**:
  - O gatilho `audit.registrar()` grava as alterações.
  - `audit.evento(escritorio, usuario, acao, detalhe)` grava os eventos de acesso, a partir de uma
    lista fechada de ações. A versão mais recente da lista está na última migração que recria a
    função. Para incluir uma ação, recrie a função com a lista inteira.

## API (`apps/api`)

- **Contexto**:
  - `ContextoGuard` lê o token (`Authorization: Bearer`) e confere se a pessoa está ativa, se a
    sessão foi encerrada e a política de acesso de fora.
  - `banco.comEscritorio(ctx, fn)` abre a transação com o escritório e a pessoa: a RLS vale.
  - `banco.comoSistema(fn)` é para as rotinas do sistema.
- **Regra de ouro (uma conexão por vez)**: nunca abra uma conexão dentro de outra, e nunca chame a
  internet com a conexão aberta. O padrão é ler, fechar, chamar o serviço de fora e só então gravar.
  Veja `financeiro/cobrancas.service.ts`.
- **Rotinas em segundo plano**: `alertas/vigia.service.ts` roda a cada 5 minutos
  (`SCIADV_VIGIA_INTERVALO_MS`). Ele cuida de:
  - prazos e escalonamento;
  - captura do DJEN e diários;
  - andamentos do DataJud e da consulta pública do eSAJ;
  - e-mails;
  - texto e OCR dos documentos;
  - cobranças e notas (Asaas);
  - assinaturas (ZapSign);
  - agendas externas;
  - inteiro teor;
  - avisos no celular.
- **Segredos** guardados no banco (SMTP, IA, Asaas, ZapSign, Google/Microsoft, VAPID) são cifrados
  com `cifra.ts` (AES-256-GCM, chave derivada do segredo do servidor e da finalidade). Eles ficam
  fora da exportação de dados (`exportacao.controller.ts`, lista `FORA`).
- **Arquivos** em `SCIADV_ARQUIVOS_DIR`, cifrados (`arquivos.ts`). Para gravar um arquivo que veio
  de fora (inteiro teor, contrato assinado), use `documentos/salvar.ts`.
- **Rotinas de fundo**: toda rotina nova passa por `RotinasService` (`infra/rotinas.service.ts`).
  Ele registra o início, o fim e o erro em `app.rotinas` (painel de saúde em Servidor e dados) e
  nunca roda a mesma rotina duas vezes ao mesmo tempo.
- **Sessões** (`auth/sessoes.ts`): cada login abre uma linha em `auth.sessoes`, e o token leva o id
  dela. O guard confere a sessão (cache de 15 s), o acesso temporário (`acesso_ate`) e o modo somente
  leitura. Emita token sempre com `abrirSessao`, nunca com `emitirToken` direto. A web repassa o
  aparelho e o IP do navegador em `x-sciadv-ua` e `x-sciadv-ip`.
- **Chave de segurança** (`seguranca/passkeys.ts`, SimpleWebAuthn): a web manda a origem do navegador,
  que vira o RP ID; IP não serve.
- **LGPD** (`lgpd/lgpd.controller.ts`):
  - os motivos de guarda e a eliminação ficam em funções do banco: `app.motivos_guarda_titular`,
    `app.eliminar_titular` e `app.eliminar_guarda`;
  - a API apaga os arquivos devolvidos em todo lugar (`EliminacaoService`);
  - a trilha de auditoria só aceita redação controlada (`sciadv.redigindo`).
- **Prazos**: o cálculo e o recálculo ficam em `prazos/calculo.service.ts`, usado pela tela e pelo calendário. Uma data nova no
  calendário (feriado, portaria) recalcula sozinha os prazos atingidos. O catálogo de feriados (`ref.feriados_catalogo`,
  `calendario/catalogo.ts`) só vale depois de importado, e o histórico do prazo sai da auditoria (`app.historico_prazo`).
- **Alertas fora do escritório**:
  - plantão e WhatsApp: `alertas/plantao.ts`, com `SCIADV_WHATSAPP_URL` nos testes;
  - caixa IMAP de intimações: `captura/caixa-email.ts`, com IMAP falso nos testes;
  - sugestão de prazo pela IA: `IaService.sugerirPendentes`.
- **Processos e tribunais**:
  - `andamentos/esaj.ts` lê a página da consulta pública do eSAJ (sem banco, testada em `processos2.test.ts`);
    `andamentos.service.ts` junta DataJud e eSAJ e grava só os andamentos mais novos;
  - `processos.vinculo` separa a carteira dos processos só acompanhados, que ficam fora dos relatórios e do painel;
  - `app.processo_provisoes` guarda, por gatilho, cada mudança de risco, provisão e chance de êxito;
  - `processos/visoes.controller.ts`: linha do tempo, árvore, provisões, jurisprudência guardada e o pacote do protocolo
    (`protocolo.ts` divide os PDFs pelo limite de cada sistema);
  - `calculos/calculo.ts` faz o cálculo judicial sem banco; `IndicesService` busca os índices no Banco Central e guarda em `ref.indices`.
- **Documentos e IA**:
  - `documentos/acervo.controller.ts` (prefixos `documento/` e `acervo/`, para não colidir com `/documentos/:id/arquivo`): ficha,
    pasta e etiquetas, versões (`app.documento_versoes`: a linha de `app.documentos` é sempre a versão atual), comparação
    (`comparar.ts`), Word para PDF (`word-pdf.ts`: LibreOffice se houver, `SCIADV_SOFFICE`; senão conversão própria), assinatura A1
    (`icp.ts`, `@signpdf`; certificado e senha só na memória) e digitalização (`imagensParaPdf` em `processos/protocolo.ts`);
  - `ia/ia-documentos.service.ts`: rascunho de peça, resumo, revisão de contrato e pergunta ao acervo. Só com
    `config_ia.enviar_documentos` ligado pelo sócio; cada envio vira o evento `documento_ia` na auditoria. As respostas são lidas em
    `ia/respostas.ts` (sem banco);
  - modelos: blocos `{{#se}}` em `modelos/preencher.ts` (`resolverCondicoes`) e prévia em `POST /modelos/previa`.
- **Financeiro (segunda rodada)**: `financeiro/financeiro2.controller.ts`.
  - Contas sem banco em `analise.ts` (conciliação, DRE, fluxo projetado, rateio, CSV do contador), `ofx.ts` e `regua.ts`;
  - `financeiro-rotinas.service.ts`: régua de cobrança (rotina `regua_cobranca`, 8h às 20h, `app.lembretes_cobranca` evita repetir) e
    mensalidades recorrentes do Asaas (rotina `assinaturas_asaas`, antes da consulta das cobranças);
  - tabelas novas (0050): `extrato_itens`, `honorarios_previstos`, `valores_hora`, `fatura_horas`, `centros_custo`, `lancamento_centros`,
    `metas_financeiras`, `adiantamentos`; todas só da gestão. O adiantamento é dinheiro do cliente: fica fora da DRE.
- **Clientes e atendimento**:
  - `clientes/relacionamento.controller.ts` (escritório) e `clientes/publico.controller.ts` (sem login: pré-cadastro, portal, avaliação,
    página `/e/<endereço>` e avisos do WhatsApp). O público passa pelo papel do sistema, sempre filtrado pelo escritório do link ou do
    endereço, com limite de tentativas no `EstadoService`;
  - `clientes/relacionamento.service.ts`: envio por portal, e-mail e WhatsApp (texto livre só até 24h depois da mensagem do cliente),
    alertas para quem cuida do cliente e as rotinas `avisos_cliente` e `datas_clientes`; contas sem banco em `clientes/atendimento.ts`;
  - o aviso do WhatsApp chega pelo web (`/publico/whatsapp/<escritório>`), que repassa os bytes à API; a assinatura é conferida com o
    `rawBody` do Nest;
  - tabelas novas (0051): `pre_cadastros`, `mensagens_cliente`, `avisos_cliente`, `pesquisas_nps`, `datas_cliente`, `agenda_publica`.
- **Equipe e gestão**: `equipe/`.
  - Ausências: o gatilho `app.desviar_ausente` (prazos e tarefas) troca o responsável pelo substituto; sem substituto, alerta à gestão;
  - carteira: a política restritiva `carteira` em `app.processos` (função `app.processo_na_carteira`) vale para tudo o que pende do
    processo; `pessoas` e `intimacoes` têm a sua para quem só vê os atribuídos (correspondente externo);
  - API pública: `api-publica.controller.ts` (`/v1`, guarda `ChaveApiGuard`), repassada pelo web em `/api/v1/...`;
  - Teams e Slack: rotina `chat` (`chat.service.ts`); filiais: `escritorios.grupo_id`; importação de outros sistemas: `importar-outros.ts`.
- **Estado temporário** (logins com Google/Microsoft em andamento, limites de tentativas) fica no
  banco (`estado.ts`, `app.estado_temporario`), não na memória da API.
- **Infraestrutura** (`infra/` e `backups/`):
  - **saúde do servidor**: disco, tamanho do banco, filas e rotinas;
  - **avisos aos sócios**: disco quase cheio, backup atrasado ou com falha, teste de restauração e
    cópia externa;
  - **cópia externa cifrada** (`backups/copia-externa.ts`, `formato-copia.ts`, `destinos.ts`): pasta
    ou S3, com a senha da cópia;
  - **anexos no S3** (`infra/anexos-nuvem.service.ts`): a leitura cai para o S3 em `arquivos.ts`;
  - **compactação** de andamentos antigos (`app.andamentos_compactados`).
  - O cliente S3 é próprio (`s3.ts`, assinatura V4, sem o SDK da AWS).
  - A configuração da instalação fica em `app.config_instalacao`, com os segredos cifrados.
  - Com `SCIADV_HOSPEDADO=sim`, essas telas não aparecem.
- **Integrações, terceira rodada** (migração 0061, `integracoes/integracoes3*.ts`):
  - e-mail no processo: `processos.codigo_email`; a leitura da caixa (`captura/caixa-email.ts`) acha o código no
    endereço ("+p-código") ou no assunto ("[P-código]") e guarda o .eml e os anexos nos documentos;
  - webhooks: `app.emitir_evento` põe na fila (`app.webhook_entregas`), por gatilhos em `intimacoes` e `lancamentos`
    e pela rotina `webhooks` (prazo vencendo); a entrega assina com HMAC (`assinarWebhook`) e recusa rede interna;
  - API pública: `/v1/openapi.json` (`equipe/openapi.ts`, aberta), `/v1/eventos`, `/v1/webhooks` e `/v1/ligacoes`;
  - Correios: token pelo cartão de postagem e rastreio (`rastrear`, rotina `correios`); boletim com consentimento
    em `pessoas.boletim_*` e saída por `app.sair_do_boletim`.
- **Segurança, terceira rodada** (migração 0060, `seguranca/seguranca3*.ts`):
  - `audit.logs` encadeada: o gatilho `audit.encadear` (com trava por escritório) grava `hash_anterior` e `hash`
    (`audit.hash_registro`); `audit.verificar_cadeia` refaz a cadeia;
  - comportamento fora do padrão em `audit.conferir_comportamento`, chamada por `audit.evento` (eventos
    `documento_aberto`, `processo_aberto` e `login`), com limites em `escritorios.alerta_comportamento`;
  - quebra do vidro em `app.quebrar_vidro` (SECURITY DEFINER): acesso em `processo_acessos` com `expira_em`,
    respeitado pela política `sigilo_interno`;
  - cofre (`app.cofre`, senha cifrada com `cifrar(…, 'cofre')`), retenção (`app.retencao_documentos`, `app.descartes`),
    códigos de recuperação (`auth.codigos_recuperacao`, só hash), política por papel (`app.politicas_papel`, lida por
    `auth.minha_seguranca` e `app.politica_senha_papel`) e incidentes (`app.incidentes`);
  - CI: `scripts/auditoria-dependencias.mjs` com `.github/dependencias-aceitas.json`; varredura das rotas em
    `apps/api/test/rotas.ts` (lista revisada das públicas em `rotas.test.ts` e chamada sem login no e2e).
- **Indicadores e relatórios, terceira rodada** (migração 0059, `relatorios/indicadores*.ts`):
  - histórico de fases em `app.processo_fases`, gravado pelo gatilho `app.registrar_fase` (SECURITY DEFINER);
  - jurimetria pelos andamentos: do primeiro andamento à primeira sentença (códigos de julgamento da TPU ou o texto);
  - contingências pelo CPC 25 (`classificarContingencias`); relatório da carteira (`relatorioCarteira` e
    `planilhaCarteira`, em `relatorios.controller.ts`) reaproveitado nos envios ao cliente e nos relatórios salvos,
    sempre montado com a pessoa que configurou (as permissões e o sigilo dela valem);
  - rotinas `relatorios_clientes`, `resumo_semanal`, `relatorios_salvos` e `exportacao_bi` (com `SCIADV_BI_DIR`);
    a primeira passada de cada uma só marca o período, para não disparar e-mails ao ligar;
  - `GET /v1/bi/<conjunto>.csv` na API pública; o e-mail aceita anexos;
  - `portal.dados` traz o resumo, a fase e `processos.proximo_passo_cliente`.
- **Financeiro, terceira rodada** (migração 0058, `financeiro/gestao*.ts`):
  - aprovação de contas a pagar pelo gatilho `app.lancamentos_aprovacao` (a partir de
    `escritorios.aprovacao_despesas_acima`; a baixa de despesa pendente ou recusada é recusada pelo banco);
    boleto em `lancamentos.boleto_storage_key`; aviso de vencimento pela rotina `contas_pagar`;
  - fechamento do mês pelo gatilho `app.lancamentos_fechamento`: nada pago em mês de `app.meses_fechados` muda
    com usuário na sessão (as rotinas do sistema ficam de fora); só o sócio reabre;
  - impostos (`impostosDoMes`), risco de inadimplência, distribuição de lucros e fatura do cartão são funções puras
    em `financeiro/gestao.ts`; o relatório mensal aos sócios é a rotina `relatorio_financeiro`;
  - honorários por fase: o gatilho em `processos.fase` chama `app.faturar_fase` (SECURITY DEFINER), que lança a
    receita mesmo quando quem muda a fase não vê o financeiro;
  - o identificador do Pix (`txidDoLancamento`) no extrato aponta a cobrança na conciliação.
- **Produção jurídica** (migração 0057):
  - peças (`documentos/pecas.controller.ts`, `app.pecas` e `app.pecas_versoes`): criadas em branco ou de um
    modelo preenchido com `valoresDosCampos`; cada salvamento com mudança é uma versão; Word por `gerarDocx`;
  - conferência da peça sem IA em `documentos/conferir-peca.ts` (número, partes, juízo, marcas, pedidos,
    valor da causa, assinatura); com a IA, `IaService.perguntar` devolve pontos em JSON;
  - biblioteca do escritório (`app.biblioteca`, busca `tsvector` sem acento mais etiquetas); julgados do
    processo copiados para ela;
  - protocolo (`processos/protocolo-pecas.controller.ts`): `juntarPdfs` (índice e "Página N de M") e
    `dividirPdf` pelo limite do sistema; Word em PDF/A-2b só com LibreOffice (`wordParaPdf(..., { pdfa })`);
    listas de conferência por tipo de peça (`app.checklists_protocolo`, `app.protocolo_conferencias`);
  - alvarás (`processos/alvaras.controller.ts`, `app.alvaras`): os honorários do levantamento viram receita
    `exito` já paga; o dinheiro do cliente não é receita nem despesa do escritório;
  - pedidos de documentos (`clientes/pedidos-documentos.controller.ts`, `app.pedidos_documentos` e itens):
    o envio pelo portal com `itemId` baixa o item e, no último, conclui e avisa quem pediu.
- **Prazos e intimações, terceira rodada** (migração 0056):
  - prescrição e decadência: motor em `packages/prazos/src/material.ts` (CC, art. 132; interrupção,
    suspensão; decadência sem nenhuma das duas), tabela `app.prescricoes`, rotas em `prazos/prescricoes.controller.ts`
    e avisos 180/90/30/7 dias pelo vigia;
  - ciência no portal (`cienciaNoPortal`, Lei 11.419/2006, art. 5º) para intimações com `origem = 'portal'`
    (`intimacoes/portal.controller.ts`), com aviso 2 dias antes da ciência automática;
  - taxa de acerto: o prazo criado da intimação guarda a sugestão (`prazos.sugestao`, `sugestao_resultado`);
  - `app.gerar_calendario_nacional(ano)` gera os feriados nacionais, a Sexta-feira Santa e o recesso de
    qualquer ano; a rotina "feriados" garante o ano seguinte e pede a revisão em novembro (`app.calendario_revisoes`);
  - pauta semanal (`GET /agenda/pauta`, tela `/imprimir/pauta`) e lembrete de audiência por e-mail
    (`agenda/pauta.ts`, `app.lembretes_evento`, opcional por escritório).
- **Operação** (`infra/operacao.ts`, `infra/registro.ts`, migração 0055):
  - **registro**: com `SCIADV_LOG_DIR`, cada mensagem da API vira uma linha JSON em `api.jsonl`, com rodízio
    por tamanho (5 arquivos de 5 MB); a tela Servidor e dados lê com filtro (`GET /servidor/registro`);
  - **reinícios**: o app de desktop (`apps/desktop/src/vigia.cjs`) reinicia a API ou a web que parou ou não
    respondeu 3 vezes (até 5 por hora) e registra em `logs/reinicios.jsonl`;
  - **histórico das rotinas** em `app.rotinas_execucoes` (60 dias);
  - **integridade** semanal: `app.conferir_integridade()` lê todas as tabelas e lista índices inválidos;
  - **modo manutenção** (`app.config_instalacao`, chave `manutencao`): aviso para a equipe e bloqueio das
    gravações pelo `ManutencaoGuard` global (503). O desktop bloqueia antes de instalar uma atualização
    (`POST /servidor/manutencao/atualizacao` com `SCIADV_SEGREDO_INTERNO`) e a API nova libera ao subir;
  - **métricas** Prometheus em `GET /metricas`, só com `SCIADV_METRICAS_TOKEN` (cabeçalho `Authorization: Bearer`);
  - **limites do plano** em `app.limites_escritorio`, conferidos por gatilho no banco (pessoas e
    armazenamento) e no `IaService` (pedidos por mês, `app.ia_uso`); o operador define com
    `PUT /plataforma/escritorios/:id/limites` e o segredo interno;
  - **relatório mensal** da saúde por e-mail aos sócios (rotina `relatorio_saude`);
  - **arquivo morto**: `app.arquivar_processo()` compacta os andamentos e guarda o texto dos documentos em
    `app.documentos_texto_arquivado`; reativar o processo devolve tudo (gatilho `tirar_do_arquivo_morto`).
- **Implantação** (`infra/implantacao.ts`, migração 0054):
  - primeiros passos e validações em uso real, com as marcas do sócio em `app.implantacao_marcas`;
  - termos de uso (`TERMOS_VERSAO`; aceites em `app.termos_aceites`; a web leva a `/termos` enquanto
    faltar o aceite) e novidades da versão (`app.novidades_vistas`; conteúdo em `apps/web/src/lib/novidades.ts`);
  - `app.apagar_demonstracao()` (só o papel de sistema) apaga o escritório de demonstração inteiro,
    descobrindo a ordem pelas chaves estrangeiras. Depois disso, `aplicarPendentes` registra sem rodar
    os arquivos novos de `db/dev`;
  - computador novo: `onboarding/copias` e `onboarding/trazer` trazem a cópia externa sem login,
    só enquanto não há escritório de verdade.
- **Validação** (`infra/sugestoes.ts`, `infra/conferencia.ts`):
  - **Enviar sugestão**: fica em `app.sugestoes`, com diagnóstico opcional, e é encaminhada para
    `SCIADV_FEEDBACK_URL` (webhook) e/ou `SCIADV_SUPORTE_EMAIL` pela rotina `sugestoes`;
  - **conferência da captura**: depois das 7h, consulta de novo o DJEN (por OAB) e o DataJud (amostra
    de 15 processos) do dia anterior, grava em `app.conferencias_captura`, recaptura o que faltou e
    avisa a gestão. `SCIADV_CONFERENCIA=desligada` desliga a rodada automática (testes).
- **Atendimento e captação** (`atendimento/`, backlog 301 a 320):
  - **Conversa** (`app.conversas`) é a unidade da caixa: uma por pessoa e canal enquanto não for
    resolvida (índice parcial `conversas_abertas`). A escrita passa só por `atendimento/conversas.ts`
    (funções soltas, sem serviço, para o WhatsApp, o portal, o e-mail e a tela usarem o mesmo caminho
    sem os serviços dependerem um do outro). Conversa resolvida há menos de 7 dias reabre; mais velha
    que isso, começa outra.
  - **Mensagem de número desconhecido** não é descartada: `receberWhatsapp` cria a pessoa e a
    oportunidade no funil e liga a conversa a ela.
  - **Rotina `atendimento`** (`AtendimentoService.atenderPendentes`, uma por rodada do vigia, nesta
    ordem): resposta fora do horário, triagem pela IA, distribuição (rodízio), aviso de demora na
    primeira resposta, retomada do lead parado, proposta vencida e pedido de nota.
  - **Lógica sem banco** em `atendimento/atendimento.ts` (testada em `atendimento.test.ts`): horário
    no fuso do escritório, parâmetros do modelo da Meta, rodízio, score do caso, régua de retomada e
    a conferência da publicidade pelo Provimento 205/2021.
  - **Tempo de primeira resposta** sai das mensagens (primeira entrada e a primeira saída depois
    dela), não de um contador: `primeira_em` na conversa só marca a espera em curso.
  - **Fora da janela de 24 horas** o WhatsApp recusa texto livre: o envio vai por
    `app.modelos_whatsapp` (nome e texto como estão na Meta) por `RelacionamentoService.enviarModelo`.
  - **Proposta** (`app.propostas`, até 3 opções) e **nota do atendimento** (`app.avaliacoes_atendimento`)
    são respondidas sem login, pelo token guardado em hash, como o portal: `publico.controller.ts`
    consulta pelo papel do sistema (não por função `security definer`, que a RLS forçada bloquearia).
    As páginas são `/proposta/[token]` e `/nota/[token]`, liberadas em `src/proxy.ts`.
  - **Fechar a proposta** cria contrato, entrada, parcelas e a comissão do parceiro: exige
    `app.pode('financeiro')`, conferido na rota com mensagem própria antes de o banco recusar.
  - `SCIADV_ATENDIMENTO_TESTE=sim` encolhe as esperas (meta em segundos, nota 2 s depois de resolver),
    só nos testes.
- **IA que trabalha** (`ia/`, backlog 321 a 340):
  - **Toda chamada diz para que serve** (`recurso`, lista em `ia/custo.ts`). Daí saem o modelo
    (`app.ia_modelos`, com o padrão por tarefa), o esforço, o registro em `app.ia_chamadas` (quem,
    quanto, quantos tokens, quanto tempo) e o corte pelo teto do mês. Sem preço cadastrado
    (`app.ia_precos`), o custo fica em branco de propósito: o SciAdv não inventa preço.
  - **IA no servidor do escritório**: `config_ia.base_url` + `modelo_local`. O SDK aponta para lá
    (`baseURL`), então o servidor precisa atender a mesma API de mensagens.
  - **Copiloto** (`ia/copiloto.ts` e `copiloto.service.ts`): a IA NÃO escreve SQL. Ela escolhe pelo
    nome uma das consultas prontas do catálogo; o SciAdv roda essa consulta com
    `comEscritorio(ctx)`, então a RLS decide o que a pessoa vê; depois a IA escreve a resposta só
    com as linhas que voltaram. As linhas vão para a IA sem ids, e as fontes clicáveis saem delas.
    O teste `e2e-ia.test.ts` roda todas as consultas do catálogo contra o banco.
  - **Regras do escritório** (`ia/regras.ts` e `regras.service.ts`): cada gatilho tem uma consulta
    de fatos dos últimos N dias; a mesma consulta serve ao teste contra o passado (sem executar) e
    à rotina. `app.regras_execucoes` tem unique (regra, alvo): uma regra nunca age duas vezes no
    mesmo fato. As ações são criar tarefa, avisar, etiquetar e trocar o responsável — nada de prazo
    nem de dinheiro.
  - **Resumos** (`ia/resumos.service.ts`): o do processo guarda até onde leu (`resumo_ia_ate`) e só
    se refaz com andamento novo; o da semana nasce na segunda, a partir do que de fato andou.
  - **Acerto da IA** (`app.ia_conferencias`): toda vez que alguém confirma ou corrige uma sugestão
    (triagem do atendimento, polegar do copiloto), vira amostra. Abaixo de 60% em 10 amostras, a
    coordenação é avisada. A sugestão de prazo (235) entra na mesma tela pela coluna
    `prazos.sugestao_resultado`.
  - **O que a IA não faz** está em `ia/limites.ts`, cada linha apontando a trava no código.
- **Produtividade e equipe** (`equipe/`, backlog 341 a 360):
  - **Pontos**: `app.tipos_tarefa` guarda o peso de cada tipo; `app.tarefas.pontos` é o peso
    congelado no momento da criação, para mudar a tabela depois não reescrever o passado. Um
    gatilho em `app.escritorios` cria a lista padrão para escritório novo
    (`app.tipos_tarefa_padrao`), porque a migração roda antes de existir escritório.
  - **Meta**: a comparação é sempre com o esperado **até aqui** (`situacao()` em `equipe/pontos.ts`),
    nunca com a meta do mês inteiro.
  - **Peso contra tempo real** (`ajustarPesos`): a sugestão iguala a "pontos por hora" do
    escritório, e só sai com 5 ou mais tarefas cronometradas.
  - **O dia** (`montarDia`): o inadiável (prazo de hoje ou atrasado) entra sempre, mesmo estourando
    a capacidade, e o estouro é dito; o resto entra até encher.
  - **Bônus** (`dividirBonus`): mistura pontos e prazos no prazo nos pesos escolhidos, e a sobra do
    arredondamento vai para a maior parte, para a soma fechar com o total.
  - **Delegação com aceite** (358): `tarefas.delegada_em/por` e `aceita_em`; a rotina `equipe`
    devolve ao delegante o que ninguém aceitou dentro de `config_equipe.aceite_horas`.
  - **Foco** (348): `app.foco` com validade; o envio de push pula quem está em foco, menos no
    nível crítico. O sino continua recebendo tudo.
  - **Retrabalho** (354) sai de dados que já existiam: `tarefas.devolucoes`, `tarefas.devolvida_em`
    e `prazos.reaberto_em`.
  - A rotina `equipe` (uma por volta do vigia) devolve delegação sem aceite, e avisa meta muito
    fora, jornada estourada e carteira acima do teto — cada aviso uma vez por semana ou por mês.
- **Áreas do direito** (`areas/`, backlog 361 a 385):
  - **Os cálculos são funções puras** (`areas/previdenciario.ts`, `trabalhista.ts`, `alimentos.ts`,
    `penal.ts`, `custas.ts`, `acordos.ts`): o banco guarda a entrada e a memória de cálculo em
    `app.calculos` (agora com `tipo`), para o resultado ser sempre reproduzível. Todo caso de
    referência está escrito à mão em `test/areas.test.ts`, com a lei de onde saiu.
  - **O que o SciAdv não afirma**: tabela de custas (`app.tabela_custas`), tabela de honorários da
    OAB (`app.tabela_honorarios`) e piso/teto do INSS dos anos futuros nascem **vazios de
    propósito** — muda por tribunal, por seccional e por ano. Sem a tabela carregada, o cálculo
    diz que não há base, em vez de devolver número inventado. `ref.indices_tribunal` é a exceção:
    são regras com fonte pública (Lei 14.905/2024, ADCs 58 e 59, EC 113/2021), e vêm no sistema.
  - **Previdenciário**: `periodosUnidos()` resolve concomitância (tempo sobreposto conta uma vez);
    `diasNo()` conta as duas pontas, como o INSS conta; a conversão de tempo especial soma o
    acréscimo à parte, para a memória mostrar de onde veio. `regras()` devolve todas as regras com
    exigência, o que tem e o que falta — nenhuma é "a melhor", quem assina escolhe.
  - **Trabalhista**: o aviso indenizado projeta o contrato (CLT, art. 487, § 1º), e os avos do 13º
    e das férias contam até o fim da projeção. O saldo de salário é limitado ao salário do mês: a
    divisão é sempre por 30, e um mês de 31 dias daria mais que o salário sem o limite.
  - **Acordo** é objeto próprio (`app.acordos` + parcelas + garantias), não um lançamento no
    financeiro: a baixa para 'quitado' é automática quando a última parcela cai, e desfazer a baixa
    volta para 'em_curso'.
  - **Cumprimento de sentença** reusa `PrazosCalculoService` para o prazo de 15 dias úteis do
    art. 523; `processos.cumprimento_iniciado_em` impede abrir duas vezes.
  - **Os cadastros das áreas** (373 a 383) têm um controlador só, dirigido pelo catálogo em
    `areas/registros.ts`: as dez áreas pedem a mesma coisa (cadastrar, listar, alterar, apagar,
    avisar do vencimento) e só os campos mudam. O que não está no catálogo não entra no SQL. No
    **cadastro**, campo vazio fica de fora do insert (para o valor padrão da coluna valer); na
    **alteração**, vazio é apagar.
  - **Massificado**: o item do lote passa por 'gerada' antes de 'protocolada' — nada sai para o
    tribunal sem alguém dizer que conferiu. `preencherLinha()` é substituição própria, separada da
    do modelo de peça (`modelos/preencher.ts`), porque ali os campos são uma lista fixa do sistema
    e aqui são as colunas que o escritório pôs na planilha.
  - **Triagem** (`casa()`) procura texto contido, sem acento e sem caixa, e **não** é expressão
    regular de propósito: quem escreve a regra é o advogado, e uma expressão errada some com
    andamento que importa. `app.andamentos.lido_em/lido_por/etiquetas` guardam o resultado.
- **Cliente empresa e jurídico interno** (`empresa/`, backlog 386 a 400):
  - **Uma tabela para as três diretrizes** (`app.diretrizes_cliente`, espécies `faturamento`, `peca`
    e `aprovacao`): o cliente empresa manda as três por escrito, e elas são lidas nos três momentos
    em que importam — apontar hora, conferir peça, pedir autorização. A regra do tipo de tarefa
    vence a regra geral (`conferirApontamento`), para "pago tudo, menos reunião interna" funcionar.
  - **A hora não é apagada**: quando a diretriz diz que o cliente não paga, o apontamento entra com
    `faturavel = false` e `diretriz_motivo` preenchido. O escritório precisa saber onde o tempo foi;
    o cliente é que não paga por ele.
  - **O relógio do prazo combinado** (`empresa/sla.ts`): por padrão conta **só o expediente**,
    porque é o que o cliente entende por "retorno em 4 horas" — um pedido das 17h vence na manhã
    seguinte. `soExpediente: false` troca para relógio corrido. A apuração devolve os casos que
    estouraram, e não só a média.
  - **A primeira resposta é marcada pelo sistema**, no primeiro `PATCH /demandas/:id`. Um campo para
    preencher à mão viraria o número que o escritório quer mostrar.
  - **LEDES 1998B** (`empresa/ledes.ts`): texto separado por barra vertical, 24 campos, cada linha
    fechada em `[]`. `limpar()` tira a barra e a quebra de linha do texto livre (e normaliza o
    espaço), senão a descrição quebra o arquivo. O que o SciAdv não inventa: `LAW_FIRM_ID`,
    `CLIENT_ID`, `CLIENT_MATTER_ID` e os códigos UTBMS — a conferência diz quais faltam.
  - **O portal da empresa é função à parte** (`portal.empresa()`), e não um campo a mais em
    `portal.dados()`: a pessoa física não deve nem receber esses blocos. A escrita de fora (o
    cliente autorizando) passa por `portal.decidir_aprovacao()`, que só mexe no que é dele e só
    enquanto está pendente.
  - **Canal de denúncia**: o endereço é guardado como hash (igual ao portal); o protocolo vem de
    `gen_random_uuid()` (e **não** de `gen_random_bytes()`, que exigiria a extensão pgcrypto); e a
    RLS deixa a denúncia só para o sócio administrador e para quem está apurando. O relatório do
    canal é agregado de propósito.
  - **Armadilha dos schemas**: as funções do schema `portal` chamadas pelas páginas abertas entram
    pelo papel do sistema (`comoSistema` → `sciadv_worker`), não pelo papel da web. Precisam de
    `grant usage on schema portal` **e** `grant execute` para os dois papéis.
  - **Comparar texto com array em SQL**: `f.risco = any((select arr from x))` não existe quando a
    subconsulta devolve o array inteiro numa linha; o certo é `(select arr from x) @> array[f.risco]`.
  - A reunião de carteira congela a pauta no `jsonb` quando é marcada, e o compromisso `nosso` vira
    tarefa de verdade (`reuniao_compromissos.tarefa_id`).
- **Financeiro avançado** (`financeiro/`, backlog 401 a 418):
  - **Dígito verificador de boleto** (`financeiro/boleto.ts`): módulo 10 por campo da linha
    digitável e módulo 11 geral. A regra do módulo 11 é sobre o **resto**, e não sobre a subtração:
    resto 0 ou 1 dá dígito 1. Escrita como `11 - soma % 11` ela devolve 11 — dois algarismos — e
    corrompe o código em silêncio. Há um teste que varre 200 campos justamente para isso.
  - **O fator de vencimento virou**: a contagem desde 07/10/1997 chegou a 9999 em 21/02/2025 e
    voltou para 1000. O mesmo fator vale hoje para duas datas a 9000 dias uma da outra, então
    `vencimentoDoFator` escolhe a candidata mais próxima da data de referência e avisa quando ainda
    assim fica a mais de cinco anos. Sem data de referência não há resposta certa.
  - **Conciliação automática para quando tem dúvida** (`casarComFolga`): a folga de dias e de
    centavos é do escritório; dois lançamentos que cabem no mesmo item do extrato não são
    desempatados — sortear um deles é pior do que perguntar. O que foi casado sozinho fica marcado
    (`extrato_itens.conciliado_automatico`) para poder ser desfeito em bloco.
  - **A tabela de hora exclui a linha que não serve** (`escolherValorHora`): a linha com senioridade
    ou tipo preenchidos e **diferentes** dos pedidos sai da disputa; se ela apenas valesse menos,
    "sócio em audiência" ganharia da linha geral quando o pedido fosse sócio no consultivo.
  - **A previsão separa o certo do provável** (`financeiro/previsao.ts`): o lançado de um lado, o
    êxito esperado já descontado da inadimplência histórica do outro, com o mês do aperto marcado
    nas duas colunas. Somar os dois num número só é o que faz o sócio confiar em caixa que não tem.
  - **Carnê-leão** (`financeiro/irpf.ts`): só a receita de pessoa física entra na base; o
    livro-caixa abate **até o limite** dessa receita e a sobra passa para o mês seguinte, dentro do
    mesmo ano. `irpf_faixas` é semeada com a tabela em vigor desde maio de 2025 por
    `app.irpf_faixas_padrao()`; sem faixa para o mês o cálculo diz que não tem base, em vez de
    devolver um número inventado.
  - **O livro-caixa é do sócio**: `livro_caixa_socio` tem camada restritiva `so_dono`
    (`usuario_id = app.usuario_atual()`) — nem outro sócio lê.
  - **A assinatura da conferência** (`assinarConferencia`): sha-256 do mês, dos números com as
    **chaves ordenadas** e de quem assinou. A ordenação não é detalhe: o `jsonb` reordena as chaves
    do objeto guardado, então comparar `JSON.stringify` do que veio do banco com um objeto novo
    nunca fecha. A conferência se verifica recalculando pela mesma função.
  - **Open Finance** (`financeiro/openfinance.ts`, `SCIADV_OPENFINANCE_URL`): o consentimento e o
    token ficam cifrados (`cifrar(token, 'openfinance')` — e `cifrar`/`decifrar` trabalham com
    **texto**, por isso a coluna é `text` e não `bytea`). A rotina puxa a cada 30 minutos e o
    "puxar agora" passa por cima da espera com a bandeira `agora`. A homologação no Banco Central
    não cabe dentro do SciAdv: o arquivo OFX continua sendo o caminho que funciona hoje.
  - **Caixa pequeno e adiantamento**: a diferença do fechamento é o dado que importa, então ela
    exige explicação e o dia fechado não aceita lançamento (reabrir é do sócio). No adiantamento,
    aprovar sem recibo é possível — e fica registrado quantos itens ficaram sem.
- **Papel, protocolo e poderes** (`documentos/`, backlog 421 a 425, 431 e 432):
  - **`with check` não protege o `delete`**: numa política de RLS quem manda no `DELETE` é o
    `USING`; `WITH CHECK` só vale para `INSERT` e `UPDATE`. As políticas de gestão daqui nasceram
    com `using (true)`, e por isso qualquer papel podia **apagar** o timbre, o local do arquivo e a
    validação de documento (apagar a validação é pior do que revogá-la: o código impresso no PDF
    deixa de fechar e não fica registro de que alguém decidiu isso). A correção é uma política
    `as restrictive for delete` à parte — e tem de ser à parte, porque um `using` restritivo geral
    tiraria também o `select`, e todo mundo precisa ler o timbre para imprimir e o local para achar
    a pasta.
  - **Filial não é tabela**: no SciAdv a filial é outro escritório do mesmo grupo na mesma
    instalação, então a RLS já separa o arquivo de cada uma. `locais_arquivo.endereco` existe para o
    outro caso — guarda terceirizada, depósito, sala alugada.
  - **O código da pasta é sorteado, não sequencial**, num alfabeto sem `O/0`, `I/1`, `L` e `U`:
    sequencial convida a adivinhar a pasta vizinha, e a "pasta 0001" desaparecida não deixa buraco
    visível. A unicidade de verdade é o índice `unique (escritorio_id, codigo)`; o sorteio só tenta
    de novo na colisão.
  - **O empréstimo é histórico, não campo**: um "com quem está" em `pastas_fisicas` responderia hoje
    e perderia quem estava com a pasta em março, que é o que a auditoria pergunta. O índice parcial
    `pasta_emprestimo_aberto` é que garante uma pessoa por pasta.
  - **A etiqueta leva o código, não um link**: ela fica colada numa lombada à vista de qualquer um.
    Um QR com token de acesso transformaria a estante num chaveiro.
  - **O carimbo de páginas** (`processos/carimbo.ts`, puro): página pulada **não consome número** —
    pular capa e índice não pode fazer a primeira peça virar "fl. 3" — e `primeiroNumero` desloca
    tudo para continuar de uma juntada anterior. `{total}` é **quantas folhas esta juntada numerou**
    e `{ultimo}` é o número da última: eram o mesmo campo, e com `primeiroNumero` alto o carimbo
    mentia — cinco páginas a partir de 100 saíam como "Página 100 de 104", que se lê como um
    documento de 104 páginas.
    Na integração (`protocolo.ts`) a posição horizontal é recalculada com `widthOfTextAtSize`: o
    módulo puro não tem a fonte e aproxima, o gerador tem. As medidas são as da página **como o PDF
    a guarda**, e não como o leitor a vê: `drawText` desenha no espaço não rotacionado, então trocar
    largura e altura numa página com `/Rotate` jogava o carimbo para fora do papel. Numa página
    girada o carimbo acompanha o giro do conteúdo.
    **Sem padrão cadastrado o rodapé antigo continua**: trocar o que já foi protocolado em centenas
    de PDFs porque agora existe cadastro seria mudança gratuita. E o padrão **tem de chegar até o
    gerador**: `juntarPdfs` recebe o escolhido no pedido ou o preferido do escritório, lido em
    `protocolo-pecas.controller.ts`. Sem essa ligação a tabela, a tela e o "preferido" não mudariam
    uma linha do PDF — foi assim que o item nasceu, e só uma revisão independente pegou.
  - **Nenhum padrão de tribunal é afirmado**: não existe catálogo oficial único, cada sistema pede de
    um jeito, e o cadastro nasce com dois pontos de partida que a tela diz não serem regra de
    tribunal nenhum.
  - **A procuração vencida é calculada, não rotulada**: há o estado `vencida`, mas nenhum gatilho o
    reescreve. Um gatilho noturno apagaria o motivo pelo qual ela saiu de vigente e tiraria do
    advogado a chance de dizer que foi prorrogada; a cobertura usa
    `estado = 'vigente' and (valida_ate is null or valida_ate >= current_date)`, então a vencida não
    cobre nada, independentemente do rótulo.
  - **Substabelecer procuração revogada é recusado**, nem como rascunho: quem não tem poderes não os
    passa adiante, e registrar o ato daria ao escritório a impressão falsa de que alguém está
    habilitado. Revogar **não** cascateia (o FK é `restrict`): a resposta devolve os
    substabelecimentos ainda vigentes em vez de decidir pelo advogado.
  - **Os poderes do art. 105 do CPC são dez**, com `base: 'lei'`, e os de praxe (`ad_judicia_et_extra`,
    `substabelecer`) vêm marcados `base: 'praxe'` — a tela não deve dar ao uso comum a força do
    artigo. A resposta diz `exaustiva: false`: poder fora da lista vai no texto livre.
  - **424 já existia pela metade**: a baixa de prazo exigia comprovante, com liberação de gestor e
    justificativa, imposta também pelo gatilho `app.validar_baixa_prazo()`. Faltavam o dado
    conferível (número, sistema e data do protocolo) e a revisão — `GET prazos/baixas-a-conferir`,
    porque exceção que ninguém revisa deixa de ser exceção.
  - **O timbre não é `config_`** de propósito: a exportação do escritório tira todas as `config_*`
    por conterem credencial, e o timbre tem de ir no arquivo exportado — é identidade, não segredo.
    O logo mora cifrado como qualquer anexo (`storage_key`), e a medida da imagem sai do cabeçalho
    do PNG e do JPEG à mão, porque o projeto não tem biblioteca de imagem. Quando não dá para ler,
    devolve nulo em vez de chutar.
  - **Blocos de modelo** (`modelos/blocos.ts`, puro, e `app.modelo_blocos`, backlog 430): ciclo é erro nomeado, não recursão infinita, e
    há limite de profundidade além da detecção de ciclo — ciclo e explosão são problemas diferentes.
    Bloco faltante deixa marca visível (`[[bloco não encontrado: nome]]`) em vez de desaparecer: uma
    peça protocolada com buraco invisível é pior do que uma com marca feia. Os blocos resolvem
    **antes** das condições e dos campos `{{...}}` em `preencher.ts` (chamado por modelos, peças e
    rascunho de IA), porque um bloco pode conter `{{cliente.nome}}` ou `{{escritorio.endereco}}`.
    Apagar um bloco ainda citado por algum modelo devolve 409 com a lista de onde ele é usado —
    exige confirmação explícita (`?forcar=sim`) para não quebrar modelos sem querer.
  - **Assinatura própria do SciAdv e validação pública** (`documentos/assinatura-propria.ts`,
    `assinatura-propria.controller.ts`, `0071_assinatura_portal.sql`, backlog 420): cada signatário
    recebe um token único devolvido uma única vez (só o `sha256` vai para o banco), acessado via
    funções `security definer` no schema `portal` (com `EstadoService` contra força bruta). Ao
    assinar, o servidor relê o PDF real em disco e grava o `sha256` daquele momento junto de IP e
    navegador. Quando todos assinam, anexa uma página de Termo de Assinatura Eletrônica ao PDF e
    cria o código público `XXXX-XXXX-XXXX` em `app.validacoes_documento`; `/validar/[codigo]` mostra
    o mínimo (nunca entrega o PDF) e confere o `sha256` do arquivo no navegador.
  - **Verificação e carimbo ICP-Brasil** (`documentos/icp.ts`, backlog 419): `verificarPdfAssinado`
    confere localmente o `ByteRange`, o `messageDigest` e a assinatura criptográfica contra a chave
    pública do certificado embutido, e diz honestamente que a cadeia raiz e a revogação (LCR/OCSP)
    devem ser conferidas no verificador do ITI. O carimbo do tempo RFC 3161 é opcional via
    `SCIADV_TSA_URL`. Certificado A3 (token/smartcard na máquina do advogado) permanece fora do
    escopo do servidor.
  - **Integridade, lixeira, duplicados, exportação de processo e link com senha** (`0072_integridade_lixeira_links.sql`,
    `lixeira-duplicados.controller.ts`, `link-documento.controller.ts`, `operacao.ts`, `exportacao.controller.ts`,
    backlog 427–429, 433–434):
    - **Lixeira por coluna** (`excluido_em`/`excluido_por` em documentos, processos, pessoas e lançamentos)
      em vez de tabela com `jsonb`, para preservar todas as chaves estrangeiras e a RLS.
    - **Mesclagem de duplicados** descobre todas as FKs que apontam para `app.pessoas` ou `app.processos`
      diretamente do catálogo `pg_constraint`, evitando lista fixa que quebraria em migrações futuras,
      usa `SAVEPOINT` por linha para tratar colisões de unicidade sem abortar a transação e guarda os IDs
      movidos em `app.mesclagens` para permitir reversão.
    - **Integridade de arquivos** (`arquivos.ts` + rotina `integridade_arquivos`) distingue falha de tag
      AES-GCM (`ErroArquivoCorrompido`) de arquivo ausente (`ENOENT`) e de divergência de `sha256`.
    - **Link com prazo e senha** guarda só `sha256` do token e `scrypt` da senha, fora da exportação (`FORA`).
  - **Jurimetria e painel do sócio** (`relatorios/jurimetria.ts`, `jurimetria.controller.ts`, `0073_jurimetria.sql`,
    backlog 435–439 e 446):
    - `dataAjuizamento` vinda do DataJud agora é gravada em `app.processos.data_ajuizamento` para que a
      medição de tempo parta da distribuição real e não da data em que o escritório cadastrou o processo.
    - A consulta externa ao DataJud (`buscarAmostraDatajud`) é separada da base própria do escritório:
      nunca se apresenta a amostra interna como se fosse base externa.
    - Chance de êxito usa intervalo de confiança de Wilson (95%) e **recusa** devolver número com menos
      de `AMOSTRA_MINIMA` (5) casos julgados — evitando decisões tomadas sobre amostras mínimas.
  - **Busca única e atalhos de teclado** (`cockpit/busca.controller.ts`, `apps/web/src/components/comando.tsx`,
    `apps/web/src/lib/atalhos.ts`, backlog 449 e 450):
    - `GET /busca?q=...` substitui o antigo `Promise.all` que baixava todas as tarefas no cliente; busca
      os 6 tipos no servidor com `limit` por tipo, `tsvector` nos documentos e respeito à RLS/lixeira.
    - Atalhos globais (`?` lista na tela, `G`+letra para navegar, `N`+letra para criar) verificam
      `editandoTexto(e.target)` para nunca interferir em formulários.
- **Lixeira, duplicados e links de documento** (backlog 427 a 429, 433 e 434):
  - **A lixeira é por coluna** (`excluido_em`/`excluido_por` em `documentos`, `processos`, `pessoas`
    e `lancamentos`), e não por tabela com a linha em `jsonb`: coluna mantém as chaves estrangeiras
    e a RLS, e o `excluido_em is null` já é o filtro que o projeto usa em tudo.
  - **O que a exclusão esconde, e o que não**: listas, fichas e a busca filtram. Os relatórios
    **operacionais** (indicadores, fases, processos parados, jurimetria) passaram a filtrar também —
    processo na lixeira não é processo parado, e contá-lo estragava a média de tempo por fase. O
    **financeiro segue contando** lançamento de processo apagado, de propósito: dinheiro que entrou
    não deixa de ter entrado porque alguém apagou um cadastro. Quem acrescentar relatório novo tem
    de escolher conscientemente de que lado está.
  - **Normalização para comparar texto usa `NFKD`, não `NFD`**: o ordinal `ª` não tem decomposição
    canônica, então com `NFD` a "1ª Vara Cível" virava `1 vara civel` e a "1a Vara Civel" virava
    `1a vara civel` — textos diferentes, e o detector de duplicados deixava passar o caso mais comum
    de todos, que é a mesma vara digitada de dois jeitos.
  - **`timestamptz` chega como `Date`, não como texto.** O tipo declarado na consulta diz `string`,
    mas em tempo de execução vem um objeto: um `.localeCompare()` nele estoura e a resposta vira
    "erro inesperado" (500). Normalize com `toISOString()` antes de ordenar ou comparar.
  - **Credencial não vai na exportação do escritório**: além das `config_*`, ficam de fora o cofre
    de senhas dos tribunais e o segredo dos webhooks — cifrados, mas a cifra protege quem rouba o
    disco, não quem recebe o arquivo exportado com a chave na mesma instalação. Já o hash de um
    token aleatório de 32 bytes **não** é credencial nesse sentido (não se reverte); o que é
    credencial de verdade é hash de **senha escolhida por gente**, quebrável por força bruta fora do
    sistema — por isso os links de documento com senha ficam de fora.
  - **`locator('li', { hasText })` casa pelos descendentes**: quando a lista tem `<li>` dentro de
    `<li>` (um bloco e, dentro dele, onde ele é usado), o localizador acha os dois e o modo estrito
    do Playwright recusa. Use `.first()` no elemento que interessa.
  - **SQL de endpoint novo tem de ser rodado contra o banco antes de entrar.** Três consultas da
    exportação de processo pediam colunas que não existem (`processo_partes.tipo`,
    `andamentos.origem`, `prazos.titulo`): o TypeScript não vê isso, e o teste e2e só pega se existir.
- **Serviços de fora**: cada um tem uma variável de ambiente que troca o endereço, usada pelos
  testes:
  - `SCIADV_DJEN_URL`, `SCIADV_DATAJUD_URL`;
  - `SCIADV_ESAJ_URL` (consulta pública; `SCIADV_CONSULTA_PUBLICA=desligada` desliga), `SCIADV_BCB_URL` (índices do Banco Central);
  - `ANTHROPIC_BASE_URL`;
  - `SCIADV_ASAAS_URL`, `SCIADV_ZAPSIGN_URL`;
  - `SCIADV_OIDC_GOOGLE`, `SCIADV_OIDC_MICROSOFT`;
  - `SCIADV_OPENFINANCE_URL` (extrato por Open Finance; sem ela, só arquivo OFX).

## Web (`apps/web`)

- **Next.js 16**:
  - `cacheComponents` ligado; use `connection()` nos dados por pedido.
  - O proxy de rotas fica em `src/proxy.ts`: telas públicas e o redirecionamento para a entrada.
  - Tipos de rota: `next typegen`.
- **Dados**: os componentes de servidor chamam a API por `@/lib/api` (`src/lib/api/`: `nucleo.ts` com
  `chamar`, que leva a sessão, e `apiPublica`, sem; um arquivo por área, juntados no objeto `api` em
  `index.ts`; os tipos vêm de `@sciadv/contratos`). Toda chamada leva a marca de "pedido de fora" (`src/lib/origem.ts`).
- **Formulários**: as Server Actions ficam em `src/app/acoes/<assunto>.ts`, cada arquivo com
  `'use server'`. Importe sempre de `@/app/acoes`. Os ajudantes (`tentar`, `txt`, `guardarSessao`)
  ficam em `acoes/_apoio.ts`, que não é ação.
- **Estilos**: Tailwind 4, com tokens de cor em `globals.css` (claro, escuro e "igual ao sistema").
  As classes de campo e botão ficam em `src/lib/estilos.ts`. Não importe essas constantes de um
  módulo `'use client'` numa página do servidor: a página recebe uma referência, não o texto.
- **Celular**: `app/manifest.ts` (atalhos e `share_target` para `/compartilhar`), `public/sw.js` e
  `public/offline.html`. O service worker só guarda arquivos estáticos; os botões da notificação vão por
  `/notificacao-acao` para `POST /alertas/:id/acao`. O dia sem internet (opcional, por aparelho) fica em
  `lib/offline-celular.ts`: IndexedDB `sciadv-offline`, cifrado com AES-GCM por uma chave não exportável,
  lido também pela `offline.html`. O compartilhado espera em memória (`app/compartilhar/guarda.ts`, 30 min,
  presa à sessão) até escolher o processo.
- **Largura no celular**: `globals.css` deixa o texto longo quebrar (`overflow-wrap`) e item de grade
  encolher (`.grid > * { min-width: 0 }`). Linha com vários controles leva `flex-wrap`; caixa de largura
  fixa leva um `max-w`. O teste `apps/e2e/testes/celular.spec.ts` confere 375px com a letra em 200%.

## Desktop (`apps/desktop`)

- **Modos** (`src/main.cjs`):
  - `local`: tudo neste computador.
  - `servidor`: a web fica na rede, na porta 47800, e há a porta 47801 para túneis
    (`src/externo.cjs`).
  - `cliente`: abre a web do servidor, com modo offline (`src/offline.cjs`).
- Banco, API e web rodam como processos filhos do próprio executável (`ELECTRON_RUN_AS_NODE`).
  `scripts/montar-desktop.mjs` monta `build/desktop/`.
- Instalador NSIS: `electron-builder.yml` e `build/instalador.nsh`.
- Atualização automática: `src/manutencao.cjs`.
- PostgreSQL: `"postgres": "postgres://..."` no `config.json`.
- Chave dos anexos trazida de uma cópia externa: `backups/chave-anexos.importar`, que é importado antes
  de os serviços subirem (`manutencao.importarChavePendente`). Servidor reserva:
  `docs/SERVIDOR-RESERVA.md`.
- Assinatura de código: `scripts/assinar.cjs` (ver `docs/ASSINATURA-DE-CODIGO.md`).

## Testes

| Onde | O quê | Comando |
|---|---|---|
| `packages/prazos` | motor de prazos, com os casos de referência de `test/casos/referencia.json` (docs/CASOS-PRAZO.md) | `pnpm --filter @sciadv/prazos test` |
| `db` | schema, RLS e migrações; backup, retenção e teste de restauração | `pnpm db:verificar`, `pnpm --filter @sciadv/db test` |
| `apps/api/test` | API de ponta a ponta em `e2e-<área>.test.ts`, um ambiente por arquivo (`apoio.ts`), em paralelo (banco e API reais; DJEN, DataJud, Anthropic, Asaas, ZapSign, Google/Microsoft, SMTP, push e S3 falsos; o S3 falso confere a assinatura) e unidades (OCR, iCal, diários, assinatura V4 com os exemplos da AWS, formato da cópia) | `pnpm --filter @sciadv/api test` (faz `nest build` antes); com `SCIADV_TESTE_POSTGRES_URL`, roda contra um PostgreSQL |
| `apps/web/test` | lógica da interface (origem do acesso, agenda, formatação) e componentes dos formulários críticos (prazo, baixa, cliente; happy-dom) | `pnpm --filter @sciadv/web test` |
| `apps/desktop/test` | porta externa, offline e assinatura | `pnpm --filter @sciadv/desktop test` |
| `apps/e2e` | navegador: fluxos críticos, acessibilidade (axe), interações e visual | `pnpm --filter @sciadv/api build && pnpm --filter @sciadv/web build && pnpm --filter @sciadv/e2e e2e` |

Desempenho (fora do CI): `pnpm --filter @sciadv/api medir` carrega o volume de um escritório médio
(`test/desempenho/volume.sql`, via `SCIADV_SQL_EXTRA`, que o servidor de desenvolvimento roda depois das
migrações quando o banco é em memória) e mede telas e carga; resultados em docs/DESEMPENHO.md.

Os testes visuais (`@visual`) comparam com as telas de `apps/e2e/testes/telas/win32/`. Depois de
mudar o visual de propósito, refaça as referências com:

```
pnpm --filter @sciadv/e2e e2e:visual -- --update-snapshots
```

Qualidade (job `qualidade` do CI):

- código morto e dependências sem uso: `pnpm exec knip` (configuração em `knip.json`);
- cobertura com piso: motor de prazos (`vitest.config.ts`, 95% das linhas), web (`vitest.config.ts`) e
  API (`pnpm --filter @sciadv/api cobertura`: a API dos testes grava a cobertura do V8 e o `c8` traduz
  pelos source maps; piso em `.c8rc.json`);
- mutação do motor de prazos: `pnpm --filter @sciadv/prazos mutacao` (Stryker, piso de 90%).

O CI (`.github/workflows/verificar.yml`) faz cinco coisas:

- roda tudo no Linux e no Windows;
- roda a API contra um PostgreSQL 18;
- monta a imagem Docker;
- sobe a versão hospedada com o docker compose;
- confere a qualidade (acima).

As dependências são atualizadas pelo Dependabot (`.github/dependabot.yml`), uma vez por semana, com
versões de pelo menos 14 dias.

As releases (`release.yml`) saem de tags `v*`. Antes de criar a tag:

- registre os arquivos do banco da versão com `node db/scripts/registrar-versao.mjs vX.Y.Z --atual` e faça
  commit de `db/versoes/vX.Y.Z.json`. O teste `db/tests/atualizacao.mjs` passa a conferir que eles não
  mudam mais e que um banco daquela versão atualiza até a atual;
- acrescente a entrada da versão em `apps/web/src/lib/novidades.ts`.

## Armadilhas conhecidas

- **Interface e uso diário (451 a 456)**:
  - A personalização da tela inicial (`app.preferencias_usuario.tela_inicial`) e o último filtro por lista (`ultimos_filtros`) ficam no servidor em vez de só no navegador, para a pessoa encontrar a mesma tela em qualquer computador; `normalizarTelaInicial` completa automaticamente blocos novos que surgirem em versões futuras.
  - A edição em massa (`POST /processos/em-massa`) separa simulação (`simular: true`) da aplicação real e devolve o retrato anterior (`desfazer`) para `POST /processos/em-massa/desfazer`: assim o desfazer restaura exatamente o que cada processo tinha antes, mesmo quando os processos selecionados tinham responsáveis, fases ou etiquetas diferentes entre si.
  - As anotações de leitura em tela cheia (`app.anotacoes_leitura`) têm RLS por escritório **e** por usuário (`usuario_id = app.usuario_atual()`), porque são notas pessoais de estudo sobre documento ou peça e não comentários públicos do processo.
  - O logo no portal do cliente sai por `portal.logo(hash)` (`security definer`) e rota de proxy `/portal/[token]/logo`, respeitando a chave `app.timbre.no_portal`, sem jamais expor a chave de armazenamento ou permitir acesso sem o token válido.
- **Interface e uso diário — P2 (457 a 466)**:
  - `app.historico_pessoal` usa `unique (usuario_id, caminho)` com RLS por escritório e usuário para que abrir o mesmo processo várias vezes apenas atualize `visto_em` sem poluir a lista de recentes.
  - `app.presenca_processo` usa janela deslizante de 90 segundos (heartbeat a cada 25s só quando a aba está visível) e devolve o `atualizado_em` do processo para detectar sobrescrita sem precisar de WebSocket permanente nem bloquear a edição do colega.
  - Rascunho automático no `FormAcao` nunca grava campos `password`, `file` ou `hidden` no `localStorage`, e limpa imediatamente quando a Server Action devolve `ok`.
  - O idioma (`sciadv_idioma` em `localStorage` + cookie `samesite=lax`) traduz o menu principal e o portal do cliente (`?lang=pt-BR|es|en`), mantendo os institutos do direito brasileiro em português para não gerar tradução jurídica imprecisa.
- **Migração e implantação (467 a 476)**:
  - O ensaio de importação (`confirmar: false`) executa as mesmas validações e consultas da importação real dentro de `SAVEPOINT` e faz `ROLLBACK TO SAVEPOINT` em cada linha — garantindo que o ensaio não grava nada e reflete exatamente o que aconteceria na importação real.
  - Para desfazer uma importação inteira (475) sem apagar dados que o escritório já criou manualmente depois, `app.importacoes.criados` guarda os UUIDs exatos inseridos naquele lote, e a reversão usa `SAVEPOINT` por registro em ordem segura de FKs.
  - O dicionário de dados (`dicionario.json` + `DICIONARIO.md`) da exportação completa (476) é gerado dinamicamente de `information_schema.columns`, evitando que a documentação fique desatualizada quando novas migrações entram.
- **Servidor, TI e operação (477 a 488)**:
  - A autorização de suporte remoto (482) segue o mesmo modelo do portal e dos links de documento: o código `SUP-XXXX-XXXX` é exibido uma única vez ao sócio administrador e só o `sha256` fica em `app.suporte_autorizacoes`, com validade máxima de 240 minutos e revogação imediata auditada.
  - O diagnóstico em um clique (`GET /servidor/diagnostico-pacote`, 488) nunca lê tabelas de clientes, processos ou documentos — apenas métricas do sistema operacional, disco, tamanho do banco e resumo das rotinas das últimas 24h — garantindo que o arquivo possa ser enviado ao suporte sem risco de vazamento de sigilo.
- **Licença, telemetria e comunidade (489 a 500)**:
  - A ativação offline (490) usa chaves assinadas `SCIA1.<payload-base64url>.<hmac-sha256>` verificadas com `timingSafeEqual` localmente, sem depender de servidor externo nem bloquear consulta aos dados se vencer.
  - A publicação no acervo comunitário (499) passa por `detectarDadosPessoaisNoTexto`, que recusa automaticamente textos com CPF, CNPJ, número CNJ ou e-mail para impedir vazamento acidental de dados de clientes.
- **Conversa da equipe (349) e cobertura de ausência (353)**:
  - `/conversas` não cria tabela: usa `app.comentarios` (fio do processo e da tarefa) com `respondendo_a` e `lido_por`, que já existiam desde a 0065. Ler é gravar o próprio id em `lido_por` ao abrir o fio; a própria mensagem nasce lida por quem escreveu.
  - Ausência com prazo aberto no período (mesma janela de `/ausencias/:id/pendencias`: até 2 dias depois do fim) exige substituto na API.
- **Chegada do colaborador (356) e satisfação ao sócio (399)**:
  - A verificação em duas etapas da lista de acessos vem de `auth.seguranca_da_equipe()` (só o código do celular; chave de acesso não entra, porque `auth.passkeys_de` exige a própria pessoa ou o sócio).
  - `SatisfacaoEmpresaService` faz o envio mensal e o "mandar agora" pelo mesmo caminho; `app.satisfacao_envios` impede repetir o mês. Alerta sempre, e-mail se configurado.
- **Biblioteca por área (381), contrato até a assinatura (392) e jurídico interno (397)**:
  - A criação da assinatura própria saiu do controller para `documentos/assinatura-sciadv.ts`, usada pela tela do documento e pelo contrato do cliente; `finalizarAssinatura` passa a "vigente" o contrato que apontava para aquela assinatura.
  - O vocabulário do jurídico interno é só de tela (`lib/vocabulario.ts`); nada muda no banco nem nas regras.
- **OCR melhor (426)**:
  - `ocr.ts` lê cada página com `rotateAuto` do tesseract.js: o Leptonica embutido mede a inclinação e gira antes de ler. As palavras ficam em `app.documentos.ocr_paginas` (jsonb compacto, `[texto, x0, y0, x1, y1]`) em pixels da página **já endireitada**; a página mostrada na tela é girada pelo mesmo ângulo guardado (`rotateRadians`), para as caixas caírem no lugar.
  - Tabelas não são guardadas: `ocr-posicoes.ts` remonta na hora, a partir das posições (funções puras, testadas com palavras recortadas de uma imagem real).
  - Limite medido do endireitamento: confiável até ~3,4°. Nada de rotação caseira em `Buffer`: o que passa disso fica como está.

- **Versões de pacotes**: o pnpm 11 recusa versões com menos de 2 semanas (`minimumReleaseAge`).
  Pacote com script de instalação precisa entrar em `allowBuilds`, no `pnpm-workspace.yaml`.
- **Build x servidor de desenvolvimento**:
  - `pnpm --filter @sciadv/api build` apaga a `dist` que o servidor de desenvolvimento usa:
    reinicie-o depois.
  - `next build` pode deixar velho o cache do servidor de desenvolvimento: apague
    `apps/web/.next/dev`.
- **`montar-desktop.mjs`** reinstala as dependências durante a montagem: não rode outros comandos
  pnpm ao mesmo tempo.
- **Textos com acento e escapes**: ao editar código por script (heredoc, Python), `\d`, `\n` e `\u`
  se perdem ou viram outro caractere. Prefira o editor, ou confira o resultado.
- **Lint do React**:
  - nada de JSX dentro de try/catch;
  - nada de setState dentro de useEffect (use `useSyncExternalStore`);
  - um `route.ts` só exporta handlers.
- **Páginas anteriores ocultas**: com `cacheComponents`, o Next guarda a página anterior escondida
  no DOM. No Playwright, um `getByLabel` pode achar dois campos; use o `id` do campo.
- **Buffer pequeno e pdf-lib**: um `Buffer` pequeno do Node fica num bloco compartilhado
  (`byteOffset > 0`) e o leitor de JPEG da pdf-lib lê o bloco desde o começo ("SOI not found").
  Passe uma cópia (`Uint8Array.from(buf)`).
- **Valores com ponto**: "60.000" é lido como sessenta mil (milhar com ponto), "1.234,56" e "1234.56" como decimais.
- **Testes de IA no e2e**: as rotinas do vigia também falam com a IA falsa. Para achar um pedido, procure pelo papel dado ao
  assistente (`system`), não pelo último pedido.
- **CSV sempre pela `celulaCsv` (`src/csv.ts`)**: pôr aspas em volta do que tem separador não
  impede que a planilha execute a célula. Qualquer célula de **texto** começando com `=`, `+`, `-`,
  `@` ou tabulação é lida como fórmula ao abrir o arquivo, e o escritório exporta justamente texto
  digitado por gente de fora (nome de parte, histórico, comentário). A neutralização olha o tipo do
  valor, não o primeiro caractere do texto formatado: número negativo tem de continuar número, senão
  a coluna de valores para de somar na planilha de quem recebe.
- **Licença: o servidor confere, não emite**: a chave de ativação offline é `SCIA2.<dados>.<Ed25519>`.
  A instalação recebe só a chave pública: a que vem no executável (`apps/api/src/infra/licenca-publica.ts`,
  gravada por `pnpm licenca gerar-par`) ou, por cima dela, `SCIADV_LICENCA_CHAVE_PUBLICA`. Sem
  nenhuma das duas, a ativação offline recusa e a tela explica. A privada fica com quem vende, e as chaves saem de
  `node scripts/licenca.mjs emitir`. A chave traz o id do escritório (obrigatório) e não ativa
  vencida. O formato antigo `SCIA1` (HMAC) foi abandonado porque o segredo que conferia também
  emitia, e ele morava no servidor do cliente. O ajuste de recursos do escritório só **desliga** o que
  o plano inclui. Sem linha em `app.licencas`, vale o plano completo (antes de vender, decidir isso).
- **Mostrar não é aplicar**: a tela dizer "bloqueado", "desligado" ou "ativo" não restringe nada por
  si. Assentos da licença se aplicam em `exigirAssentoLivre`, e recursos do plano em `RecursoGuard`
  com `@ExigirRecurso`. **A ordem importa**: `@UseGuards(ContextoGuard, RecursoGuard)`, porque é o
  `ContextoGuard` que descobre de qual escritório é a requisição — como guarda global (`APP_GUARD`)
  a `RecursoGuard` roda antes dele, não acha escritório nenhum e libera tudo em silêncio.
- **Reservar não é entregar**: numa rotina que manda mensagem ao cliente, gravar "enviado" antes de
  falar com o servidor de e-mail protege contra o envio duplicado, mas cria o contrário — se o
  processo cai no meio, o lembrete fica marcado como enviado e nunca sai. Na régua de cobrança,
  `reservado_em` diz desde quando alguém está tentando e `enviado_em` só é gravado depois que a
  mensagem saiu; reserva abandonada volta a estar livre em 15 minutos.
- **SVG servido por rota precisa de CSP, não só de `nosniff`**: `nosniff` impede o navegador de
  adivinhar outro tipo, mas não desliga script dentro de um SVG aberto como documento de topo — ele
  roda na origem do SciAdv. Toda rota que repassa imagem enviada pelo escritório (`/timbre-logo`,
  `/portal/[token]/logo`) manda `default-src 'none'; style-src 'unsafe-inline'; sandbox`. No portal
  a URL é pública: vale o link, sem entrar.
- **Quem escolhe o próprio registro não gera registro confiável**: a prova de treinamento recebia o
  papel no corpo do pedido, então qualquer pessoa ficava registrada como sócia aprovada sem fazer a
  prova dela. O papel vem de `app.papel_atual()` pelo mapa `PROVA_DO_PAPEL`; ler as perguntas de
  outro papel segue liberado, porque serve para estudar. Vale a regra geral: se o valor decide o que
  fica gravado sobre a própria pessoa, ele não pode vir do corpo do pedido.
- **Condição de "pode apagar" não se escreve à mão**: o desfazer da importação monta o `not exists`
  a partir de `information_schema`, para cada tabela de `app` com `pessoa_id`. Uma lista escrita no
  código desatualiza na primeira tabela nova — e aí o desfazer apaga o cliente de alguém que já
  tinha contrato ou atendimento. Linha já na lixeira não conta.
- **Descompactar é alocar: o limite do pedido não protege**: o corpo do pedido limita o arquivo
  compactado (70 MB em `main.ts`), e um zip de zeros vira gigabytes ao abrir. `lerZip` tem teto por
  entrada e para o conjunto, e passa o teto por entrada ao `inflateRawSync` (`maxOutputLength`), que
  para no meio em vez de alocar tudo e só então falhar. O tamanho declarado no índice do zip serve
  para recusar de graça, nunca como garantia: ele pode mentir.
- **SciAdv como serviço do Windows** (`servico-windows.ps1`, modo `--servico` em `main.cjs`): roda como
  `LOCAL SERVICE`, de uma cópia em `C:\Program Files\SciAdv Servidor`, com a pasta de dados fechada a
  administradores e ao serviço. Rodar como `SYSTEM` um executável da pasta do usuário, como era até a
  0.9.7, dava o computador a quem trocasse o arquivo. Três armadilhas que o script trata: a conta do
  serviço tem o próprio perfil, então `app.getPath('userData')` aponta para uma pasta vazia (daí
  `--dados`); não há tela, então janela ou caixa de mensagem prende o processo para sempre (no modo
  `--servico` o erro vai para o registro e o programa sai); e a tarefa agendada tem limite padrão de
  72 horas. O teste de verdade, com o serviço instalado, é `.github/workflows/servico.yml`.
- **Chave que concede acesso não entra em exportação**: `COLUNAS_FORA` em
  `exportacao.controller.ts` tira colunas de tabelas que, no resto, devem sair. A chave de ativação
  offline emitida sem escritório vale em qualquer um, e o arquivo exportado sai do escritório por
  definição. Plano, assentos e validade ficam; a chave que os concede, não.
- **`@ExigirRecurso` sem a `RecursoGuard` no `@UseGuards` não faz nada, e não avisa.** A rota segue
  respondendo como se o recurso estivesse ligado. `rotas.test.ts` trava isso: toda rota com o
  decorador precisa da guarda, e na ordem `ContextoGuard, RecursoGuard`.
- **Conferir e depois agir não é reservar.** Em qualquer rotina onde dois pedidos podem se cruzar
  (o vigia e um botão "fazer agora", dois cliques, dois cadastros), um `select` seguido de um
  `insert` deixa a brecha entre os dois: ambos leem o mesmo estado e ambos agem. As três ocorrências
  conhecidas no SciAdv e como ficaram resolvidas:
  - régua de cobrança: `insert ... on conflict do nothing` reservando `(lancamento, dia, canal)`;
  - resumo de satisfação ao sócio: o mesmo, reservando a linha do mês;
  - assento da licença: `pg_advisory_xact_lock(hashtext('assentos:' || tenant))` antes de contar,
    porque aqui o que limita é uma contagem e não uma chave única — a trava vale até o commit, que é
    onde o cadastro acontece.
- **Porta publicada em guia tem de ser a porta que escuta**: a interface na rede local é a 47800
  (modo servidor, em todos os endereços); a 47801 é o acesso de fora e escuta só em 127.0.0.1, então
  abri-la no firewall não dá acesso a ninguém. A API não tem porta fixa: uma livre a cada abertura,
  sempre local. O teste de `/servidor/guia-ti` trava isso.
- **Limite de processamento não pode virar perda de página**: o OCR trabalha com até
  `OCR_MAX_PAGINAS` páginas, e o endireitamento montava o novo arquivo **atual** só com essas. O
  documento atual saía truncado e podia ser protocolado assim. A rota agora recusa e manda separar.
- **Campo que a tela compara precisa vir na resposta**: o aviso de "outra pessoa alterou este
  processo" ficou mudo desde que nasceu porque a ficha não devolvia `atualizado_em` e a tela caía num
  `?? ""`. Um molde forçado (`p as { campo?: T }`) sobre a resposta da API é sinal disso: o tipo vem
  de `@sciadv/contratos`, e se o campo não está lá, provavelmente a API também não o manda.
- **Teste não conta caixa compartilhada**: afirmar quantos avisos uma chamada manual criou, ou quantos
  itens a caixa de alertas tem, afirma quem chegou primeiro — o vigia roda as mesmas rotinas, e outros
  testes do mesmo arquivo põem itens na mesma caixa. Afirme sobre os itens do próprio teste (o título
  do aviso nomeia o item) e sobre o efeito que a regra promete. Três testes já caíram por isso: a
  régua de cobrança, o aviso de vencimento das procurações e, antes, a integridade dos anexos.
- **Reservar não é entregar, e a coluna `default now()` apaga a diferença**: ao transformar um
  registro em reserva, confira o padrão da coluna. Em `satisfacao_envios`, `enviado_em` tinha
  `default now()`: reservar já dizia "enviado", e um servidor de e-mail fora do ar no instante do
  envio fazia o resumo nunca sair e nunca ser tentado. Hoje `reservado_em` marca a tentativa,
  `enviado_em` só é gravado depois do envio, e `tentativas` limita a insistência — sem o limite, um
  escritório sem e-mail configurado tentaria para sempre.
- **Zero por falta de permissão é número sem base**: a política de acesso esconde linhas, e uma soma
  de linhas escondidas volta **zero**, não vazia. Rota que soma dinheiro exige a permissão de
  financeiro (`gestaoFinanceira` na jurimetria) e recusa explicando; devolver zero faria o caso
  parecer mais lucrativo do que é. O mesmo cuidado vale para ler o que foi importado: se importar
  financeiro exige a permissão, o relatório do lote (que traz as linhas rejeitadas) exige também.
- **Limite aplicado num caminho precisa valer no que o desfaz**: o teto de etiquetas estava na rota
  que aplica a edição em massa e não na que a desfaz — e essa recebe as etiquetas prontas do
  instantâneo, então um pedido montado à mão passava por cima.
- **Desfazer não apaga trabalho de gente**: o desfazer da importação mantém fora da lixeira o
  processo que ganhou prazo, documento, lançamento, compromisso, apontamento ou tarefa que não veio
  da planilha, e devolve `mantidos` com o motivo. "Sobrou alguma ligação?" se responde pelo catálogo
  (caso do cliente); "alguém trabalhou nisso?" é juízo sobre o que importa, e aí a lista é explícita.
- **Cronômetro de ociosidade conta do fim do trabalho anterior**: ele não sabe que outro começou.
  Quem pega o recurso cancela o prazo pendente, e o desligamento confere se a casa está vazia — duas
  vezes, porque entre marcar e disparar pode ter entrado trabalho. E o contador sobe só depois de ter
  o recurso em mão: contar antes do `await` o deixa preso se a criação falhar, porque quem chamou
  recebe o erro sem passar pelo `finally`.
- **Comparar com "o período anterior" é reconstruir aquele dia**, não filtrar os antigos pela
  situação de hoje. A inadimplência anterior do painel do sócio exigia `pago_em is null` agora, então
  quem venceu antes do corte e foi pago depois desaparecia: o sócio veria a inadimplência crescendo
  no mês em que a equipe recebeu atrasado, com o sinal da variação invertido. A reconstrução olha a
  data de corte em tudo que muda com o tempo — pagamento, cancelamento e exclusão.
- **Montar PDF a partir das imagens extraídas só vale para escaneado simples**: `imagensDoPdf` tira
  os objetos de imagem grandes numa lista plana, então página com duas imagens vira duas páginas,
  página de texto ou vetor vira nenhuma, e o que está em cima do escaneado (texto selecionável,
  assinatura visual, carimbo) não vai. Trocar o arquivo atual por esse PDF só é permitido com uma
  imagem por página e nenhum texto (`lerPdf` informa os dois); fora disso, a rota recusa e aponta o
  endireitamento página a página, que não troca arquivo.
- **Fonte com data sem hora precisa reler o último dia**: o eSAJ informa só a data, e o tribunal
  publica vários atos no mesmo dia. Filtrar com `<=` a última data conhecida descarta o segundo ato
  para sempre. Usa-se `<` e confia-se na desduplicação por hash de cada movimento.
- **Rotina que consulta a IA grava com condição**: entre escolher o que falta e gravar o resultado
  existe a chamada ao modelo, que leva segundos — e nesse intervalo alguém da equipe pode ter feito
  o trabalho à mão. A triagem do atendimento escolhia conversas com `triagem is null` e gravava sem
  condição, trocando o que a pessoa conferiu por `por: 'ia'`, sem avisar. A gravação repete a
  condição (`and triagem is null`), e o resultado da IA é descartado quando alguém chegou primeiro.
  Vale para qualquer rotina com chamada externa no meio: a condição da escolha tem de valer também
  na escrita.
  O mesmo cuidado vale nos testes: achar o pedido feito à IA falsa por `amb.anthropic.at(-1)` é
  frágil porque as rotinas do vigia também falam com ela — filtre pelo papel dado ao assistente.
- **Rota com nome fixo vem antes da rota com parâmetro**: `GET /v1/bi/dicionario` precisa estar
  declarada acima de `GET /v1/bi/:conjunto`, senão "dicionario" cai na rota genérica e a resposta é
  "conjunto desconhecido". O Nest casa na ordem de declaração dentro do controlador.
- **Dicionário de exportação é testado contra o cabeçalho real**: quem recebe `processos.csv` para
  montar painel não sabe que `valor_pago` difere de `valor`, e inventa o significado — o painel
  passa a decidir errado sem ninguém perceber. Por isso cada coluna tem explicação em
  `DICIONARIO_BI`, e o teste compara a lista com o cabeçalho que a rota devolve de verdade: coluna
  nova sem explicação derruba o teste. Dicionário desatualizado engana mais do que dicionário nenhum.
- **Série semanal não inclui semana anterior ao escritório**: `generate_series` de semanas devolve
  também as semanas antes da instalação, que entram como zero e puxam a mediana para baixo — a
  equipe aparece folgada justamente no escritório que acabou de começar. A consulta corta em
  `date_trunc('week', min(criado_em))` do escritório.
- **Simulação de cenário entrega os dois extremos, não a média**: crescer a carteira com despesa
  fixa e com despesa proporcional dá resultados opostos, e devolver um número do meio é escolher o
  cenário pelo sócio sem ele saber. `simularCrescimento` devolve os dois com a explicação de cada um
  e as premissas em `premissas`, para o número não circular como se fosse projeção.
- **Texto gerado para ata afirma fato, nunca causa**: `montarRelatorioAnual` monta as frases por
  composição dos números. "O recebimento somou X" é fato; "crescemos porque a equipe melhorou" é
  invenção — e numa ata de reunião de sócios uma frase dessas vira decisão.
- Recurso de plano desligado tem de parar o que roda sozinho, não só a requisição: guarda de rota não
  alcança rotina de fundo. A regra de `recursoAtivo` fica fora da guarda, recebe a conexão e o escritório
  explícitos, e por isso serve tanto na conexão do escritório (com RLS) quanto na do sistema (worker).
- Ao marcar um recurso pago, marque a rota e não o controlador quando o controlador tem vizinhas que não são
  do recurso — e nunca marque o que já foi entregue a quem está fora do escritório (um link de assinatura já
  enviado, uma validação pública): mudança de plano não pode invalidar o passado.
- Decisão que o app de desktop precisa tomar fica na API, não no `main.cjs`: o processo principal do
  Electron é JavaScript puro e não importa os módulos em TypeScript, então regra posta lá não se testa.
  O caminho é uma rota interna protegida pelo `SCIADV_SEGREDO_INTERNO` — o app pergunta e obedece.
- Quando o app de desktop não consegue perguntar (computador cliente, API subindo), escolha o padrão que
  falha para o lado menos ruim e escreva na tela qual é. Travar a atualização para sempre por falta de
  resposta é pior do que atualizar fora de hora.
- Consulta de rotina que roda sozinha engole o erro no registro: `rotinas.service` grava a falha e segue.
  Coluna errada ali fica meses quebrada sem ninguém ver. Toda consulta nova de rotina ou de gatilho precisa
  de um teste que a execute de verdade — `POST /regras/testar` cobre os oito gatilhos, e o teste de
  `situacao-24h` recusa qualquer rotina que tenha falhado com erro de SQL.
