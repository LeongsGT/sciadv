# SciAdv: terceira rodada (tarefas 201 a 300)

Avaliação de 04/12/2026, com a segunda rodada (`docs/BACKLOG-2.md`) concluída no que dependia só de código.

## Avaliação franca

O SciAdv cobre quase tudo o que um escritório faz e está bem testado:

- 240 testes da API de ponta a ponta;
- 26 fluxos no navegador, com acessibilidade e comparação visual;
- motor de prazos com 18 casos de referência;
- medição de desempenho repetível.

Os riscos agora são outros:

1. **Ainda não foi usado de verdade.** Ficaram 21 tarefas 🟡 da segunda rodada, mais o instalador final (101). Todas esperam algo de fora: contas de teste, o piloto, um advogado conferindo prazos, pentest. Nenhuma função nova vale mais do que fechar essas.
2. **O tamanho começa a pesar.** São 53 migrações. `lib/api.ts` tem 1.221 linhas e os testes da API estão quase todos num arquivo só. Os tipos da API são repetidos à mão na web. Cada bloco novo fica mais caro e mais fácil de quebrar sem perceber.
3. **Operação sem quem opere.** O escritório não tem TI. Faltam três coisas:
   - logs que alguém consiga ler;
   - recuperação sozinha quando algo trava;
   - um caminho testado de atualização e de restauração num computador novo.
4. **Implantação.** Hoje, para começar, é preciso saber o que configurar. Um escritório novo precisa de um caminho guiado e de ajuda dentro do app.
5. **Produção jurídica.** O sistema controla bem o processo, mas a peça ainda é feita fora dele. Isso vale para o editor, a junção de PDFs para protocolo e a revisão antes de protocolar.
6. **Indicadores.** Há relatórios, mas pouco que responda "onde estamos perdendo tempo e dinheiro". Isso inclui tempo por fase, êxito por tipo de ação e contingências para clientes empresas.

Legenda: **[ext]** depende de conta, contrato ou serviço de terceiros.
Prioridade: **P0**, risco para o uso real; **P1**, importante nos primeiros meses; **P2**, diferencial.

## Lançamento e implantação

201. ✅ **P0**: painel "O que falta para usar de verdade" em Servidor e dados: cada pendência externa da segunda rodada (102 a 109, 128, 137 e as demais 🟡) com situação (não configurado, configurado, testado) e o link para o roteiro. (tela Implantação, ligada em Servidor e dados: as validações 101 a 109, 137 e 203 com o que o sistema vê sozinho (Asaas, ZapSign, login externo, diários, semana da conferência) e a marca do sócio com observação)
202. ✅ **P0**: atualização testada entre versões: o CI instala a versão publicada anterior com dados, atualiza para a nova e confere que tudo abre e nada se perdeu. (db/versoes guarda os arquivos do banco de cada versão publicada; o teste confere que nenhum mudou e atualiza um banco da v0.2.1 e da v0.3.0, com dados, até a versão atual; registrar a versão nova com db/scripts/registrar-versao.mjs antes da tag; reinstalar o instalador anterior no CI ficou de fora)
203. ✅ **P0**: restauração completa num computador novo, de ponta a ponta e testada: da cópia externa até a equipe trabalhando, com o passo a passo na tela. (no primeiro acesso de um computador novo, "restaurar de uma cópia externa" lista e traz a cópia sem login, só enquanto não há escritório; a restauração termina ao abrir o app de novo; guia na Central de ajuda; o teste num computador real fica na Implantação)
204. ✅ **P1**: implantação guiada: lista de passos com progresso (OABs, equipe, importação, calendário do tribunal, cópia externa, e-mail), que some quando tudo estiver feito. (9 primeiros passos vistos sozinhos pelo sistema, com progresso, cartão em Meu dia até acabar e "dispensar" para o que não se aplica)
205. ✅ **P1**: dados de demonstração separados dos reais e apagados com um clique antes de começar. (a demonstração é um escritório separado; "Apagar a demonstração" remove tudo dele, a auditoria continua e as próximas atualizações não a recriam)
206. ✅ **P1**: central de ajuda dentro do app, com busca, artigo por tela e o link "ajuda desta tela" em cada página. (Central de ajuda com busca sem acento em guias e na ajuda de todas as telas; F1 leva à Central e a "Pedir ajuda")
207. 🟡 **P1**: termos de uso, licença e política de privacidade do próprio SciAdv, aceitos na instalação e no primeiro acesso. **[ext]** (aceite por versão no primeiro acesso e quando o texto muda, com data e IP, e a lista de quem já aceitou; o texto da versão 2026-12 precisa de revisão jurídica)
208. 🟡 **P1**: atendimento de suporte: "Pedir ajuda" gera um código do caso, envia o diagnóstico e mostra a resposta dentro do app. ("Preciso de ajuda" gera o código do caso, vai ao suporte com o diagnóstico opcional e a resposta volta para a tela e o sino; falta o serviço do suporte que responde em SCIADV_FEEDBACK_URL/<código>)
209. ✅ **P2**: "O que mudou" depois de cada atualização, com as novidades da versão. (aviso depois de atualizar e tela "O que mudou"; a entrada de cada versão fica em apps/web/src/lib/novidades.ts)
210. **P2**: página pública do produto com download, requisitos, preços e contato. **[ext]**

## Código e manutenção

211. ✅ **P1**: dividir `apps/web/src/lib/api.ts` por área (processos, financeiro, equipe…), sem mudar comportamento. (apps/web/src/lib/api/: núcleo, 9 arquivos por área e o índice que junta tudo no mesmo objeto api; o resto da web não mudou)
212. ✅ **P1**: dividir os testes da API em um arquivo por área, rodando em paralelo, para baixar o tempo do CI. (6 arquivos e2e-<área>.test.ts, cada um com o próprio ambiente, em paralelo: a suíte caiu de cerca de 4 min para cerca de 1 min; 4 testes que dependiam de dados de outro bloco passaram a criar os próprios; com PostgreSQL, um banco por arquivo, em fila; rodar em paralelo revelou uma corrida real: a mensalidade do Asaas podia virar dois lançamentos quando a rotina e o "atualizar" importavam juntos, corrigido com trava por cobrança)
213. 🟡 **P1**: tipos compartilhados entre API e web, num pacote único, em vez de repetidos à mão nas duas pontas. (pacote @sciadv/contratos com todos os tipos que a web usa; as rotas de implantação, termos, novidades, conferência da captura e sugestões declaram o retorno com eles e o compilador já achou uma diferença; as demais rotas adotam quando forem mexidas)
214. ✅ **P1**: cobertura de testes medida no CI (API, motor de prazos, web), com piso por pacote. (motor de prazos 96,7% das linhas, API 95% das linhas nos testes de ponta a ponta, web com os formulários; pisos no CI, job qualidade)
215. ✅ **P1**: testes de componentes para os formulários críticos (prazo, lançamento, cliente, intimação). (formulário genérico, novo prazo, baixa de prazo e cliente em happy-dom; achou e corrigiu o ajuste do vencimento que apagava o cálculo ao ser marcado)
216. ✅ **P1**: atualização automática de dependências, respeitando o atraso mínimo de 2 semanas, com o CI decidindo. (Dependabot semanal, agrupado, com cooldown de 14 dias e versão maior para revisão à mão; o CI decide cada pull request)
217. ✅ **P2**: testes de mutação no motor de prazos, para provar que os testes pegam um erro de contagem. (Stryker no motor: de 79% para 95,8% dos mutantes pegos com os testes novos de datas inválidas, avisos de rito, penal com feriado, limites e prazo em horas; piso de 90% no CI)
218. ✅ **P2**: dividir os controles maiores da API (`financeiro2`, `processos`, `agenda`) por assunto. (financeiro2 virou conciliação, resultados e receitas sobre uma base comum; processos ganhou o controle da ficha; agenda separou salas e iCal; nenhum controle passa de 420 linhas)
219. ✅ **P2**: registro das decisões de arquitetura (por que PGlite, por que RLS, por que Electron) e guia de contribuição. (docs/decisoes com 7 decisões e CONTRIBUTING.md)
220. ✅ **P2**: remover código e rotas sem uso, achados por análise estática. (knip no CI: removidas uma dependência, duas reexportações e uma função sem uso; nenhum arquivo morto)

## Operação e confiabilidade

221. ✅ **P0**: logs em arquivo com rotação e limite de tamanho, com uma tela de leitura com filtro em Servidor e dados. (a API grava o registro em JSON com rodízio de 5 arquivos de 5 MB e os serviços do desktop também rodam por tamanho; tela "Registro do servidor" com filtro por nível e texto)
222. ✅ **P1**: vigia do processo: a API que travar é reiniciada sozinha, e o desktop avisa o que aconteceu. (vigia no desktop: serviço que parou ou não respondeu 3 vezes é reiniciado, até 5 por hora, com aviso na bandeja e o histórico em Servidor e dados; lógica testada em módulo, falta ver no app instalado)
223. ✅ **P1**: histórico das rotinas (últimas execuções, duração, erros) com um gráfico simples por rotina. (todas as execuções em app.rotinas_execucoes por 60 dias; gráfico de barras das últimas 30 por rotina, com falhas em vermelho)
224. ✅ **P1**: verificação periódica da integridade do banco, com aviso aos sócios. (semanal e "Verificar agora": lê todas as tabelas de ponta a ponta e lista índices inválidos; problema vira alerta crítico aos sócios)
225. ✅ **P1**: testes de queda no CI. Derrubar o processo no meio do backup, da migração e da captura, e conferir que ele volta sem perder nem duplicar dados. (db/tests/quedas.mjs derruba a migração e o backup no meio e a API e2e derruba a API no meio da captura; achou e corrigiu: migração sem transação podia ficar pela metade, documento cortado no backup nunca era recopiado e sobras .parcial ficavam para sempre)
226. ✅ **P1**: modo manutenção: aviso à equipe antes de atualizar e bloqueio de gravação durante a atualização. (aviso com data para toda a equipe e bloqueio das gravações com 503; o desktop bloqueia antes de instalar a atualização e a API nova libera ao subir)
227. ✅ **P1**: métricas no formato Prometheus para quem usa PostgreSQL ou a versão hospedada. (GET /metricas com token: pedidos, tempo de resposta, rotinas, contagens, memória e manutenção)
228. ✅ **P2**: limites por escritório na versão hospedada (armazenamento, usuários, uso da IA), com aviso antes de chegar ao teto. (pessoas, armazenamento e pedidos à IA por mês; conferidos no banco e na IA, aviso aos sócios a 80%, tela em Configurações; o operador define por rota protegida)
229. ✅ **P2**: arquivo morto: processos encerrados há anos vão para um arquivo à parte, ainda consultável, e o banco do dia a dia fica leve. (processos arquivados há N anos: andamentos compactados e texto dos documentos fora da busca; a ficha avisa e reativar traz tudo de volta)
230. ✅ **P2**: relatório mensal da saúde da instalação enviado aos sócios. (no começo do mês, e-mail e alerta aos sócios com backups, restauração, cópia externa, disco, integridade, rotinas com falha e reinícios; "Enviar agora" na tela)

## Prazos e intimações

231. 🟡 **P0**: calendário de 2027 conferido: feriados e recessos dos TJs, TRFs e TRTs mais usados, com aviso anual para revisar o ano seguinte. (calendário nacional de qualquer ano gerado sozinho, com Sexta-feira Santa e recesso, para o ano seguinte nunca faltar; feriados forenses da Justiça Federal no catálogo; revisão anual com aviso em novembro e marca de quem conferiu; os calendários próprios de cada TJ e TRT ainda precisam ser conferidos por gente na fonte)
232. **P1**: Domicílio Judicial Eletrônico (CNJ): citações e intimações das empresas clientes chegando na caixa de intimações. **[ext]** (não iniciado: depende de credenciamento no PDPJ-Br e de certificado da empresa cliente)
233. ✅ **P1**: prescrição e decadência: prazos de direito material com marco inicial, causas de interrupção e aviso com meses de antecedência. (motor com CC, art. 132, interrupção, suspensão e decadência; casos calculados à mão nos testes; cadastro na ficha do processo, aba Prescrição e avisos 180/90/30/7 dias; as regras entram na conferência do advogado, como as do 109)
234. ✅ **P1**: conferência dupla para prazos fatais escolhidos: o prazo só fica confirmado depois que dois advogados conferem. ("Exigir 2 conferências" em qualquer prazo, pelo sócio, coordenação ou quem cadastrou; estagiário não confere; soma-se à conferência dupla por tipo do 142)
235. ✅ **P1**: taxa de acerto da leitura automática das intimações. Mostra quantas vezes o prazo sugerido foi corrigido, por tipo de intimação, para saber onde confiar. (o prazo criado da intimação guarda a sugestão da IA ou das regras e se foi seguida; a caixa de intimações mostra o acerto geral, por origem e por tipo, e se o erro foi no tipo ou nos dias)
236. **P1**: leitura automática das portarias de suspensão nos sites dos tribunais mais usados (completa o 144). **[ext]** (não iniciado: cada tribunal publica as portarias num formato; a prorrogação pela portaria cadastrada à mão já existe, item 144)
237. ✅ **P2**: ciência tácita: aviso de intimação no portal do tribunal que vai ser considerada lida em 10 dias. (intimação do portal cadastrada na ficha do processo, ciência na consulta ou em 10 dias corridos com o dia útil seguinte, aviso 2 dias antes e prazo já com a data da ciência)
238. ✅ **P2**: pauta semanal por advogado, imprimível: audiências, prazos e diligências. (pauta da semana por pessoa, para imprimir, com compromissos, prazos fatais e tarefas; link na agenda)
239. ✅ **P2**: lembrete de audiência e perícia para o cliente e as testemunhas, com local e horário. (e-mail ao cliente e às testemunhas e peritos do processo, de 1 a 10 dias antes da audiência ou perícia, uma vez por pessoa; ligado em Configurações)
240. ✅ **P2**: compartilhar o calendário de feriados entre instalações (exportar e importar). (arquivo do calendário do escritório para baixar e importar em outra instalação, sem repetir e recalculando os prazos atingidos)

## Produção jurídica

241. ✅ **P1**: editor de peças no app, com modelos, campos do processo preenchidos e versões salvas no processo. (Peças na ficha do processo: em branco ou de um modelo já preenchido; cada salvamento com mudança vira versão; Word gerado nos documentos do processo; finalizar trava a edição)
242. ✅ **P1**: juntar vários PDFs em um só para protocolo, com índice e numeração de páginas. (em Preparar protocolo: PDF, foto e Word na ordem escolhida, índice na frente e "Página N de M"; guardado nos documentos do processo)
243. 🟡 **P1**: conversão para PDF/A nos tribunais que exigem. (Word em PDF/A-2b pelo LibreOffice, quando instalado no servidor; sem ele, a tela avisa que não é PDF/A; falta validar num validador de tribunal com o LibreOffice instalado)
244. ✅ **P1**: biblioteca de teses e trechos do escritório, com busca e inserção na peça. (Biblioteca no menu: teses, trechos e julgados com área e etiquetas, busca sem acento; no editor, ao lado, "Inserir no cursor" e contagem de uso)
245. ✅ **P1**: revisão da peça pela IA antes de protocolar. Confere número do processo, partes, pedidos e prazos citados com a ficha. (conferência sem IA com a ficha: número, partes, juízo, campos por preencher, pedidos, valor da causa e assinatura; com a IA ligada, soma os pontos dela sobre pedidos, prazos e datas)
246. ✅ **P2**: dividir o PDF sozinho conforme o limite de tamanho de cada tribunal. (feito no pacote do 160; o PDF juntado do 242 também é dividido em partes pelo limite do sistema escolhido)
247. ✅ **P2**: jurisprudência citada na peça guardada com ementa e link, reaproveitável. (julgado do processo (156) copiado para a biblioteca do escritório; ao inserir, entra a ementa com tribunal, número, relator, data e link)
248. ✅ **P2**: lista de conferência de protocolo por tipo de peça (procuração, custas, documentos obrigatórios). (lista padrão por tipo, que sócio ou coordenação troca; cada conferência fica registrada com quem conferiu e o que faltou)
249. ✅ **P2**: alvarás e levantamentos: controle do valor, do pedido ao dinheiro na conta, com repasse ao cliente. (Alvarás na ficha do processo: pedido, expedido, levantado e repassado; no levantamento os honorários entram como recebidos e o valor do cliente fica a repassar)
250. ✅ **P2**: pedido de documentos ao cliente pelo portal, com lista do que falta para a inicial. ("Pedir documentos" na ficha do cliente, com listas prontas; o cliente envia item por item no portal; o último conclui o pedido e avisa quem pediu)

## Financeiro

251. ✅ **P1**: contas a pagar com aprovação do sócio, boleto anexado e aviso de vencimento. (o sócio define o valor a partir do qual a conta lançada por outra pessoa espera aprovação, e o banco recusa pagar antes; boleto em PDF ou foto e código de barras na conta; alerta 3 dias antes e no dia)
252. ✅ **P1**: provisão de impostos conforme o regime (Simples ou Lucro Presumido), com o calendário de recolhimento. (aba Impostos: DAS pela alíquota efetiva; no presumido PIS, COFINS, ISS e, por trimestre, IRPJ com adicional e CSLL, com as datas de vencimento; lança as guias em A pagar uma vez por competência; é estimativa, a guia do contador manda)
253. ✅ **P1**: fechamento do mês: mês fechado não aceita lançamento retroativo sem a liberação do sócio. (o banco recusa lançar, baixar, estornar ou cancelar o que foi pago no mês fechado; só o sócio reabre, com motivo; os totais ficam guardados no fechamento)
254. ✅ **P1**: relatório mensal automático para os sócios (receita, inadimplência, resultado, previsão) por e-mail. (todo começo de mês, a partir das 8h, com comparação ao mês anterior e quem mais pagou; também na tela e com "Enviar agora")
255. ✅ **P2**: Pix pela chave do próprio escritório, com QR Code na cobrança e baixa assistida pelo extrato. (Pix e QR Code já vinham do 87; agora o identificador do Pix da cobrança na descrição do extrato aponta o lançamento na conciliação, mesmo longe do vencimento)
256. ✅ **P2**: orçamento anual por centro de custo comparado com o realizado. (aba Orçamento: valor do ano ou mês a mês, por centro ou do escritório todo, com o realizado pelo rateio de cada lançamento)
257. ✅ **P2**: risco de inadimplência por cliente, pelo histórico de atrasos. (baixo, médio ou alto pelos atrasos dos últimos 3 anos e o que está vencido; lista na aba Inadimplência e aviso na ficha do cliente)
258. ✅ **P2**: honorários por fase: a parcela é faturada quando o processo muda de fase. (parcelas por fase na ficha do processo; quando a fase passa a conter o nome, a receita é lançada e quem cadastrou é avisado, mesmo se quem mudou a fase não vê o financeiro)
259. ✅ **P2**: distribuição de lucros entre sócios, com regras e demonstrativo. (quotas que somam 100%, reserva em %, simulação do período e registro com o demonstrativo de cada sócio)
260. ✅ **P2**: conciliação do cartão de crédito do escritório. (cartões com o dia de vencimento; fatura em OFX ou CSV, sem repetir; cada compra é ligada a uma despesa sugerida, vira despesa paga no cartão ou é ignorada)

## Indicadores e relatórios

261. ✅ **P1**: painel por área: entradas, encerramentos, êxito, tempo médio e carteira ativa. (Relatórios › Indicadores: por área, no período escolhido, com êxito do ponto de vista do cliente e tempo do cadastro ao encerramento)
262. ✅ **P1**: tempo por fase do processo, e onde os processos ficam parados. (histórico de cada mudança de fase, a partir de agora; mediana em cada fase e os processos sem movimento há X dias, por fase)
263. ✅ **P1**: êxito por tipo de ação, vara e juízo, com os dados do próprio escritório. (o êxito por área, vara e juiz do 98 ganhou o tipo de ação, pela classe processual)
264. ✅ **P1**: contingências para clientes empresas: classificação provável, possível e remota, e o relatório para o balanço. (relatório para imprimir com passivo e ativo contingentes e o tratamento do CPC 25; usa a provisão do advogado ou, sem ela, o valor da causa como estimativa)
265. ✅ **P2**: tempo médio da vara até a sentença, com os dados do DataJud (jurimetria básica). (da distribuição à primeira sentença pelos andamentos dos processos do escritório: mediana, média, menor e maior por vara)
266. ✅ **P2**: relatório periódico automático para o cliente empresa (carteira, valores, riscos). (mensal ou trimestral, por e-mail ao cliente com a planilha da carteira; risco e provisão opcionais; "Enviar agora")
267. ✅ **P2**: resumo semanal por e-mail para cada advogado: o que vence, o que entrou, o que está parado. (às segundas, ligado por padrão e desligável nas notificações; não sai quando não há nada)
268. ✅ **P2**: exportação para ferramentas de BI (arquivos agendados ou um acesso só de leitura ao banco). (CSV de processos, prazos, tarefas, intimações e lançamentos pela chave da API; no servidor próprio, com SCIADV_BI_DIR, os arquivos são gravados todo dia)
269. ✅ **P2**: relatórios salvos com filtros e envio agendado. (filtro da carteira salvo, enviado por e-mail com a planilha toda semana ou todo mês, para quem criou e as pessoas escolhidas, respeitando o sigilo)
270. ✅ **P2**: indicadores do cliente no portal (processos, fases, próximos passos). (resumo da carteira, fase de cada processo desde quando e o próximo passo escrito pelo advogado na ficha)

## Segurança e privacidade

271. ✅ **P1**: documentos cifrados no disco do servidor, não só na cópia externa. (já vinha do 12: AES-256-GCM em todo arquivo gravado, e a rotina cifra os antigos; agora a tela Segurança do escritório mostra quanto está cifrado)
272. ✅ **P1**: alerta de comportamento fora do padrão: download em massa, acesso de madrugada, muitos processos abertos em pouco tempo. (documentos ou processos abertos acima do limite em X minutos e login de madrugada avisam os sócios; limites ajustáveis)
273. ✅ **P1**: auditoria à prova de alteração (registros encadeados por hash) e exportável como prova. (cada registro guarda o hash SHA-256 do anterior do escritório; a verificação refaz a cadeia e aponta onde quebrou; exportação em JSON com os hashes e o hash do próprio arquivo)
274. ✅ **P1**: acesso de emergência ("quebra do vidro"): o sócio libera um processo restrito com justificativa, registro e aviso. (pelo número do processo, por 24 horas, com motivo obrigatório; aviso crítico ao responsável, a quem tem acesso e aos outros sócios)
275. ✅ **P1**: verificação de segurança no CI: dependências com falha conhecida e varredura automática das rotas. (o CI falha com falha alta ou crítica nova nas dependências, com uma lista revisada das aceitas e data para rever; o nodemailer foi atualizado; testes conferem que toda rota sem guarda é pública de propósito e que todo GET protegido recusa quem não entrou)
276. ✅ **P2**: cofre de credenciais dos tribunais e dos certificados, com registro de cada uso. (senhas cifradas e certificados; o sócio libera cada item para quem precisa; ver a senha ou baixar o certificado pede o motivo e fica registrado; aviso 30 e 7 dias antes de vencer)
277. ✅ **P2**: retenção por tipo de documento, com descarte registrado ao fim do prazo. (anos por tipo, da criação ou do encerramento do processo; o descarte apaga o arquivo e guarda nome, tipo, hash, regra, quem e quando)
278. ✅ **P2**: recuperação da conta do sócio admin (perdeu o celular da verificação em duas etapas) com procedimento seguro. (10 códigos de recuperação de uso único, guardados só em hash; o uso avisa os sócios; outro sócio continua podendo desligar a verificação de alguém)
279. ✅ **P2**: política de senha e de sessão configurável por papel. (senha mínima, troca, duas etapas obrigatórias e inatividade por papel; vazio segue o escritório; a senha mínima vale a mais exigente)
280. ✅ **P2**: plano de resposta a incidente pronto, com o modelo de comunicação à ANPD e aos titulares. (passos do plano, registro do incidente com o prazo de 3 dias úteis da Resolução CD/ANPD 15/2024 e rascunhos da comunicação à ANPD e aos titulares com o encarregado do escritório)

## Integrações

281. ✅ **P1**: e-mail no processo: mensagem encaminhada para o endereço do processo vai para a pasta dele, com os anexos. (cada processo tem um endereço: caixa+p-código@domínio, ou o código no assunto; o e-mail (.eml) e os anexos entram nos documentos do processo e o responsável é avisado; usa a caixa IMAP das intimações)
282. **P1**: agenda nos dois sentidos com Google e Microsoft (hoje só há a assinatura iCal). **[ext]** (não iniciado: precisa registrar o SciAdv como aplicativo no Google e na Microsoft para o acesso às agendas; hoje há a assinatura iCal nos dois sentidos, item 71)
283. ✅ **P1**: webhooks de saída: avisar outros sistemas quando entra intimação, vence prazo ou cai pagamento. (intimação nova, prazo vencendo (3 dias, 1 dia e no dia) e pagamento recebido; POST assinado com HMAC-SHA256, novas tentativas em 1 min a 6 h, desliga após 20 falhas; endereço https e fora da rede interna)
284. ✅ **P1**: documentação navegável da API pública (OpenAPI), com exemplos. (OpenAPI 3.1 aberta em /api/v1/openapi.json e a página navegável com exemplos em Equipe › Integrações)
285. **P2**: Google Drive e OneDrive: abrir e salvar documentos do processo. **[ext]** (não iniciado: precisa registrar o SciAdv como aplicativo no Google e na Microsoft)
286. ✅ **P2**: Zapier e Make, por meio dos webhooks e da API. (Zapier e Make assinam e cancelam os eventos sozinhos pela chave da API (POST e DELETE /v1/webhooks), com a lista de eventos em /v1/eventos)
287. **P2**: PJe: protocolo de peças pelo MNI. **[ext]** (não iniciado: o MNI do PJe exige credenciamento do sistema no tribunal e o certificado do advogado)
288. 🟡 **P2**: rastreio de cartas e AR dos Correios no processo. **[ext]** (objetos cadastrados no processo, com o código conferido pelo dígito; com o contrato dos Correios (usuário, código de acesso e cartão), consulta a cada 6 horas e aviso na entrega; testado com um servidor que imita a API dos Correios, a real ainda não)
289. 🟡 **P2**: telefonia: ligações registradas no atendimento do cliente. **[ext]** (a central telefônica manda cada ligação para /v1/ligacoes e ela vira atendimento do cliente pelo telefone, sem repetir; nenhuma central específica testada ainda)
290. ✅ **P2**: boletim por e-mail para clientes que consentiram (novidades legais, avisos do escritório). (só para quem consentiu, com data e origem (ficha do cliente ou portal); cada e-mail traz o link de saída, com confirmação por botão)

## Celular e acesso

291. ✅ **P1**: celular sem internet: prazos, agenda e tarefas do dia disponíveis offline, sincronizados ao voltar. (opção em Minha segurança, por aparelho: o dia (prazos de 45 dias, agenda e tarefas, sem a lista de clientes) fica no IndexedDB cifrado com AES-GCM por uma chave que não sai do aparelho, vale 3 dias e é renovado a cada 30 minutos com internet; a página sem conexão mostra o dia e anota tarefas, enviadas quando a conexão volta; desligar ou sair apaga tudo)
292. 🟡 **P1**: acesso de fora do escritório sem abrir porta no roteador (túnel seguro). **[ext]** (a porta 47801 do servidor, só local, para o Tailscale ou o Cloudflare Tunnel, marca todo acesso como "de fora" e segue a política do escritório; guia passo a passo na Ajuda; falta testar com um túnel de verdade e, se quiser, embutir o túnel no instalador)
293. ✅ **P1**: notificações com ação: marcar o prazo como cumprido ou adiar a tarefa direto do aviso. (tarefa: "Concluir" e "Adiar 1 dia"; prazo: "Cumprido" dá baixa sem comprovante só para sócio-administrador ou coordenador com a permissão, os demais abrem o processo para anexar o protocolo; só no aviso da própria pessoa)
294. ✅ **P1**: modo audiência: ficha resumida, notas rápidas e registro do resultado com os próximos prazos. (tela Audiências (hoje e amanhã) e /audiencia/:id: partes, prazos, últimos andamentos e documentos; o resultado fica no compromisso e vira nota no processo; o prazo da audiência é criado ali mesmo)
295. ✅ **P2**: compartilhar do celular para o SciAdv (foto, PDF, áudio) direto no processo. (o app instalado aparece no "Compartilhar" do Android; os arquivos esperam 30 minutos, só para a mesma sessão, enquanto a pessoa escolhe o processo)
296. ✅ **P2**: assinatura do cliente na tela do celular, presencialmente. (quadro para assinar com o dedo; o SciAdv guarda um PDF novo com a página de assinatura: declaração, SHA-256 do original, nome, CPF, data, IP e a nota da Lei 14.063/2020 (assinatura eletrônica simples))
297. ✅ **P2**: endereço do fórum com rota até a audiência. (Google Maps, Waze e Mapas da Apple no modo audiência, na agenda e no Meu dia)
298. ✅ **P2**: celular testado com leitor de tela e fonte grande. (teste no navegador em 375×812 com toque: 12 telas do dia a dia sem rolar para o lado, inclusive com a letra em 200%, e o axe sem violação grave; o teste achou e corrigiu grades, filtros e caixas que empurravam a tela)
299. ✅ **P2**: atalhos na tela inicial do celular (novo prazo, agenda do dia). (segurar o ícone do app: agenda de hoje, meus prazos, audiências de hoje e digitalizar; o prazo novo nasce da intimação ou do processo, por isso o atalho é para a lista)
300. **P2**: app nas lojas (Android e iOS) com o mesmo código do celular. **[ext]** (não iniciado: precisa das contas de desenvolvedor do Google Play e da Apple; o app instalado pelo navegador já cobre notificações, atalhos e compartilhar)
