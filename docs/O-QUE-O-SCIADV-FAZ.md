# O SciAdv por inteiro: o que ele faz hoje e o que falta para ser melhor que o resto

Escrito em 26 de dezembro de 2026, a partir do código que está no repositório nesta data.
Não é folheto de venda: cada coisa listada como pronta está pronta e coberta por teste; cada
coisa listada como faltando está faltando mesmo, com o motivo.

**Como ler.** A primeira parte é o inventário do que existe. A segunda é a lista do que falta,
em três níveis: o que impede um escritório de trocar de sistema, o que falta para empatar com o
mercado, e o que viraria vantagem de verdade. A terceira é a ordem em que eu faria.

**Números de hoje:** 426 tarefas do backlog concluídas, 59 ainda abertas (7 delas marcadas como
P0, ou seja, bloqueiam o uso real). 974 rotas na API, 92 telas, 1011 testes automáticos passando
com 93,2% das linhas cobertas.

---

## 1. O que o SciAdv é

Um sistema de gestão jurídica que **roda no computador do escritório**, não na nuvem de outra
empresa. Um computador faz de servidor; os outros entram pelo navegador, na rede local. O banco
de dados, os documentos e os PDFs das intimações ficam na máquina do escritório.

Isso é uma escolha, com dois lados:

- **A favor:** o dado do cliente não sai do escritório, e o escritório continua funcionando se a
  internet cair (menos a captura de intimações, que depende dela).
- **Contra:** alguém precisa cuidar do computador servidor, do backup e de deixá-lo ligado. O
  SciAdv ajuda nisso (tem painel de saúde, cópia automática, guia de TI e troca de servidor
  guiada), mas não elimina.

---

## 2. O que ele já faz

### Intimações e publicações
Captura automática no **DJEN** (Diário de Justiça Eletrônico Nacional) pelas OABs cadastradas —
cada OAB é consultada a cada 6 horas, a partir de onde a última busca parou (computador desligado por dias não perde nada, até 60 dias) —, com o PDF guardado junto. O passo a passo, e o que foi conferido contra o Diário e o DataJud reais, está em `docs/ACOMPANHAMENTO.md`. Classificação automática do
tipo de ato. Distribuição
para o responsável do processo. Conferência diária que compara o que entrou com o que o diário
publicou e avisa se faltou alguma coisa. Diários estaduais por endereço de PDF. Ciência
automática no portal, quando o tribunal permite. Caixa de e-mail lida direto, para intimações que
chegam por e-mail.

### Prazos
Motor de contagem próprio, com dias úteis, feriados nacionais, estaduais e municipais, recesso,
suspensões, prazo em dobro e a memória do cálculo escrita por extenso (qual regra, qual versão do
motor, que dias foram excluídos e por quê). Marcos internos antes do fatal. Alerta escalonado:
avisa o responsável, depois o coordenador, depois o sócio. Plantão fora do horário. Avisos de
prescrição e decadência. Protocolo com número e comprovante guardados no processo.

### Processos
Cadastro com partes, polo, área, fase, valor da causa, etiquetas e responsável. Andamentos pelo
**DataJud** (CNJ). Linha do tempo. Peças, jurisprudência ligada, alvarás, honorários por fase,
correspondência, protocolo. Importação em lote e por planilha. Lixeira com desfazer. Esteiras por
tipo de ação.

### Clientes e atendimento
Cadastro de pessoa física e jurídica, com CPF/CNPJ conferido pelo dígito. Portal do cliente.
Funil de captação. Caixa de atendimento com triagem, aviso de demora, retomada e pesquisa de
satisfação. Conversas por WhatsApp (pela ponte não oficial — a oficial está na lista do que
falta). Aniversários e datas. Pedidos de documento ao cliente. Relatório periódico automático.

### Documentos
Modelos com blocos reutilizáveis e variáveis do processo. Geração de peça. Comparação entre
versões. Timbre e carimbo do escritório. OCR de documento digitalizado. Arquivo físico (onde está
a caixa). Assinatura própria do SciAdv, com link por signatário, folha de assinaturas e página
pública de validação por código. Integração com ZapSign. Conferência de integridade dos arquivos.
Cofre de senhas dos tribunais.

### Financeiro
Honorários (fixo, êxito, por fase), contratos mensais com reajuste anual, timesheet,
faturamento, contas a pagar e receber, conciliação bancária (OFX e Open Finance), cobranças pelo
Asaas, régua de cobrança, inadimplência, alvarás, repasses, DRE e relatório mensal aos sócios.
Exportação para o contador.

### Inteligência artificial
Resumo de processo e da semana. Copiloto que responde sobre o acervo. Triagem de andamentos.
Sugestão de prazo a partir da intimação. Rascunho de peça. Linguagem simples (traduzir juridiquês
para o cliente). Tudo com **custo medido por chamada e por modelo**, limite por mês e o registro
de quanto cada coisa gastou. A IA nunca apaga o que uma pessoa conferiu.

### Gestão da equipe
Carteira por pessoa, produtividade, metas, jornada, ausências com redistribuição, delegação com
aceite, treinamento, pontos. Regras do escritório ("quando acontecer isso, faça aquilo") que
podem ser testadas contra o passado antes de ligar.

### Jurimetria
Tempo esperado por tipo de ação e vara. Estimativa de resultado. Perdas. Painel do sócio.
Adversário recorrente (com quem o escritório mais litiga e como se sai). Previsão de entrada de
trabalho. Simulação de crescimento. Relatório anual. **Nenhum desses números é inventado:** abaixo
de uma amostra mínima o sistema diz "sem base" em vez de devolver um número bonito e falso.

### Segurança, LGPD e auditoria
Perfis e permissões por papel, isolamento por escritório no próprio banco (RLS), 2FA, passkeys,
login externo (Google/Microsoft), senha com política, sessão com inatividade, auditoria de tudo,
LGPD com RIPD, retenção, incidentes e pedidos do titular, cifragem de anexos, cópia externa
cifrada.

### Servidor e operação
Painel de saúde das 56 rotinas internas, diagnóstico em um clique, backup local e externo, teste
de restauração, troca de servidor guiada em 6 passos, suporte remoto autorizado por código
temporário com prazo, guia de antivírus e firewall, janela de atualização escolhida pelo
escritório (nada se instala no meio do expediente), modo manutenção.

### Celular, API e integrações
Acesso pelo celular, avisos push, digitalização pela câmera. API pública versionada com chave,
webhooks, dicionário dos campos, exportação para BI. Agenda externa (Google/Microsoft), Slack e
Teams. Rastreio dos Correios e registro de ligações da central telefônica estão escritos e
testados contra serviço simulado, mas ainda não foram ligados a uma conta real.

---

## 3. Onde o SciAdv já é melhor

Estas são as coisas que eu defenderia numa comparação, porque são escolhas de projeto, não
funcionalidades a mais:

1. **O dado é do escritório, na máquina do escritório.** Os sistemas mais conhecidos do mercado
   são serviços em nuvem: o acervo fica no servidor do fornecedor.
2. **O cálculo de prazo mostra a conta.** Não é "o sistema disse 15 dias": é qual regra, que dias
   foram excluídos e por quê. Isso é o que permite conferir antes de confiar.
3. **Número sem base é recusado, não maquiado.** Jurimetria, taxa de êxito, previsão: abaixo da
   amostra mínima a resposta é "sem base", com o motivo. Um relatório de gestão que inventa
   número é pior do que nenhum.
4. **A IA tem preço na tela.** Cada chamada registrada, com custo por modelo e limite mensal.
5. **O que não funciona está escrito na própria tela.** Onde uma função está só pela metade, a
   tela diz o que falta em vez de fingir.
6. **O custo da IA é o do escritório, direto no provedor**, sem margem no meio — e visível na
   tela, chamada por chamada.

---

## 4. O que falta

### 4.1 O que impede um escritório de trocar hoje (P0)

| # | O que é | Por que trava |
|---|---|---|
| 467, 468, 469 | **Importador do Astrea, Projuris, ADVBOX, CPJ, SAJ ADV e Excel** | Ninguém redigita 400 processos. Sem importar, não há troca. É o item mais importante da lista inteira. |
| 302 | **WhatsApp pela API oficial da Meta** | O caminho não oficial de hoje pode cair ou ser bloqueado. Para um escritório que atende por WhatsApp, isso é risco de perder cliente. |
| 104 | **Testar a captura do DJEN por uma semana contra a publicação oficial** | Um prazo perdido por intimação que não entrou acaba com a confiança no sistema (e vira responsabilidade do advogado). Nada mais importa se isso falhar. |
| 231 | **Calendário de 2027 conferido** (TJs, TRFs e TRTs mais usados) | Feriado errado é prazo errado. |
| 102 | **Onde ficam as releases da atualização automática** | Decidido isso, o app se atualiza sozinho. Sem isso, cada computador tem de ser atualizado na mão. |
| 103 | **Testar Asaas, ZapSign, Google e Microsoft com conta real** | Está tudo implementado e testado contra serviços simulados. Falta a conta de verdade. |

### 4.2 O que falta para empatar com o mercado (P1)

- **Assinatura ICP-Brasil A1/A3 dentro do app** (419/170). Hoje há a assinatura própria do SciAdv
  e o ZapSign; falta a que o tribunal exige em alguns atos.
- **Consulta processual direta nos tribunais** (151), além do DataJud, para andamento mais rápido.
- **Portarias de suspensão de expediente e indisponibilidade** com prorrogação automática (144).
- **Nota fiscal emitida de verdade** no município do escritório (408).
- **Extrato bancário por Open Finance** ligado numa instituição real (401).
- **Cálculo previdenciário** (RMI e atrasados) conferido contra o INSS (362).
- **Conversão de Word para PDF e PDF/A** no próprio servidor (168/243).
- **IA local opcional**, para quem não quer mandar nada para fora (323).
- **Túnel seguro** para acesso de fora sem abrir porta no roteador (292).
- **Termos de uso, licença e política de privacidade** do próprio SciAdv (207, 500).
- **Suporte dentro do app** com código do caso (208).
- **Segunda cópia externa**, contingência e **SciAdv como serviço do Windows** (480, 483, 479).
- **Telemetria** e **planos/cobrança do próprio SciAdv** (493, 491).
- **Pentest antes de abrir o acesso pela internet** (137).
- **Escritório piloto de 2 a 4 semanas** (105). Nenhuma lista substitui isto.

### 4.3 O que viraria vantagem de verdade (P2)

- **Busca por sentido no acervo** — "casos parecidos com este" achando processo, peça e julgado
  (333). É o que nenhum concorrente faz bem, e o acervo do escritório já está todo aqui dentro.
- **Audiência transcrita e resumida**, com o que virou prazo ou tarefa (335/190).
- **Áreas específicas**: tributário (373), empresarial/recuperação judicial (379), depósitos
  judiciais (376), custas e preparo por tribunal (384), tabela da OAB como piso (385).
- **Versão para Mac e Linux** (486) e **interface em espanhol e inglês** (466).
- **Versão hospedada (SaaS)** para quem não quer servidor no escritório (128).
- **Página pública do produto** com download, requisitos e preço (496).

---

## 5. A parte honesta: o que não depende de escrever código

Das 59 tarefas abertas, boa parte está marcada **[ext]**: o código está pronto e testado contra
serviço simulado, e o que falta é uma credencial, um contrato, uma conta ou uma máquina. São
estas:

- Conta de produção na Meta (WhatsApp Cloud API), no Asaas, no ZapSign, no Google Cloud e no
  Azure AD.
- Certificado digital ICP-Brasil A1 em arquivo, para testar a assinatura.
- Credencial de um agregador de Open Finance já homologado no Banco Central.
- Inscrição municipal e certificado para a nota fiscal.
- Um arquivo de exportação real do Astrea, do Projuris ou do ADVBOX — sem ele, o importador é
  escrito no escuro.
- Um escritório disposto a usar por duas semanas.
- Um certificado de assinatura de código (senão o Windows mostra aviso de "editor desconhecido"
  a cada instalação).
- Uma decisão sua sobre onde hospedar as releases.

**Não dá para contornar isso com código.** Qualquer um que prometa o contrário está vendendo.

---

## 6. A ordem que eu faria

1. **Semana 1–2 — Confiar na captura.** Rodar o DJEN por uma semana contra a publicação oficial
   (104) e fechar o calendário de 2027 (231). Se a captura falha, o resto não importa.
2. **Semana 2–4 — Poder entrar.** Importador do Astrea (467), com um arquivo real na mão. Depois
   Projuris/ADVBOX (468) e Excel (469).
3. **Semana 3–4 — Poder instalar.** Decidir onde ficam as releases (102), assinar o instalador, e
   o SciAdv como serviço do Windows (479).
4. **Mês 2 — Poder atender.** WhatsApp oficial (302) com os modelos aprovados pela Meta (303).
5. **Mês 2 — Poder cobrar.** Asaas, ZapSign, Google e Microsoft com conta real (103), e nota
   fiscal (408).
6. **Mês 3 — Piloto** num escritório de verdade (105), com registro do que incomodar.
7. **Mês 3 — Proteger.** Pentest (137) e segunda cópia externa (480) antes de abrir o acesso pela
   internet.
8. **Depois disso — Ganhar.** Busca por sentido no acervo (333) e audiência transcrita (335): é
   aqui que o SciAdv deixa de ser "tão bom quanto" e passa a ser outra coisa.

---

## 7. Sobre a comparação com Astrea, Projuris, ADVBOX e os outros

Não afirmo aqui o que cada um desses produtos tem ou deixa de ter — a lista deles muda e eu não
conferi uma a uma. O que a lista acima usa é outra coisa: **o conjunto de funções que um
escritório brasileiro espera encontrar em qualquer sistema do tipo** (captura de publicação,
prazo calculado, processo, financeiro, documento, relatório) e as que diferenciam.

O SciAdv cobre esse conjunto esperado, e tem seis coisas que escolheu fazer diferente (seção 3).
O que falta para "ser melhor" não é mais função: são os seis itens da seção 4.1 e o piloto. Um
sistema com metade das funções em que o escritório confia vale mais do que um sistema completo em
que ele desconfia.
