# SciAdv: segunda rodada (tarefas 101 a 200)

Avaliação de 03/12/2026, com as 100 tarefas da primeira rodada concluídas (`docs/BACKLOG.md`).

## Avaliação franca

O SciAdv agora cobre o dia a dia de um escritório: intimações, prazos, agenda, clientes, documentos,
financeiro, relatórios, portal e celular. A API tem 133 testes de ponta a ponta. Os riscos mudaram de
lugar: o problema deixou de ser "falta função" e passou a ser "vai aguentar o uso real?".

1. **Quase nada foi usado de verdade.** Asaas, ZapSign, Google, Microsoft, diários e tribunais foram
   testados só com servidores falsos. A parte do desktop (offline, porta externa, atualização
   automática) ainda não rodou instalada. Validar isso vale mais do que qualquer função nova.
2. **A interface não tem testes.** Os 133 testes são da API. Telas, botões e formulários só foram
   conferidos à mão no navegador; uma mudança pode quebrar uma tela sem ninguém perceber.
3. **O banco é o PGlite**, com uma conexão por vez. Para 4 a 35 pessoas usando ao mesmo tempo, mais as
   rotinas de fundo (captura, OCR, cobranças, push), pode ficar lento. Falta medir, e talvez oferecer
   PostgreSQL de verdade como opção.
4. **Estado na memória da API.** São 15 controles que se perdem quando a API reinicia: logins com
   Google em andamento, limites de tentativas, filas. Hoje isso funciona porque há um processo só.
5. **O backup fica no próprio computador.** Se o servidor do escritório queimar ou for roubado, o
   backup vai junto. Falta uma cópia fora dele.
6. **LGPD.** O sistema guarda dados pessoais sensíveis (processos, documentos de clientes). Faltam
   ferramentas de titular (acesso, correção, eliminação), política de retenção e relatório de impacto.
7. **Entrada de dados.** Um escritório que chega de outro sistema (Astrea, ADVBOX, Projuris, planilha)
   precisa trazer tudo, não só clientes e processos.

Legenda: **[ext]** depende de conta, contrato ou serviço de terceiros.
Prioridade: **P0**, risco para o uso real; **P1**, importante nos primeiros meses; **P2**, diferencial.

## Validação em uso real

101. **P0**: gerar e instalar o instalador final e validar com o usuário a lista de pendências (atualização automática, NSIS, offline, porta 47801, push).
102. 🟡 **P0**: decidir onde ficam as releases para a atualização automática (repositório privado): GitHub público só com os instaladores, ou servidor próprio. **[ext]** (o fluxo de release publica num repositório público só de instaladores (variáveis RELEASES_REPO e RELEASES_TOKEN) ou num endereço próprio (ATUALIZACOES_URL); falta escolher e configurar; docs/VALIDACAO.md)
103. 🟡 **P0**: roteiro de teste com contas reais em sandbox: Asaas, ZapSign, Google e Microsoft (login e agenda iCal). **[ext]** (roteiro passo a passo em docs/VALIDACAO.md; falta rodar com as contas de sandbox)
104. 🟡 **P0**: testar a captura do DJEN e o DataJud de verdade por uma semana e comparar com a publicação oficial (nada pode faltar). (conferência diária automática: DJEN por OAB e DataJud por amostra, com recaptura e aviso; tela em Servidor e dados; falta completar a semana com dados reais)
105. 🟡 **P1**: escritório piloto: 2 a 4 semanas com um escritório real, com registro de problemas e pedidos. (plano do piloto em docs/VALIDACAO.md, com registro pelo "Enviar sugestão"; falta o escritório)
106. ✅ **P1**: medir o tempo de abertura das telas principais com dados de um escritório médio (5 mil processos, 50 mil andamentos). (volume de teste e medição repetível (pnpm --filter @sciadv/api medir); todas as telas abaixo de 0,4 s; lista de lançamentos corrigida de 1,1 s para 0,25 s; docs/DESEMPENHO.md)
107. ✅ **P1**: teste de carga: 20 pessoas usando ao mesmo tempo com o banco embutido, e ver onde trava. (20 pessoas por 60 s no banco embutido: 801 pedidos, 0 erros, 95% abaixo de 0,73 s; o limite é a conexão única, acima disso PostgreSQL)
108. 🟡 **P1**: conferir os diários estaduais mais usados (endereço do PDF por data) e deixar modelos prontos para eles. (a maioria das intimações estaduais já vem pelo DJEN; endereço por data com marcadores documentado em docs/VALIDACAO.md; os endereços de cada diário precisam ser conferidos com o piloto, sem modelos inventados)
109. 🟡 **P1**: validar o cálculo de prazos com casos reais de cada rito, conferidos por um advogado. (18 casos de referência calculados à mão, por rito, com feriados, recesso, dobro, corridos e indisponibilidade; o motor bate em todos e o teste garante; falta a conferência do advogado; docs/CASOS-PRAZO.md)
110. ✅ **P2**: canal de feedback dentro do app ("Enviar sugestão"), com o pacote de diagnóstico anexado se a pessoa quiser. (menu "Enviar sugestão" com diagnóstico opcional, lista para o sócio marcar como resolvida e encaminhamento para webhook ou e-mail do suporte)

## Qualidade e testes

111. ✅ **P0**: testes de interface ponta a ponta no navegador (Playwright) dos fluxos críticos: entrar, triar intimação, criar e baixar prazo, receber.
112. ✅ **P1**: testes de componentes do web (formulários, calendário, rateio). (lógica da interface com vitest; agenda e divisão de honorários testadas no navegador)
113. ✅ **P1**: teste automático do app de desktop: abrir instalado, modo servidor e cliente, offline. (porta externa, offline e assinatura; o app instalado de ponta a ponta fica para o item 101)
114. ✅ **P1**: rodar os testes também no Windows no CI (hoje só Linux), já que o produto roda no Windows.
115. ✅ **P1**: revisão de acessibilidade (leitor de tela, contraste, teclado) com correções. (axe nas telas principais, claro e escuro; leitor de tela real ainda não)
116. ✅ **P1**: monitorar erros de tela em produção: o registro já existe, falta um painel para o suporte. (tela Sobre do sócio)
117. ✅ **P2**: testes de regressão visual das telas principais (claro e escuro). (referências do Windows)
118. ✅ **P2**: medir e reduzir o tamanho do instalador (hoje leva banco, API, web e o OCR).
119. ✅ **P2**: separar os controladores grandes (financeiro, configurações) em módulos menores. (ações dos formulários por assunto; Configurações em seções)
120. ✅ **P2**: documentação técnica para outra pessoa conseguir manter o projeto. (docs/ARQUITETURA.md)

## Infraestrutura e dados

121. ✅ **P0**: backup fora do computador: pasta em nuvem (OneDrive/Google Drive/Dropbox, pela pasta sincronizada) ou S3, cifrado. **[ext]** (pasta ou S3, cifrada com a senha da cópia; conferência mensal; trazer a cópia num computador novo; S3 real ainda não testado)
122. ✅ **P0**: teste mensal automático de restauração do backup, com aviso se falhar.
123. ✅ **P1**: PostgreSQL de verdade como opção para escritórios maiores (o mesmo código, outra conexão). (config.json do desktop; a API inteira testada no CI com PostgreSQL 18; docs/POSTGRES.md)
124. ✅ **P1**: guardar no banco o estado que hoje fica na memória da API (logins em andamento, limites de tentativas).
125. ✅ **P1**: arquivos grandes fora do banco e da pasta local: opção de guardar anexos num armazenamento S3 cifrado. **[ext]** (libera a pasta local depois de N dias; desligar traz de volta; S3 real ainda não testado)
126. ✅ **P1**: painel de saúde do servidor: espaço em disco, tamanho do banco, filas (OCR, captura, cobranças) e última execução de cada rotina. (tela Servidor e dados)
127. ✅ **P1**: aviso de disco quase cheio e de backup que não rodou. (também backup com falha, teste de restauração e cópia externa parada)
128. 🟡 **P2**: versão hospedada (SaaS) para quem não quer servidor no escritório. **[ext]** (preparada: imagem Docker e docker compose testados no CI; faltam provedor, cadastro de escritórios pela internet e cobrança; docs/HOSPEDAGEM.md)
129. ✅ **P2**: replicação para um segundo computador do escritório (servidor reserva). (cópia externa para a pasta do reserva, backup a cada 1 a 24 horas, roteiro para assumir; docs/SERVIDOR-RESERVA.md)
130. ✅ **P2**: compactar e arquivar dados antigos (processos encerrados há mais de 5 anos). (andamentos compactados; a ficha mostra; reativar desfaz)

## Segurança e LGPD

131. ✅ **P0**: atendimento ao titular (LGPD): relatório dos dados de uma pessoa, correção e eliminação (respeitando a guarda obrigatória). (Dados pessoais na ficha do cliente; pedidos com prazo de 15 dias e aviso; eliminação apaga também do backup, do S3 e da cópia externa)
132. ✅ **P1**: política de retenção: prazo para apagar documentos e dados de processos encerrados, com aviso antes. (guarda de N anos; aviso 30 dias antes; eliminação confirmada pelo sócio)
133. ✅ **P1**: registro de quem abriu ou baixou cada documento (hoje a auditoria registra as alterações, não as leituras).
134. ✅ **P1**: marca d'água com nome e data nos PDFs baixados por quem não é sócio. (pode desligar em LGPD)
135. ✅ **P1**: chaves de acesso por dispositivo: ver e encerrar as sessões de celular e de navegador de cada pessoa. (Minha segurança → Aparelhos conectados; o sócio vê as de cada pessoa)
136. ✅ **P1**: alerta de login suspeito (de fora, em horário incomum, de aparelho novo). (aparelho novo sempre; de fora fora do horário; de fora com aparelho novo avisa também o sócio)
137. 🟡 **P1**: revisão de segurança externa (pentest) antes de abrir o acesso pela internet. **[ext]** (escopo e lista de verificação prontos em docs/SEGURANCA.md; falta contratar a revisão)
138. ✅ **P2**: relatório de impacto à proteção de dados (RIPD) pronto para o escritório adaptar. (LGPD → Relatório de impacto, montado com os serviços que o escritório usa; imprime em PDF)
139. ✅ **P2**: chave de segurança física (FIDO2/passkey) como segundo fator. (no app, em localhost ou domínio com https; não funciona pelo IP da rede)
140. ✅ **P2**: modo "somente leitura" para auditoria externa ou estagiário temporário. (com data de fim do acesso)

## Intimações e prazos

141. ✅ **P1**: leitura das intimações pela IA com sugestão de prazo e tarefa já preenchidos (hoje só a classificação). (automática nas intimações novas com a IA ligada, ou pelo botão; preenche o prazo e a tarefa)
142. ✅ **P1**: conferência dupla do prazo (dois advogados confirmam a data antes de valer), configurável por tipo de prazo. (aviso à gestão 2 dias antes se faltar)
143. ✅ **P1**: calendário de feriados municipais pronto para as comarcas mais comuns, com fonte e atualização anual. (capitais, estaduais e móveis do expediente forense; só entram depois de conferidos; renovados em dezembro)
144. 🟡 **P1**: avisos de suspensão de expediente e indisponibilidade dos sistemas dos tribunais (portarias), com prorrogação automática. (portaria cadastrada prorroga sozinha os prazos atingidos e avisa os responsáveis; a leitura automática das portarias nos sites dos tribunais fica para depois)
145. ✅ **P1**: painel de prazos por pessoa, com carga da semana e redistribuição arrastando. (Prazos → Por pessoa; também pelo teclado)
146. ✅ **P2**: intimações por e-mail do tribunal (alguns ainda enviam): ler uma caixa de e-mail e importar. (IMAP, só leitura, só remetentes aceitos; caixa real ainda não testada)
147. ✅ **P2**: prazo de recurso sugerido a partir da sentença lida no inteiro teor. (pelas regras e pela IA)
148. ✅ **P2**: lembrete por WhatsApp para o responsável, além do e-mail e do celular. **[ext]** (API oficial do WhatsApp Business; conta real da Meta ainda não testada)
149. ✅ **P2**: modo "plantão": quem está de plantão recebe os alertas críticos fora do horário.
150. ✅ **P2**: histórico de alterações do prazo (quem mudou a data, quando e por quê) em destaque na tela.

## Processos e tribunais

151. 🟡 **P1**: consulta processual pública dos principais tribunais (eSAJ, PJe consulta pública), além do DataJud, para andamentos mais rápidos. (eSAJ de TJSP, TJMS, TJAL, TJAM, TJCE e TJAC junto com o DataJud, só os andamentos mais novos; leitura conferida com página de exemplo, o site real ainda não; PJe consulta pública ainda não)
152. ✅ **P1**: cadastro de processo a partir do número: preencher partes, classe e vara automaticamente. (Novo processo → Buscar pelo número: DataJud e eSAJ preenchem classe, vara, juiz, valor e partes)
153. ✅ **P1**: acompanhamento de processos de terceiros (sem ser parte), para jurisprudência ou concorrentes. (Só acompanhar, sem cliente e com motivo; fica fora da carteira, dos relatórios e do painel; filtro Vínculo na lista)
154. ✅ **P1**: valor provisionado e chance de êxito por processo (provável, possível, remota), para clientes empresa. (chance de êxito de 0 a 100% ao lado do risco e da provisão; histórico de cada mudança para a gestão)
155. ✅ **P1**: relatório de carteira para cliente empresa (contencioso de massa), em planilha e PDF. (resumo por risco, área e tribunal, provisão total e movimento do período, no PDF e na aba Resumo da planilha)
156. 🟡 **P2**: pesquisa de jurisprudência ligada ao processo (bases públicas dos tribunais e do STJ). **[ext]** (links prontos para STJ, STF e TST com os termos do processo e julgados guardados na ficha; a busca dentro do SciAdv depende de API pública dos tribunais)
157. ✅ **P2**: cálculos judiciais: atualização monetária (INPC, IPCA-E, SELIC), juros e honorários de sucumbência. (IPCA, INPC, IPCA-E, IGP-M e SELIC do Banco Central; juros simples ou SELIC menos IPCA da Lei 14.905; multa e honorários do art. 523; memória de cálculo para imprimir)
158. ✅ **P2**: linha do tempo do processo (andamentos, intimações, prazos, documentos e atendimentos juntos). (Linha do tempo completa com filtro por tipo, inclusive andamentos compactados e notas)
159. ✅ **P2**: processos relacionados em árvore (principal, recursos, incidentes) com prazo de cada um. (árvore do principal até os incidentes, com o próximo prazo de cada um)
160. ✅ **P2**: protocolo eletrônico assistido: preparar a peça e os anexos no formato e tamanho que cada sistema aceita. (PDFs divididos pelo limite de PJe, eSAJ, eproc e Projudi, imagens viram PDF, pacote .zip numerado; limites editáveis pelo sócio)

## Documentos e IA

161. ✅ **P1**: rascunho de peça pela IA a partir da intimação e do modelo do escritório, sempre para revisão humana. (na intimação: modelo do escritório e orientações opcionais; vira Word no processo marcado "rascunho da IA" até alguém marcar como revisado; o que falta sai como [COMPLETAR])
162. ✅ **P1**: resumo de documento longo (PDF do inteiro teor, laudo, contrato) pela IA. (na ficha do documento; usa o texto extraído ou o do OCR; fica guardado)
163. ✅ **P1**: versões do documento (enviar nova versão sem perder a anterior, com comparação). (nova versão guarda a anterior com quem enviou e o que mudou; baixar e comparar pelo texto, parágrafo a parágrafo)
164. ✅ **P1**: editor de modelos com prévia e campos condicionais ("se pessoa jurídica…"). (blocos {{#se}}…{{#senao}}…{{/se}}, com "!" e um dentro do outro; prévia no editor com os dados de um processo e aviso de bloco aberto)
165. ✅ **P1**: pastas e etiquetas nos documentos, além do processo e do cliente. (pasta e etiquetas na ficha do documento; atalhos e lista em Documentos)
166. ✅ **P2**: pergunta em linguagem natural sobre o acervo ("quais contratos têm cláusula de multa acima de 10%?"). (em Documentos: a busca de texto escolhe até 12 documentos e a IA responde citando cada um)
167. ✅ **P2**: revisão de contrato pela IA com a lista de pontos de atenção do escritório. (lista de pontos editável pelo sócio, com 10 pontos prontos; cada ponto sai como adequado, atenção ou falta, com o trecho)
168. 🟡 **P2**: conversão de Word para PDF no próprio app (para assinatura e protocolo). (com o LibreOffice instalado no servidor, igual ao original; sem ele, conversão própria com texto, títulos, negrito, itálico e alinhamento, sem tabelas e imagens)
169. ✅ **P2**: digitalização pelo celular (foto vira PDF com OCR, direto no processo). (tela Digitalizar: câmera ou galeria, ordem das páginas, fotos reduzidas no celular; PDF no processo ou cliente e OCR em seguida)
170. 🟡 **P2**: assinatura com certificado digital ICP-Brasil (A1/A3) para peças e procurações. **[ext]** (A1 .pfx/.p12 em PDF, PAdES básico, sem guardar certificado nem senha; testado com certificado de teste, não com um A1 real; A3 (token) e a política AD-RB do ITI ainda não)

## Financeiro

171. ✅ **P1**: conciliação bancária: importar o extrato (OFX) e casar com os lançamentos. (OFX dos bancos, SGML ou XML; repetidos não duplicam; sugestão pelo valor, data e nome do cliente; conciliar dá a baixa com a data do banco; tarifa lançada direto do extrato; casa sozinho só o que já tinha baixa igual)
172. ✅ **P1**: DRE simples e fluxo de caixa projetado (12 meses) com os contratos e parcelas. (DRE por mês e categoria, regime de caixa; fluxo de 12 meses com o lançado, as mensalidades a lançar, o êxito ponderado e a média das despesas fixas)
173. ✅ **P1**: honorários de êxito e sucumbência: lançar a previsão a partir do processo e acompanhar até o recebimento. (previsão no processo pela base e percentual; ponderada pela chance de êxito; "ganhou" lança a receita e acompanha até receber; "perdeu" tira do fluxo)
174. 🟡 **P1**: régua de cobrança: lembretes automáticos ao cliente antes e depois do vencimento (e-mail e WhatsApp). **[ext]** (dias antes e depois do vencimento, e-mail e WhatsApp, com link do boleto ou PIX, uma vez por passo, em horário comercial; WhatsApp real não testado, depende de modelo aprovado no Meta)
175. ✅ **P1**: faturamento por horas: gerar a fatura do mês a partir do timesheet faturável. (valor da hora por pessoa ou por contrato; fatura do mês por cliente com o detalhe para imprimir; cancelar a fatura libera as horas)
176. ✅ **P2**: centros de custo e rateio de despesas por área ou sócio. (centros por área ou sócio; rateio de cada lançamento somando 100%; resultado por centro no ano)
177. ✅ **P2**: metas financeiras por sócio e área, com acompanhamento no painel. (meta anual do escritório, por sócio responsável e por área, com o realizado e se está no ritmo)
178. 🟡 **P2**: integração com contabilidade (exportar no formato do contador). (CSV com débito, crédito e histórico pelo plano de contas do escritório; layouts próprios de cada sistema contábil ainda não)
179. 🟡 **P2**: Pix automático (recorrente) para mensalidades. **[ext]** (mensalidade recorrente no Asaas por PIX ou boleto: cada cobrança vira lançamento e dá baixa sozinha; o Pix Automático do Banco Central, com débito autorizado, depende do Asaas; Asaas real não testado)
180. ✅ **P2**: adiantamento do cliente (saldo em conta) para custas e despesas. (depósito e devolução, quita reembolso de despesa com o saldo, nunca fica negativo, fora da DRE)

## Clientes, atendimento e comunicação

181. ✅ **P1**: formulário de pré-cadastro para o cliente preencher (link), com documentos. (link com validade; o cliente preenche e anexa até 10 documentos; o escritório confere, vê o conflito de interesses e aprova; serve também para atualizar um cliente)
182. 🟡 **P1**: integração com WhatsApp Business (API oficial): histórico das conversas no cliente e avisos. **[ext]** (histórico de mensagens na ficha; recebidas pelo aviso da Meta com assinatura conferida; resposta em texto livre dentro de 24h, fora disso pelo modelo aprovado; precisa do SciAdv acessível pela internet; WhatsApp real não testado)
183. ✅ **P1**: mensagens prontas para avisar o cliente de andamento importante, com aprovação do advogado. (sentença, acórdão, acordo, trânsito, alvará, liminar, audiência e perícia viram rascunho em linguagem simples; o advogado edita, escolhe portal, e-mail ou WhatsApp e envia)
184. ✅ **P1**: portal do cliente com envio de documentos pelo cliente e mensagens com o escritório. (no portal o cliente manda mensagens e documentos, por processo; quem cuida dele recebe aviso; as respostas aparecem no portal)
185. ✅ **P2**: pesquisa de satisfação (NPS) depois de marcos do processo. (link de uso único junto com o aviso de sentença, acordo ou trânsito, ou pela ficha; nota baixa avisa na hora; NPS dos últimos 6 meses)
186. ✅ **P2**: aniversariantes e datas importantes dos clientes. (aniversário pelo cadastro e outras datas na ficha; lista dos próximos 30 dias e aviso no dia para quem cuida do cliente)
187. ✅ **P2**: agendamento de atendimento pelo cliente (horários livres da agenda do advogado). (cada advogado abre a agenda com dias, horário, duração e antecedência; os horários ocupados, inclusive Google e Outlook, não aparecem; o agendamento entra na agenda e no funil)
188. ✅ **P2**: captação: página de contato do escritório que cria o lead no funil. (página do escritório com endereço próprio, contato com consentimento LGPD e proteção contra robôs; cada contato vira lead em Captação com aviso à gestão)
189. ✅ **P2**: conflito de interesses: alerta ao cadastrar cliente ou parte que já é parte contrária em outro processo. (o aviso já aparecia nas fichas; agora o cadastro de cliente que é parte contrária gera alerta para a gestão, e o pré-cadastro mostra o conflito antes de aprovar)
190. 🟡 **P2**: gravação e transcrição de reunião (com consentimento) anexada ao atendimento. (gravação no navegador só com o consentimento registrado, anexada ao atendimento e pesquisável pela transcrição; a transcrição automática usa o serviço de voz do navegador (Chrome ou Edge, ligado pela pessoa); no app de desktop ela é digitada)

## Equipe e gestão

191. ✅ **P1**: ausências e férias: quem está fora não recebe prazo nem tarefa, e o trabalho é redistribuído. (férias e licenças com substituto: prazo e tarefa atribuídos a quem está fora vão para o substituto, inclusive os que vencem no período; sem substituto, a gestão é avisada; redistribuição do que já estava com a pessoa)
192. ✅ **P1**: produtividade por pessoa (prazos cumpridos, tarefas, horas), com cuidado para não virar vigilância. (prazos cumpridos e no prazo, perdidos, atrasados, tarefas, devoluções, horas e carga da semana; a gestão vê a equipe, cada um vê só os próprios; sem ranking nem monitoramento)
193. ✅ **P1**: permissões por área ou carteira (o advogado do trabalhista não vê o cível, se o escritório quiser). (por pessoa: áreas que vê e "só os atribuídos"; vale no banco (RLS), inclusive nos documentos, prazos e andamentos dos processos)
194. ✅ **P1**: perfil de correspondente externo com acesso só aos processos dele. (correspondente externo: só os processos em que é responsável ou tem acesso, os clientes deles e as intimações deles)
195. 🟡 **P2**: vários escritórios na mesma instalação (filiais) com relatórios consolidados. (filial nova no mesmo servidor, com sócio próprio e números consolidados do grupo; o administrador da filial usa outro e-mail; juntar escritórios que já existem e alternar entre filiais com o mesmo login ainda não)
196. ✅ **P2**: treinamento integrado: trilhas curtas para cada perfil (sócio, advogado, estagiário). (trilha curta por perfil, com links para cada tela; a gestão vê o andamento de cada pessoa)
197. ✅ **P2**: modo apresentação para reunião de sócios (painel em tela cheia). (carteira, prazos, financeiro, metas e NPS em tela cheia, um painel por vez, pelo teclado ou passando sozinho)
198. 🟡 **P2**: integração com Microsoft Teams ou Slack para os alertas. **[ext]** (Incoming Webhook do Slack e fluxo de webhook do Teams, por nível de alerta, com teste; Teams e Slack reais não testados)
199. ✅ **P2**: API pública com chave, para o escritório integrar outros sistemas. (chaves só leitura ou com escrita, guardadas em hash, revogáveis; processos, prazos, clientes e atendimentos em /api/v1; age com as permissões de quem criou; limite por minuto)
200. 🟡 **P2**: importação completa de outros sistemas (Astrea, ADVBOX, Projuris, planilhas): processos, prazos, financeiro e documentos. (processos, prazos e financeiro de planilha .xlsx ou .csv com os títulos mais comuns, com prévia linha a linha; documentos num .zip com uma pasta por processo; não testado com exportações reais do Astrea, ADVBOX ou Projuris)
