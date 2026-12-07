# SciAdv: quarta rodada (tarefas 301 a 500)

Avaliação de 06/12/2026, com a terceira rodada (`docs/BACKLOG-3.md`) concluída no que dependia só
de código. Esta rodada nasceu de uma comparação com o que está no mercado: **Astrea (Aurum)**,
**Themis (Aurum)**, **ADVBOX**, **Projuris ADV**, **SAJ ADV (Softplan)**, **CPJ-3C**, **EasyJur**,
**Jusbrasil / Digesto / Escavador**, **ZapSign**, **Asaas**, e a leva nova de CRMs jurídicos de
WhatsApp com IA (Chat Jurídico, Lawtrex, NOUS, Causa, Juris Bots, SabioAdv).

## O que a comparação mostrou

O SciAdv já cobre, e em vários pontos com mais cuidado do que o mercado, o **núcleo da gestão**:
processo, intimação, prazo (com motor próprio, testado e com testes de mutação), tarefa, agenda,
documento, financeiro, portal do cliente, auditoria encadeada, RLS por escritório, backup testado,
desktop que roda sozinho sem TI. Nada disso precisa ser refeito.

As diferenças que o mercado explora e que o SciAdv ainda não tem são de cinco tipos:

1. **A porta de entrada do cliente.** Os concorrentes novos não brigam por gestão, brigam pelo
   WhatsApp: atendimento com API oficial da Meta, triagem por IA, funil com rastreio do anúncio que
   trouxe o lead, contrato e pagamento fechados na própria conversa. O SciAdv tem funil (31),
   portal (184) e WhatsApp pelo 92/148/182, mas não tem uma **caixa de atendimento** de verdade.
2. **IA que opera, não que resume.** A Donna da ADVBOX responde "quais tarefas estão atrasadas" com
   os dados do escritório; o Flowter gera a próxima tarefa sozinho; o Jux da Aurum escreve a peça.
   O SciAdv tem IA pontual (42, 51, 141, 161, 162, 166, 167, 245). Falta o **copiloto com os dados
   reais** e as **automações que disparam sem ninguém pedir**.
3. **Medir trabalho, não presença.** O Taskscore da ADVBOX dá peso em pontos a cada tarefa e vira a
   base de meta, custo e bônus. O SciAdv mede produtividade por contagem (95, 192). Falta o peso.
4. **As áreas do direito.** Previdenciário, trabalhista, criminal, família e o massificado têm
   cálculo, documento e esteira próprios. Hoje o SciAdv é neutro de área, o que é bom para a base
   e ruim na hora de vender para quem é especialista.
5. **O negócio do SciAdv.** Licença, assentos, cobrança, loja de integrações, importador de quem
   vem do concorrente, instalação em rede corporativa. Sem isso o produto não escala além do
   primeiro escritório.

Legenda: **[ext]** depende de conta, contrato ou serviço de terceiros.
Prioridade: **P0**, risco para o uso real; **P1**, importante nos primeiros meses; **P2**, diferencial.

## Atendimento e captação

301. ✅ **P0**: caixa de atendimento unificada: WhatsApp, e-mail, portal e telefone na mesma tela, por cliente e por lead, com quem está atendendo e o que falta responder. (uma conversa por pessoa e canal, com estado (esperando o escritório, esperando a pessoa, resolvida), dono, não lidas e a última mensagem; telefone e balcão entram pela tela, com a anotação do que a pessoa disse; a resolvida reabre se a pessoa voltar em até 7 dias)
302. 🟡 **P0**: WhatsApp pela API oficial da Meta (Cloud API): número do escritório, vários atendentes, histórico dentro do processo e do cliente. **[ext]** (a Cloud API já vinha do 182; agora a mensagem recebida entra na caixa com dono e a de número desconhecido cria contato e lead; testado com um servidor que imita a Meta, falta o número e o app de verdade)
303. 🟡 **P1**: modelos de mensagem aprovados pela Meta (templates), com variáveis do processo, para poder iniciar conversa fora da janela de 24 horas. **[ext]** (o modelo é cadastrado com o nome e o texto como estão na Meta e o que cada {{n}} recebe (cliente, processo, escritório, data, livre); a tela mostra a prévia e avisa quando a janela fechou; a aprovação do modelo é na Meta)
304. ✅ **P1**: triagem do lead por IA na primeira mensagem: área do direito, urgência, comarca e se é caso do escritório, antes de ocupar um advogado. (opcional; a IA responde área, urgência, comarca, se é questão jurídica e um resumo, a área entra na oportunidade e quem atende confere ou troca; a triagem conferida fica marcada como de pessoa)
305. ✅ **P1**: funil com origem do lead rastreada: anúncio, campanha, indicação, site, QR Code impresso, com `utm` guardado até o contrato. (campanha, anúncio, utm e o termo buscado ficam na oportunidade e aparecem no relatório por campanha, com quantos fecharam; o QR Code impresso ainda é gerado fora do app)
306. ✅ **P1**: resposta fora do horário com aviso honesto do prazo de retorno e agendamento do primeiro atendimento na própria conversa. (dias e horas do escritório, no fuso dele; o texto diz se volta hoje, amanhã ou na segunda, leva a linha do escritório e o link de agendamento, e sai uma vez por conversa)
307. ✅ **P1**: tempo de primeira resposta medido por canal, com meta e aviso ao responsável quando passa. (mediana e pior caso por canal e o atraso por pessoa, tirados das mensagens; passando da meta, o aviso vai a quem atende ou, sem dono, à coordenação e aos sócios)
308. 🟡 **P1**: contrato e procuração assinados na conversa: link de assinatura enviado no WhatsApp e confirmação de volta no atendimento. (o link da assinatura pendente (ZapSign, item 79) vai na conversa com um clique; a assinatura concluída ainda só aparece no documento, não volta como mensagem)
309. ✅ **P1**: pagamento da entrada no fechamento: link ou Pix na conversa e o lançamento já nascendo na ficha. **[ext]** (fechar a proposta cria a entrada e as parcelas; o link da cobrança (Asaas ou Pix, item 87) vai na conversa com um clique)
310. ✅ **P2**: fila de distribuição de leads entre advogados, por área, carteira e disponibilidade, com rodízio justo. (quem está no rodízio é escolhido na tela; o próximo é quem tem menos conversa aberta e, empatando, segue a ordem circular; quem está de férias ou licença fica de fora sozinho; a tela mostra quem pegaria o próximo)
311. ✅ **P2**: motivo da perda do lead obrigatório, com relatório do que mais faz perder caso. (o motivo já era obrigatório (item 31); agora o relatório soma por motivo, com o valor estimado deixado na mesa, ao lado do que cada origem trouxe)
312. ✅ **P2**: score do caso na captação: viabilidade, valor estimado e esforço, a partir do histórico do próprio escritório. (0 a 100 com a conta aberta: êxito na área, valor contra o honorário médio e a duração média, com a confiança pelo número de casos encerrados; pouco histórico puxa para o meio)
313. ✅ **P2**: proposta de honorários gerada do atendimento, com três opções e validade, acompanhada até o aceite. (até três opções (só êxito, entrada e parcelas, misto), link próprio para o cliente escolher ou recusar com motivo, aviso na hora a quem criou, e o fechamento virando contrato, entrada e parcelas no financeiro)
314. ✅ **P2**: lembrete de retomada: lead que parou de responder volta para a fila em 2, 7 e 30 dias. (régua ajustável, contada do último contato; cada degrau avisa quem cuida do lead e o último diz que é a última tentativa)
315. ✅ **P2**: avaliação do atendimento logo depois do primeiro contato, separada da pesquisa de satisfação do caso (185). (nota de 1 a 5 por link, pedida depois de resolver a conversa, inclusive a quem não virou cliente; nota 1 ou 2 avisa a coordenação)
316. **P2**: página de captação por área com formulário, prova social e agendamento, gerada pelo próprio app. **[ext]** (não iniciado: a página do escritório existe (item 188), falta a versão por área)
317. **P2**: chamada de vídeo com o cliente dentro do app, com registro no atendimento. **[ext]** (não iniciado: depende de um serviço de vídeo)
318. **P2**: gravação e transcrição do atendimento por telefone e vídeo, com resumo e tarefas sugeridas (fecha o 190). (não iniciado: a gravação e a transcrição à mão já ficam no atendimento (item 190); falta um serviço que transforme áudio em texto)
319. ✅ **P2**: parceiros e indicações: cadastro, comissão por caso fechado e repasse acompanhado no financeiro. (parceiro com percentual, indicação ligada ao lead e, ao fechar a proposta, a comissão nasce como despesa a pagar, com o acompanhamento até o pagamento)
320. ✅ **P2**: conformidade com o Provimento 205/2021 da OAB na captação: textos de publicidade conferidos antes de publicar, com o que é proibido. (promessa de resultado, preço e promoção, comparação e superlativo, captação de clientela, sensacionalismo, caso concreto e a falta da OAB; a conferência não aprova nada: o escritório decide e a decisão fica com nome e data)

## IA que trabalha

321. ✅ **P0**: copiloto do escritório: pergunta em linguagem comum sobre processos, prazos, tarefas, agenda e financeiro, respondendo só o que a pessoa tem permissão de ver, com a fonte de cada número. (a IA escolhe uma de 13 consultas prontas, nunca escreve SQL; a consulta roda com o login de quem perguntou, então a RLS decide o que aparece; a resposta sai só das linhas que voltaram, com os links para conferir; o que ele não sabe ele diz)
322. ✅ **P0**: custo da IA visível: quanto cada recurso gastou no mês, por pessoa e por tipo, com teto por escritório e corte antes de estourar. (cada chamada fica registrada com uso, modelo, tokens, tempo e custo; o preço de cada modelo é cadastrado pelo escritório, porque o SciAdv não inventa preço; o teto corta antes da chamada e avisa a 80%)
323. 🟡 **P1**: IA local opcional (modelo no próprio servidor) para escritórios que não querem mandar dado nenhum para fora, com o mesmo conjunto de recursos reduzido. **[ext]** (o escritório aponta o endereço do servidor e o nome do modelo, e todas as chamadas passam a ir para lá; o servidor precisa atender a mesma API de mensagens (um proxy compatível na frente do Ollama, por exemplo); testado contra um servidor que imita essa API, não contra um modelo local de verdade)
324. ✅ **P1**: escolha do modelo por tarefa (rápido e barato para triagem, forte para peça), com registro de qual modelo gerou o quê. (19 usos listados, cada um com modelo e esforço próprios e um padrão sensato; o modelo usado fica no registro da chamada e na tela do custo)
325. ✅ **P1**: toda resposta da IA com as fontes clicáveis, e nenhuma afirmação sobre processo sem o andamento que a sustenta. (o copiloto devolve as linhas que leu como links; as linhas vão para a IA sem ids; a pergunta sobre um documento devolve o trecho de onde tirou a resposta)
326. ✅ **P1**: próxima tarefa gerada sozinha quando a tarefa anterior termina ou o processo muda de fase, com responsável e prazo em dias úteis, pelas esteiras (63) e revisável. (virou caso das regras do 327: os gatilhos "tarefa concluída" e "processo mudou de fase" criam a tarefa seguinte com responsável e data, e tudo fica registrado)
327. ✅ **P1**: regras do escritório em "quando acontecer isso, faça aquilo", montadas na tela, sem programar, com teste antes de ligar. (8 gatilhos, condições por campo do gatilho e 4 ações: criar tarefa, avisar, etiquetar e trocar o responsável; o teste mostra quantos casos dos últimos 30 dias teriam entrado, sem fazer nada; a regra só liga depois de testada e nunca age duas vezes no mesmo caso)
328. ✅ **P1**: resumo do processo em uma página, atualizado a cada andamento novo, para quem pega o caso no meio. (o resumo guarda até onde leu e só é refeito quando entra andamento depois disso, com teto de 3 processos por volta da rotina)
329. ✅ **P1**: resumo da semana por pessoa escrito pela IA a partir do que de fato andou, para a reunião de segunda. (na segunda de manhã, com prazos baixados, tarefas concluídas, audiências, peças e intimações da semana; semana sem nada não vira texto)
330. ✅ **P2**: tradução do andamento para o cliente em linguagem simples, com aprovação do advogado antes de sair (amplia o 92). (ferramenta de texto no copiloto: o advogado cola o trecho e recebe a versão sem juridiquês, para revisar antes de mandar)
331. ✅ **P2**: comparação de versões de documento pela IA: o que mudou e o que isso significa. (duas versões do mesmo documento, com o que entrou, o que saiu e o efeito prático para o cliente)
332. ✅ **P2**: pergunta sobre um documento específico, com a resposta apontando a página e o trecho. (o documento vai em blocos numerados e a resposta cita o bloco; os blocos citados voltam inteiros para a pessoa ler o que a IA leu)
333. 🟡 **P2**: busca por sentido no acervo, não só por palavra: "casos parecidos com este" achando processo, peça e julgado. (a busca por palavra no acervo já existe (item 166); a busca por sentido precisa de vetores, e o banco embutido (PGlite) não tem a extensão para isso — fica para quem usa PostgreSQL de verdade)
334. ✅ **P2**: achar o precedente contrário antes do adversário: a IA aponta o que enfraquece a tese da peça. (lista os pontos frágeis, o que falta provar e o entendimento contrário, marcando [CONFERIR] em vez de inventar julgado, e termina dizendo qual é o ponto mais frágil)
335. 🟡 **P2**: audiência transcrita e resumida, com os pontos que viraram prazo ou tarefa. **[ext]** (a transcrição colada ou gravada vira resumo e lista do que fazer; transformar o áudio em texto ainda depende de um serviço de fora)
336. **P2**: ditado: o advogado fala e a nota, o andamento ou o rascunho da peça nascem escritos. (não iniciado: depende de reconhecimento de fala no navegador ou de um serviço de fora)
337. ✅ **P2**: conferência de cálculo pela IA sobre a planilha do adversário, apontando onde as contas divergem. (compara as duas contas, aponta parcela que falta, valor que diverge, índice e juros, e diz qual é a maior divergência; não refaz o cálculo nem inventa índice)
338. ✅ **P2**: o que a IA não pode fazer, escrito e aplicado: nada de assinar, protocolar, dar baixa em prazo ou mandar mensagem a cliente sem gente no meio. (8 limites na tela, cada um com o porquê e onde está a trava; o teste confere que as regras e as rotinas de IA só criam tarefa, aviso, etiqueta e responsável)
339. ✅ **P2**: avaliação contínua da IA do próprio escritório: amostra de sugestões conferidas por gente, com acerto por tipo, como já existe para intimação (235). (a triagem do atendimento e o polegar do copiloto viram amostra; a tela mostra o acerto por uso e avisa que abaixo de 10 conferências o número ainda não diz nada)
340. ✅ **P2**: aviso quando a IA erra muito num tipo de tarefa, com desligamento sugerido daquele uso até revisar o modelo ou o prompt. (abaixo de 60% de acerto em 10 ou mais conferências nos últimos 60 dias, a coordenação e os sócios são avisados, uma vez por mês e por uso)

## Produtividade e gestão da equipe

341. ✅ **P1**: peso em pontos por tipo de tarefa, sugerido pelo sistema e ajustado pelo escritório, com a pontuação de cada pessoa no período. (11 tipos prontos ao criar o escritório, com peso e tempo típico; a tarefa guarda os pontos do momento, então mudar o peso depois não reescreve o passado; o placar mostra pontos, tarefas e horas por pessoa)
342. ✅ **P1**: meta de pontos por pessoa e por equipe, com acompanhamento diário e aviso de quem está muito acima ou muito abaixo. (a comparação é com o esperado até hoje, não com a meta do mês inteiro; bem abaixo avisa a pessoa e a coordenação, bem acima avisa também, porque costuma ser carga mal distribuída)
343. ✅ **P1**: custo por ponto: a folha e os custos fixos divididos pela produção, para saber quanto custa cada tipo de tarefa. (despesa paga do mês dividida pelos pontos entregues, mês a mês; mês sem pontos não vira divisão por zero, fica em branco)
344. ✅ **P1**: carga de trabalho em pontos, não em quantidade, na redistribuição de prazos e tarefas (amplia o 145). (o placar e o combinado da equipe mostram pontos, horas e processos por pessoa; o painel de prazos do 145 continua para arrastar)
345. ✅ **P1**: bônus e participação calculados por pontos e por resultado, com o demonstrativo de cada pessoa. (simulação antes de fechar, pesos entre pontos e prazos no prazo escolhidos na hora, sobra do arredondamento para a maior parte e o fechamento só pelo sócio administrador)
346. ✅ **P1**: tempo real por tarefa comparado ao peso, para corrigir pesos irreais em vez de culpar a pessoa. (a mediana do tempo apontado em cada tipo contra o peso combinado, com a sugestão que iguala os pontos por hora do escritório; só sugere com 5 ou mais tarefas cronometradas)
347. ✅ **P1**: painel do dia de cada pessoa com no máximo o que cabe no dia, e o resto explicitamente empurrado. (capacidade em pontos por pessoa; prazo de hoje ou atrasado entra sempre, mesmo estourando o dia, e o estouro é dito; o que não coube fica numa lista à parte)
348. ✅ **P2**: foco: período sem notificação, com os prazos críticos ainda passando. (de 30 minutos a 4 horas, com motivo; no celular só o aviso crítico passa, e o sino continua guardando tudo)
349. 🟡 **P2**: chat interno da equipe por processo e por caso, com menção e o histórico ficando no processo. (o fio do processo e da tarefa com menção já existe (itens 35 e 64); agora o comentário pode responder a outro e guarda quem já leu, mas a tela do fio com "não lido" ainda não foi feita)
350. ✅ **P2**: base de conhecimento interna do escritório: como fazemos cada coisa, ligada à tela e à tarefa onde serve. (busca sem acento no título e no texto, etiquetas e a tela em que o artigo aparece; escrita pela gestão, lida por todos)
351. ✅ **P2**: avaliação de desempenho por período, juntando pontos, prazos cumpridos, retrabalho e a nota do coordenador. (os números vêm do sistema e ficam guardados com a avaliação; a pessoa é avisada, lê e marca como lida, e ninguém vê a avaliação dos outros)
352. ✅ **P2**: controle de ponto dos estagiários, com a jornada do contrato e aviso de excesso. (jornada por pessoa ou do escritório; as horas apontadas por semana aparecem contra a contratada e o excesso avisa a pessoa e a coordenação)
353. 🟡 **P2**: escala de plantão e de férias no calendário, com cobertura obrigatória antes de aprovar a ausência (amplia o 191). (a escala mostra plantão e ausências com quem cobre cada uma; a redistribuição antes da ausência já existe (item 191), mas ainda é possível cadastrar a ausência sem escolher substituto)
354. ✅ **P2**: retrabalho medido: peça devolvida pela revisão, prazo recadastrado, tarefa reaberta, por pessoa e por tipo. (devolução na revisão, delegação não aceita e prazo reaberto, somados por pessoa na tela de desempenho, com o aviso de que o número mede o processo e não a pessoa)
355. ✅ **P2**: reunião de equipe com pauta gerada do sistema: o que atrasou, o que vence, o que travou. (prazos atrasados, os da semana, tarefas paradas há 14 dias, sem dono, delegadas sem aceite e carteira acima do teto)
356. 🟡 **P2**: onboarding do novo colaborador com trilha, acessos e primeiro caso acompanhado, com o progresso visível ao coordenador. (a trilha por papel e o progresso da equipe já existem (item 196); falta a lista de acessos a liberar e o primeiro caso acompanhado)
357. ✅ **P2**: carteira por advogado com teto: avisa antes de passar do número de processos que a pessoa consegue cuidar. (teto do escritório ou por pessoa; passar do teto avisa a coordenação e aparece na pauta da reunião)
358. ✅ **P2**: delegação com aceite: a tarefa delegada espera o "recebi" e volta ao delegante se ninguém aceitar. (opcional, com o prazo em horas escolhido pelo escritório; quem recebe aceita ou devolve na hora com o motivo, e o que ninguém aceitou volta sozinho)
359. ✅ **P2**: saída de colaborador: lista do que ele é responsável, com redistribuição obrigatória antes de encerrar o acesso. (a tela lista processos, prazos, tarefas, audiências e clientes da pessoa e passa a carteira inteira para outra de uma vez, avisando quem recebeu; o último dia fica cadastrado)
360. ✅ **P2**: quem fez o quê em cada processo, para a hora de dividir honorário de êxito entre quem trabalhou. (pontos, horas apontadas, prazos baixados e peças por pessoa, com uma divisão sugerida (60% produção, 40% tempo) para a conversa, não para decidir sozinha)

## Áreas do direito

361. ✅ **P1**: previdenciário: cadastro do CNIS, contagem de tempo de contribuição, carência e simulação do benefício, com o que falta para cada regra. (CNIS do segurado com vínculos; tempo de contribuição contando as duas pontas e concomitância uma vez só; conversão de tempo especial pelo fator; carência por mês; as sete regras (idade, direito adquirido, pontos, idade progressiva, pedágio de 50% e de 100%, rural) com o que cada uma pede, o que a pessoa tem, o que falta e em que mês vai fechar)
362. 🟡 **P1**: previdenciário: cálculo da RMI e dos atrasados com correção, e a conferência contra o cálculo do INSS. (RMI pela média de 100% dos salários de 07/1994 em diante, corrigidos pelo INPC, coeficiente de 60% + 2% por ano, piso e teto do ano da DIB, atrasados mês a mês com o 13º proporcional e a diferença contra o que o INSS concedeu. Parcial: a correção dos atrasados é feita na tela de liquidação, não aqui; e a conta precisa da conferência de um advogado antes de valer em caso real)
363. ✅ **P1**: trabalhista: cálculo de verbas rescisórias, horas extras, adicionais e FGTS, com a planilha para juntar. (verbas rescisórias pelos seis motivos, com a projeção do aviso indenizado nos avos; horas extras com DSR da Súmula 172 e reflexos em 13º, férias e FGTS; adicional noturno com hora reduzida, insalubridade sobre o mínimo e periculosidade; a tela mostra verba, base e valor, pronta para juntar)
364. ✅ **P1**: trabalhista: controle da audiência una, do acordo e das parcelas do acordo até a quitação. (audiência una com a proposta nossa, a deles e o teto autorizado pelo cliente; o acordo que sai dela é o objeto do item 366, com as parcelas acompanhadas até a quitação)
365. ✅ **P1**: cálculo de liquidação com os índices oficiais por tribunal (amplia o 157), com memória de cálculo imprimível. (regra por tribunal ou regime em ref.indices_tribunal, com a fonte: IPCA-E e SELIC do trabalhista (ADCs 58 e 59), SELIC da Fazenda (EC 113/2021) e a Lei 14.905/2024 no geral; a fonte entra na primeira linha da memória de cálculo)
366. ✅ **P1**: acordo como objeto próprio: parcelas, garantias, descumprimento, execução do acordo e baixa quando quita. (app.acordos com parcelas geradas na hora, garantias, o que acontece se descumprir escrito ao fechar, multa e juros do atraso calculados, estado próprio e quitação automática quando a última parcela cai)
367. ✅ **P1**: cumprimento de sentença: a partir do trânsito, cria o cálculo, o prazo e a peça, sem recomeçar o processo do zero. (do trânsito em julgado saem o prazo de 15 dias úteis do art. 523 (pelo motor de prazos, com o calendário) e a peça em rascunho no mesmo processo; a segunda tentativa é recusada dizendo quando foi aberto. O cálculo do débito é de propósito na tela de liquidação: os valores e o termo inicial dos juros são decisão de quem assina)
368. ✅ **P1**: família: cálculo e revisão de alimentos, acompanhamento do pagamento e o pedido de prisão quando atrasa. (obrigação por percentual do rendimento, salários mínimos ou valor fixo; débito mês a mês separando as três prestações da Súmula 309 do STJ do que vai para execução; revisão pelo rendimento de hoje; mês sem o dado da base fica de fora e o cálculo diz quantos)
369. ✅ **P1**: criminal: execução penal com atestado de pena, detração, remição e as datas de progressão e de livramento. (atestado de pena com detração, remição por trabalho (1 por 3) e estudo (1 por 12 horas), falta grave perdendo um terço dos remidos e reiniciando a contagem (Súmula 534 do STJ), condenação somada, as oito frações do art. 112 da LEP e o livramento do art. 83 do CP, com a divergência do reincidente não específico dita em vez de escondida)
370. ✅ **P1**: criminal: controle de prazos de prisão, audiência de custódia e flagrante, com o plantão (149). (prisões abertas com os prazos em horas: custódia em 24 horas (CPP, art. 310), temporária de 5 ou 30 dias e revisão da preventiva a cada 90 dias (CPP, art. 316); o que corre em horas aparece no topo do plantão, com o que falta e o fundamento, porque não espera o expediente)
371. ✅ **P1**: massificado: ação em lote a partir de uma planilha, com a peça gerada por linha e o protocolo em fila. (planilha (.xlsx ou .csv) vira lote, cada título de coluna virando campo do modelo; a linha incompleta é apontada antes de gerar; a peça sai por linha em rascunho e só vai para a fila de protocolo depois de alguém marcar que conferiu)
372. ✅ **P1**: massificado: triagem em lote dos andamentos repetidos, com regra por texto e ação em massa. (regra por texto contido (sem acento, sem caixa, e de propósito não é expressão regular), pilhas por regra com amostra antes de aplicar, ação em massa (dar por visto, ignorar, etiquetar, abrir tarefa) e sugestão de regra a partir do que mais repete)
373. 🟡 **P2**: tributário: controle de débito, parcelamento, compensação e as certidões com data de validade. (cadastro de débito fiscal com tributo, ente, dívida ativa, situação (em aberto, parcelado, compensado, suspenso, quitado, ajuizado), parcelas pagas e com o que foi compensado. Parcial: é controle, não cálculo — não atualiza o débito nem gera a guia)
374. ✅ **P2**: certidões: pedido, guarda e aviso de vencimento das certidões usadas pelo escritório e pelos clientes. (certidões do escritório e dos clientes com emissão, validade, se é negativa e o arquivo; o aviso de vencimento aparece no topo das áreas e vale para os próximos 30 dias)
375. ✅ **P2**: precatórios e RPV: posição na fila, cessão, atualização do valor e o recebimento. (precatório e RPV com ente, ano do orçamento, posição na fila, preferência por idade, doença ou deficiência, cessão com cessionário e o recebimento; só quem vê o financeiro entra)
376. 🟡 **P2**: depósitos judiciais e contas vinculadas: saldo, rendimento e levantamento, ligado ao alvará (249). (depósito judicial com banco, conta, valor, saldo conferido, levantamento e o alvará ligado. Parcial: o saldo é lançado à mão — não há conexão com o banco para buscar rendimento)
377. ✅ **P2**: consumidor: cálculo do dano, histórico de condenações por fornecedor e a tese que funcionou. (condenações por fornecedor com tema, tese, resultado, dano moral e material e instância, ordenadas por fornecedor para o próximo pedido nascer do que já funcionou)
378. ✅ **P2**: imobiliário e contratos: controle de garantia, vencimento, reajuste e renovação. (contratos do cliente com objeto, contraparte, vigência, índice e mês do reajuste, renovação, garantia com vencimento e os dias de aviso; vencimento e garantia entram no aviso das áreas)
379. 🟡 **P2**: empresarial: recuperação judicial e falência com habilitação de crédito e assembleia. (habilitação de crédito por classe (trabalhista, garantia real, quirografário, ME e EPP, extraconcursal) com valor pedido e admitido, e assembleia com convocação, pauta e votos por classe. Parcial: o quórum não é apurado pelo sistema — os votos são lançados como vieram da ata)
380. 🟡 **P2**: esteira própria por tipo de ação, com os prazos e as peças daquela área já nos lugares certos. (o modelo de esteira ganhou área e classe da ação, então a esteira da área já abre com as etapas dela. Parcial: os prazos e as peças de cada área não vêm preenchidos de fábrica — o escritório monta a esteira da sua área)
381. 🟡 **P2**: biblioteca de peças por área, separada da geral, mantida por quem é da área. (a biblioteca ganhou curador e os modelos ganharam área, então dá para separar o acervo por área e dizer quem mantém. Parcial: não há tela separada por área — o filtro é dentro da biblioteca que já existia)
382. ✅ **P2**: perícia: indicação do assistente, quesitos, prazo do laudo e o acompanhamento até a impugnação. (perícia do deferimento à impugnação: tipo, perito do juízo, assistente técnico (de fora ou da equipe), honorários, quesitos com data, prazo do laudo (que entra no aviso de vencimento), laudo anexado e a data limite para impugnar)
383. ✅ **P2**: testemunhas: arrolamento, intimação, contato e a confirmação de presença na audiência. (testemunhas com qualificação, contato, se é nossa, arrolamento, estado da intimação, a audiência da agenda, a confirmação de presença e se compareceu)
384. 🟡 **P2**: cálculo de custas e preparo por tribunal, com a guia gerada e o comprovante no processo. (cálculo de custas pela tabela do tribunal, com percentual, mínimo, teto, porte e a fonte na memória; sem a tabela cadastrada, diz o que fazer em vez de inventar valor. Parcial: a tabela é carregada pelo escritório (muda por tribunal e por lei estadual) e a guia não é gerada nem o comprovante anexado automaticamente)
385. 🟡 **P2**: tabela de honorários da OAB por área e estado, como piso na hora de propor. (piso da tabela da OAB por UF e área, conferido na hora de propor, sem bloquear: a tabela é referência e há caso que justifica cobrar menos, então o sistema pede para registrar por que foi menos. Parcial: a tabela de cada seccional é carregada pelo escritório — o SciAdv não embute valor de honorários)

## Cliente empresa e departamento jurídico

386. ✅ **P1**: faturamento por diretriz do cliente: o que é faturável, limite por tipo de tarefa e recusa do que o cliente não paga. (diretrizes do cliente em três espécies, lidas na hora do trabalho: a hora do tipo que ele não paga entra como não faturável com o motivo na tela, o teto por tarefa avisa quanto vai ser glosado, e a regra do tipo vence a regra geral (dá para dizer 'pago tudo, menos reunião interna' e o contrário))
387. ✅ **P1**: orçamento por caso aprovado pelo cliente, com aviso quando o trabalho passa do aprovado. (orçamento por caso com horas, valor ou os dois; vai ao cliente, volta aprovado com o nome de quem aprovou (sem nome é recusado), e a partir daí o aprovado é comparado com o realizado, avisando no percentual combinado e de novo ao passar de 100%)
388. ✅ **P1**: fatura no formato que o cliente corporativo exige (LEDES e planilha padrão), gerada do timesheet. **[ext]** (LEDES 1998B com os 24 campos e a planilha, geradas da mesma lista de horas; a prévia diz o total, o que falta cadastrar (LAW_FIRM_ID, CLIENT_ID, códigos UTBMS) e quantas horas a diretriz do cliente tirou. A marca [ext] era desnecessária: LEDES é formato de texto, não serviço)
389. ✅ **P1**: portal do cliente empresa com a carteira toda, filtros, relatórios e os documentos, separado do portal da pessoa física. (portal do cliente empresa como função à parte: prazo combinado medido, demandas consultivas, o que espera autorização dele, orçamento aprovado contra o realizado e contingência no padrão dele. O portal da pessoa física não recebe nenhum desses blocos)
390. ✅ **P1**: prazo de resposta combinado com o cliente por tipo de demanda, medido e mostrado no portal. (prazo de resposta e de entrega por tipo de demanda, medido no relógio do expediente (ou corrido, se foi assim que combinaram), com o acerto por tipo e os casos que estouraram — e aparece no portal do cliente)
391. ✅ **P1**: consultivo: demanda que não é processo (parecer, contrato, dúvida) com fila, responsável, prazo e entrega. (demanda consultiva com fila, tipo, solicitante do lado do cliente, responsável, prazo, entrega e hora apontada nela; a primeira resposta é marcada pelo sistema na primeira vez que alguém do escritório mexe, não por um campo que se preenche à mão)
392. 🟡 **P1**: contrato do cliente de ponta a ponta: minuta, negociação, versões, assinatura, vigência, reajuste e renovação. (o contrato do cliente (item 378) ganhou estado da minuta à assinatura, responsável, data da assinatura e as versões com o que mudou e de quem veio. Parcial: a assinatura em si usa o fluxo que já existe (item 170) — não há envio automático do contrato do cliente para assinar)
393. ✅ **P2**: diretrizes do cliente na hora da peça: o que pode e o que não pode, conferido antes de enviar. (a peça é conferida contra as diretrizes de redação do cliente antes de enviar: palavra proibida é apontada com o trecho, e o resto da diretriz é mostrado para quem assina ler. Não trava: a decisão é de quem assina)
394. ✅ **P2**: aprovações do cliente: o que precisa de autorização antes de recorrer, de acordar ou de gastar. (aprovações como objeto próprio, com o que o SciAdv diz antes de criar (se alguma diretriz realmente exige); o cliente autoriza pelo portal dizendo quem é, ou responde por telefone e a resposta é registrada com o nome; a decisão vinda de fora fica na trilha de auditoria)
395. ✅ **P2**: relatório de contingência no padrão do cliente, pronto para o balanço dele (amplia o 264). (contingência com os rótulos do cliente (provável, possível, remoto), a data de corte e a regra de provisão dele, separando o total provisionado do apenas informado em nota; sai na tela e no portal dele)
396. ✅ **P2**: vários escritórios parceiros no mesmo caso, com quem faz o quê e o rateio do honorário. (parceiros no caso com papel (líder, apoio, correspondente, parecerista, escritório externo), o que cada um faz, percentual ou valor fixo e contato; o rateio é financeiro e a RLS esconde de quem não vê)
397. 🟡 **P2**: departamento jurídico como cliente: o jurídico da empresa usando o SciAdv com os escritórios externos dele dentro. (modo jurídico interno ligado pela gestão: as áreas internas entram como clientes e os escritórios externos como parceiros do caso, com o que fazem e quanto custam. Parcial: o vocabulário da tela ainda é o do escritório que atende clientes — a troca de nomes não foi feita)
398. ✅ **P2**: compliance e política interna: denúncia, apuração e o registro, para o cliente que contrata isso. (canal de denúncia com página aberta, denúncia anônima, protocolo aleatório para acompanhar sem se identificar, apuração passo a passo, conclusão com retorno ao denunciante e relatório agregado por categoria. A denúncia é lida só pelo sócio administrador e por quem apura, pela RLS)
399. 🟡 **P2**: pesquisa de satisfação do cliente empresa por caso e por período, com o resultado ao sócio responsável. (satisfação por caso (do pior para o melhor, com o último comentário e o responsável) e por período (média e NPS por mês), tirada das pesquisas que já existem. Parcial: o envio ao sócio responsável é a tela, não um e-mail automático)
400. ✅ **P2**: reunião periódica de carteira com o cliente: pauta, ata e os compromissos gerados como tarefa. (reunião de carteira com a pauta tirada do sistema e congelada ao marcar, ata, e os compromissos nossos virando tarefa com responsável e prazo; o do cliente fica registrado sem criar tarefa para a equipe)

## Financeiro avançado

401. 🟡 **P1**: extrato do banco puxado sozinho por Open Finance, sem importar arquivo todo mês. **[ext]** (o extrato é puxado por conta, com consentimento e token cifrado, saldo e transações, rotina a cada 30 minutos e "puxar agora"; testado contra um servidor que imita a API de contas do Open Finance. A homologação no Banco Central exige a instituição ser participante registrada, o que o SciAdv não pode fazer por dentro — sem isso o caminho que funciona de verdade continua sendo o arquivo OFX)
402. ✅ **P1**: conciliação automática do que casa sem dúvida, deixando para a pessoa só o que precisa de decisão. (folga de dias e de centavos combinada pelo escritório; casa sozinho só quando um lançamento cabe, e dois candidatos iguais param de propósito e esperam quem confere; o que foi casado sozinho se desfaz em bloco)
403. ✅ **P1**: boleto e Pix lidos por foto: o código de barras e o valor entram na conta a pagar sem digitar. (linha digitável, código de barras, boleto de arrecadação e Pix (BR Code) lidos com os dígitos verificadores conferidos — módulo 10 por campo e módulo 11 geral; o fator de vencimento virou em 22/02/2025, então a data é escolhida pela mais próxima de hoje e avisa quando ainda fica longe)
404. ✅ **P1**: régua de cobrança completa, com a mensagem por canal e a parada automática quando paga (fecha o 174). (texto próprio por passo e por canal, com os campos do cliente e do lançamento; sem texto próprio, vale o do SciAdv, e a régua já parava quando o lançamento é pago)
405. ✅ **P1**: repasse ao correspondente e ao parceiro calculado e acompanhado até o pagamento, com o comprovante. (o comprovante do pagamento anexado ao repasse, com a lista do que foi pago e ainda está sem comprovante)
406. ✅ **P1**: adiantamento de despesa com prestação de contas por foto do recibo, aprovada pelo sócio. (adiantamento entregue a alguém da equipe, prestação item por item com o recibo anexado, e a decisão do sócio; o que sobra volta, o que passou é reembolsado, e aprovar sem recibo é possível mas fica registrado quantos itens ficaram sem)
407. ✅ **P1**: caixa pequeno do escritório com saldo, entrada, saída e fechamento do dia. (saldo anterior, entradas, saídas e fechamento do dia contando o dinheiro da gaveta; qualquer diferença pede explicação, o dia fechado não aceita lançamento e reabrir é do sócio)
408. 🟡 **P1**: nota fiscal emitida de verdade no município do escritório, com a baixa do recebimento. **[ext]** (município, inscrição, código do serviço, alíquota do ISS e regime cadastrados, e a tela diz o que falta; a emissão de verdade depende do padrão da prefeitura — cada município tem um webservice diferente, e o adaptador do município do escritório precisa ser escrito com os dados dele em mão. A nota feita na prefeitura continua sendo registrada à mão, com código de verificação e ISS retido)
409. ✅ **P1**: previsão de caixa com o que é provável, não só com o que está lançado: êxito esperado, acordo em curso e inadimplência histórica. (o certo e o provável em colunas separadas: o lançado de um lado, o êxito esperado com o desconto da inadimplência histórica do outro, com o mês do aperto marcado nos dois e a memória de cálculo aberta)
410. ✅ **P2**: assinatura recorrente do cliente (consultivo mensal) com cobrança automática e reajuste anual. **[ext]** (a mensalidade recorrente no Asaas já vinha do 179; agora o reajuste anual pelo índice combinado (IPCA, IGP-M ou percentual fixo) é calculado no mês do contrato e avisa o sócio com o valor novo — aplicar sozinho um aumento no boleto do cliente seria mudar o contrato sem conversa)
411. ✅ **P2**: múltiplas tabelas de hora por cliente, por senioridade e por tipo de trabalho. (tabela por cliente ou do escritório, com linha por senioridade e tipo de trabalho; a do cliente vence a do escritório, e a linha mais específica vence dentro dela — "sócio em audiência" não vale para o sócio no consultivo)
412. ✅ **P2**: honorário de êxito com cálculo pelo proveito real do cliente, não pelo valor da causa. (o contrato escolhe a base: valor da causa, proveito real do cliente ou valor fixo de êxito; pelo proveito, o cálculo espera o que o cliente recebeu ou deixou de pagar em vez de chutar, e avisa quando o proveito apurado fica longe do valor da causa)
413. ✅ **P2**: conta de cada processo: tudo que entrou e saiu daquele caso, com o resultado dele ao final. (a conta do processo com o recebido, o a receber, o gasto próprio separado do reembolsável, o custo das horas apontadas e o resultado, com a memória de cálculo)
414. ✅ **P2**: rentabilidade por cliente, por área e por sócio, juntando honorário recebido e custo de produção em pontos (343). (por cliente, área ou sócio: o recebido menos a despesa direta e menos o custo das horas pelo valor do ponto (343), com a margem)
415. ✅ **P2**: inadimplência com corte de serviço combinado: o que acontece quando o cliente não paga, escrito e aplicado. (a política escrita por cliente ou geral, do aviso ao encerramento; o sistema mostra só o passo mais grave que o atraso já alcançou e aplicar é ato de gente, registrado com nome e hora, e desfazível)
416. ✅ **P2**: integração com o contador por arquivo padrão e por acesso só de leitura (fecha o 178). (o arquivo padrão para o contador já vinha do 178; agora a chave de API tem escopo, então o contador recebe acesso só de leitura ao financeiro em vez da chave inteira)
417. ✅ **P2**: imposto do sócio: carnê-leão e livro-caixa do profissional, além do regime do escritório (252). (carnê-leão mês a mês: só a receita de pessoa física entra, o livro-caixa abate até o limite dela e a sobra passa para o mês seguinte, com a tabela do IRPF em vigor e a data do DARF; o livro-caixa é do sócio e nem outro sócio lê)
418. ✅ **P2**: conferência mensal fechada com assinatura do sócio, guardada como prova do que foi aprovado. (o sócio assina um retrato dos números do mês com os itens que conferiu; a assinatura é sha-256 do mês, dos números e de quem assinou, então mexer num lançamento daquele mês depois faz ela deixar de fechar — que é o que a conferência deve provar)

## Documentos, arquivo e protocolo

419. 🟡 **P1**: assinatura com certificado ICP-Brasil A1 e A3 dentro do app, para o que o tribunal exige (fecha o 170). **[ext]** (assinatura PAdES com certificado A1 `.pfx`/`.p12`, verificação criptográfica local de integridade e assinatura de qualquer PDF em `GET /documento/:id/verificar-icp` e na ficha do documento, e carimbo do tempo RFC 3161 opcional via `SCIADV_TSA_URL`. Parcial: certificado A3 depende de token/smartcard físico na máquina da pessoa, que o servidor não consegue assinar, e a conferência de revogação LCR/OCSP na cadeia ICP-Brasil segue pelo Verificador de Conformidade do ITI)
420. ✅ **P1**: assinatura por link do próprio SciAdv, sem depender de serviço de fora, com validação pública do documento assinado. (um link único por signatário devolvido uma única vez — só o `sha256` do token fica no banco; página aberta `/assinar/[token]` sem login com conferência opcional de CPF/CNPJ, recusa com motivo e gravação da prova do ato: IP, navegador, data e `sha256` do PDF no momento da assinatura; ao concluir todos os signatários, anexa a folha de assinaturas ao PDF e emite código público `XXXX-XXXX-XXXX` para `/validar/[codigo]`, que mostra o mínimo — sem entregar o documento — e confere localmente o `sha256` do PDF para acusar qualquer alteração)
421. ✅ **P1**: procurações e substabelecimentos controlados: quem tem poderes em cada processo, o que falta e o que está vencendo. (procuração e substabelecimento cadastrados com os poderes do art. 105 do CPC separados dos gerais, validade, outorgados e abrangência geral ou por processo; o painel "o que falta" cruza a carteira e lista o processo sem procuração que o cubra. Estar vencida é calculado pela data, e não por um rótulo que um gatilho noturno reescreveria: procuração vencida não cobre nada, e quem quiser gravar o estado grava de propósito. Substabelecer procuração revogada é recusado — quem não tem poderes não os passa adiante — e revogar não cascateia nos substabelecimentos: a tela avisa quais seguem vigentes em vez de decidir pelo advogado)
422. ✅ **P1**: arquivo físico: onde está a pasta de papel, quem pegou, quando devolve e a etiqueta com QR Code para achar. (local do arquivo em níveis (sala, armário, prateleira), com endereço e guardião para a guarda terceirizada; pasta com código sorteado num alfabeto sem O/0, I/1, L e U — ditável ao telefone e sem virar outro código na lombada; empréstimo como histórico e não como campo "com quem está", porque o campo perderia quem estava com ela em março; e a etiqueta impressa com QR Code, que leva o código da pasta e não um link de acesso: a etiqueta fica à vista de qualquer um)
423. ✅ **P1**: papel timbrado e a marca do escritório em tudo que sai impresso ou em PDF. (logo guardado cifrado como qualquer anexo, cabeçalho, rodapé e cor da marca, com as chaves de onde o timbre aparece — impressões, relatórios e peças, porque tem escritório que não quer logo na petição. Um componente só desenha o cabeçalho nas oito telas de impressão, que até aqui escreviam o nome do escritório cada uma do seu jeito, quando escreviam: a pauta não trazia nada. Sem timbre cadastrado, sai o nome e o CNPJ, que o sistema sempre tem)
424. ✅ **P1**: protocolo com comprovante obrigatório: prazo não fecha sem o protocolo anexado, salvo liberação registrada. (a regra de exigir comprovante já existia, com a liberação do gestor registrada e imposta também por gatilho no banco; o que faltava era o dado conferível e a revisão. Agora a baixa guarda o número do protocolo, o sistema e a data, e "baixas a conferir" lista as liberadas sem comprovante e as cumpridas sem número — uma exceção que ninguém revisa deixa de ser exceção)
425. ✅ **P2**: malote e protocolo físico: o que saiu, com quem, para onde e o retorno. (malote com número sequencial por escritório, portador da equipe ou de fora, espécie (malote, balcão, correio, transportadora, motoboy), rastreio e volta; cada item aponta a peça, a pasta, o documento e o prazo que ele cumpre, e vira protocolado com número e data ou recusado com motivo. Extraviado exige explicação e registra evento de auditoria: é o estado que gera responsabilidade)
426. **P2**: OCR melhor: tabela reconhecida como tabela, documento torto endireitado e a busca achando dentro da foto (amplia o 80).
427. **P2**: conferência de integridade dos documentos: hash de cada arquivo verificado periodicamente, com aviso de arquivo corrompido.
428. **P2**: lixeira com restauração para documento, processo, cliente e lançamento apagados por engano, com prazo de guarda.
429. **P2**: duplicados achados e juntados: dois cadastros do mesmo cliente ou do mesmo processo viram um, sem perder histórico.
430. ✅ **P2**: modelos com blocos reutilizáveis: mudar o endereço do escritório em um lugar e valer em todos os modelos. (tabela `app.modelo_blocos` por escritório e campo `{{escritorio.endereco}}` salvo em Configurações; `resolverBlocos` roda antes das condições e dos campos em `preencher.ts` — na geração, na prévia, na criação de peças e no rascunho de IA — para que blocos possam conter `{{campos}}` e `{{#se}}`; a tela `/modelos?aba=blocos` mostra em quais modelos cada bloco é usado e exige confirmação explícita antes de apagar um bloco em uso, com 409 na API)
431. ✅ **P2**: numeração e carimbo de páginas por padrão do tribunal na juntada (amplia o 242). (a numeração era fixa no código, embaixo à direita; virou cadastro com formato, canto, margem, fonte, primeiro número e páginas a pular. Página pulada não consome número — pular capa e índice não pode fazer a primeira peça virar "3" — e o primeiro número desloca tudo, para continuar de uma juntada anterior. O SciAdv não inventa o padrão de nenhum tribunal: nasce com dois pontos de partida e quem cadastra é o escritório, avisado de conferir no sistema do seu tribunal)
432. ✅ **P2**: documento com validade: certidão, procuração e contrato avisando antes de vencer. (validade em qualquer documento do acervo, não só na certidão, com rotina que avisa 30 e 7 dias antes no mesmo desenho do aviso de validade do cofre, sem repetir o aviso do mesmo documento no mesmo dia)
433. **P2**: exportação do processo inteiro em uma pasta organizada, para mandar a outro advogado ou devolver ao cliente.
434. **P2**: acesso ao documento por link com prazo e senha, para mandar a quem não tem conta, com registro de quem abriu.

## Jurimetria e inteligência de dados

435. **P1**: tempo esperado do caso pela vara, pelo tipo de ação e pela fase, com o que o próprio escritório viveu e o que o DataJud mostra.
436. **P1**: perfil do juízo: o que decide, em quanto tempo e o que costuma pedir antes de decidir.
437. **P1**: chance de êxito estimada no cadastro do caso, com o intervalo e a quantidade de casos que sustenta o número.
438. **P1**: valor esperado do caso: proveito provável vezes a chance, contra o custo de produção, para decidir se vale pegar.
439. **P1**: onde o escritório perde dinheiro: casos que custaram mais em pontos do que o honorário recebido.
440. **P2**: alerta de mudança de entendimento: tese do escritório afetada por decisão nova de tribunal superior. **[ext]**
441. **P2**: monitoramento de lei e norma que afeta as teses e os modelos do escritório, com a lista do que revisar. **[ext]**
442. **P2**: carteira do adversário recorrente: quantas vezes enfrentamos, com que resultado e o que funcionou.
443. **P2**: comparação anônima com outros escritórios que usam o SciAdv, com adesão voluntária.
444. **P2**: previsão de entrada de trabalho: quantas intimações e prazos esperar na semana, para dimensionar a equipe.
445. **P2**: simulação: o que acontece com a carga e o caixa se a carteira crescer 30%.
446. **P2**: painel do sócio em uma tela só, com os seis números que importam e o motivo de cada um ter mudado.
447. **P2**: exportação dos dados para quem quer analisar fora, com dicionário dos campos (amplia o 268).
448. **P2**: relatório anual do escritório pronto para a reunião de sócios, com o ano inteiro em números e texto.

## Interface e uso diário

449. **P0**: busca única com um atalho: processo, cliente, prazo, documento, pessoa e tela, achados pelo mesmo campo.
450. **P0**: atalhos de teclado para o que se faz dez vezes por dia, com a lista na tela e sem precisar do mouse.
451. **P1**: tela inicial que a pessoa monta, com os blocos que ela usa e na ordem dela.
452. **P1**: filtros salvos e favoritos em toda lista, com o último filtro lembrado por pessoa.
453. **P1**: desfazer a última ação em lista e formulário, com aviso curto e tempo para voltar atrás.
454. **P1**: edição em massa nas listas: mudar responsável, etiqueta ou fase de muitos de uma vez, com conferência antes.
455. **P1**: marca do escritório no app: logo, cor e nome em relatórios, portal e e-mails.
456. **P1**: tela cheia de leitura para peça e documento longo, sem menu, com anotação.
457. **P2**: duas telas: o advogado com o processo numa e a peça na outra, sem perder o lugar.
458. **P2**: histórico pessoal: o que eu abri e mexi nos últimos dias, para retomar de onde parei.
459. **P2**: rascunho que não se perde: formulário interrompido volta do jeito que estava, inclusive depois de fechar o app.
460. **P2**: modo leve para computador antigo e internet ruim, com menos coisa na tela e tudo funcionando.
461. **P2**: acessibilidade até o nível AA em todas as telas, não só nas 12 do dia a dia (amplia o 298).
462. **P2**: impressão caprichada de toda lista e ficha, com cabeçalho, data e quem imprimiu.
463. **P2**: aviso de alteração simultânea: duas pessoas no mesmo processo se veem e não sobrescrevem o trabalho da outra.
464. **P2**: texto do app revisado por inteiro, com as mesmas palavras para as mesmas coisas e nenhum termo de técnico.
465. **P2**: tour por área, não só o de primeiro uso, para quem entra num módulo que nunca abriu.
466. **P2**: espanhol e inglês na interface, para cliente estrangeiro e para escritório de fronteira.

## Migração e implantação

467. **P0**: importador do Astrea: clientes, processos, andamentos, prazos, financeiro e documentos, com o mapeamento na tela e a conferência do que entrou. **[ext]**
468. **P0**: importador do Projuris e do ADVBOX, pelo mesmo caminho do 467. **[ext]**
469. **P1**: importador do CPJ e do SAJ ADV, e do Excel de quem não tem sistema. **[ext]**
470. **P1**: conferência da importação: contagem por tipo, o que não entrou e por quê, com o relatório para o escritório assinar.
471. **P1**: importação em duas etapas: primeiro um ensaio que não grava nada e mostra o resultado, depois a de verdade.
472. **P1**: funcionar junto com o sistema antigo por algumas semanas, sem duplicar prazo nem intimação.
473. **P2**: implantação com acompanhamento: as duas primeiras semanas com uma lista de conferência diária e o problema indo direto ao suporte.
474. **P2**: treinamento por papel com prova curta no fim, e o registro de quem fez.
475. **P2**: voltar atrás: desfazer uma importação inteira enquanto o escritório ainda está decidindo.
476. **P2**: sair do SciAdv sem reféns: exportação completa e documentada, em formato que outro sistema leia (amplia o 11).

## Infraestrutura, TI e instalação corporativa

477. **P1**: instalador por máquina e por rede, com instalação silenciosa e configuração em arquivo, para quem tem TI.
478. **P1**: funcionar em terminal remoto e em desktop remoto, com vários usuários no mesmo servidor.
479. **P1**: servidor sem tela: o SciAdv como serviço do Windows, subindo sozinho e sem ninguém logado.
480. **P1**: segunda cópia externa em outro provedor, com rodízio e aviso se uma das duas parar.
481. **P1**: troca de servidor guiada: mover o escritório para outro computador com uma lista de passos e conferência no fim.
482. **P1**: suporte remoto com autorização do sócio, por tempo limitado e com tudo registrado.
483. **P2**: alta disponibilidade simples: o segundo computador (129) assume sozinho quando o primeiro cai, em modo leitura primeiro.
484. **P2**: janela de atualização escolhida pelo escritório, com o aviso à equipe e nada atualizando no meio do expediente.
485. **P2**: guia de antivírus e firewall, com as exclusões e as portas, para o app não ser bloqueado.
486. **P2**: versão para Mac e para Linux, para o sócio que não usa Windows.
487. **P2**: página de situação interna: o que está funcionando, o que está lento e o que falhou nas últimas 24 horas.
488. **P2**: diagnóstico em um clique, gerando um arquivo que o suporte leia sem precisar de acesso à máquina (amplia o 208).

## O negócio do SciAdv

489. **P0**: licença e assentos: quantas pessoas o escritório contratou, o que acontece ao passar e a renovação. **[ext]**
490. **P0**: ativação sem internet permanente, para o escritório que fica offline, com validade e renovação simples.
491. **P1**: planos e cobrança do próprio SciAdv: teste, assinatura, cartão ou boleto, atraso e suspensão. **[ext]**
492. **P1**: painel do operador: os escritórios, a versão de cada um, o que está quebrado e o uso, sem ver dado de processo.
493. **P1**: telemetria opcional e explicada: o que é enviado, para quê, com o escritório podendo desligar.
494. **P1**: recursos ligados e desligados por plano, sem instalador diferente.
495. **P2**: loja de integrações: o que existe, o que o escritório já ligou e o que precisa de conta de terceiro.
496. **P2**: página pública do produto com download, requisitos, preços e comparação honesta com o mercado (fecha o 210). **[ext]**
497. **P2**: lista de novidades pública e um canal para pedido de recurso, com o que foi aceito e o que não.
498. **P2**: programa de indicação entre escritórios, com desconto para quem indica.
499. **P2**: modelos e teses compartilhados pela comunidade de escritórios, com curadoria e sem dado de cliente.
500. **P2**: contrato, SLA e política de privacidade do SciAdv como serviço, revisados por advogado. **[ext]**
