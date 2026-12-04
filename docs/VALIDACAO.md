# Validação em uso real (backlog 101 a 110)

Tudo o que o código já faz para a validação, e o que depende de gente, de contas reais ou de tempo.

## 101. Instalador final

Antes de instalar a versão nova, desinstale a anterior: "Aplicativos instalados", depois "SciAdv", depois "Desinstalar". Instalar por cima já falhou com "falha ao desinstalar os arquivos do aplicativo antigo: 2".

Depois de instalar, confira:

- [ ] O instalador NSIS abre, deixa escolher a pasta e cria o atalho.
- [ ] O app abre sem internet e entra com o usuário local (modo offline).
- [ ] A porta 47801 responde: `http://localhost:47801` em outro computador da rede, com o firewall liberado pelo instalador.
- [ ] As notificações push chegam (alerta de prazo de teste).
- [ ] A atualização automática acha a versão nova. Isso depende do item 102.
- [ ] "Enviar sugestão" funciona e "Servidor e dados" mostra a conferência da captura.

## Restauração num computador novo (backlog 203)

Teste uma vez antes de precisar, num computador de teste:

1. Instale o SciAdv e abra. Em "Criar o escritório", abra "Já uso o SciAdv: restaurar de uma cópia externa".
2. Informe a pasta (ou o S3) da cópia externa e a senha da cópia. Escolha a cópia mais recente, digite RESTAURAR e aguarde.
3. Feche e abra o SciAdv. Entre com um usuário de verdade e confira a última intimação, o último lançamento e um documento.
4. Marque "Restauração num computador novo" como testada na tela Implantação.

## 102. Onde ficam as releases

O repositório do código é privado. Por isso o app instalado não consegue baixar atualizações dele. O fluxo `release.yml` já aceita as duas saídas abaixo. Escolha uma e configure em GitHub, Settings, Secrets and variables, Actions.

| Opção | Configuração | Observação |
|---|---|---|
| Repositório público só com os instaladores (recomendado) | Crie um repositório público vazio, por exemplo `LeongsGT/sciadv-releases`. Variável `RELEASES_REPO` com esse nome. Segredo `RELEASES_TOKEN` com um token de acesso fino, com permissão "Contents: read and write" só nesse repositório. | O fluxo publica o `.exe`, o `.blockmap` e o `latest.yml` lá a cada tag `v*`. O código continua privado. |
| Servidor próprio | Variável `ATUALIZACOES_URL` com o endereço da pasta, por exemplo `https://atualizacoes.seudominio.com.br/sciadv`. | Você copia os arquivos do artefato do fluxo para essa pasta. |

Sem nenhuma das duas, o instalador sai sem endereço de atualização. Ele continua funcionando, mas sem atualização automática.

## 103. Roteiro com contas reais em sandbox

Use contas de teste. Nenhuma chave entra no código: tudo é configurado pela tela.

**Asaas.** Crie uma conta em sandbox.asaas.com e gere a chave da API.

1. Em Configurações, "Cobrança e nota fiscal", cole a chave e escolha o ambiente "sandbox".
2. Clique em "Testar conexão com o Asaas": deve responder que a chave foi aceita.
3. Gere uma cobrança para um cliente de teste, pague no painel do sandbox e confira que o lançamento baixa sozinho pelo webhook.
4. Crie uma assinatura (cobrança recorrente) e confira a próxima parcela.

**ZapSign.** Crie uma conta de sandbox e gere o token da API.

1. Em Configurações, "Assinatura eletrônica", cole o token, escolha "sandbox" e clique em "Testar conexão com a ZapSign".
2. Envie um documento para assinar com dois signatários.
3. Assine pelo link e confira que o status muda e que o PDF assinado volta para o processo.

**Google.**

1. No Google Cloud Console, crie um cliente OAuth "Aplicativo da Web" com o endereço de retorno mostrado em Configurações, "Login com Google ou Microsoft".
2. Cadastre o ID e o segredo e entre com uma conta Google.
3. Em Configurações, "Minha agenda no Google e no Outlook", gere o endereço iCal e assine no Google Agenda ("Adicionar agenda", "Do URL"). Confira que um prazo novo aparece no Google Agenda em até algumas horas. O Google atualiza no ritmo dele.

**Microsoft.**

1. No Entra ID, registre um aplicativo com o retorno mostrado na mesma seção.
2. Cadastre o ID, o segredo e o tenant e entre com uma conta Microsoft 365.
3. Assine a agenda iCal no Outlook e confira da mesma forma.

Anote cada falha com o horário e use "Enviar sugestão" com o diagnóstico anexado.

## 104. Uma semana de captura conferida

O sistema faz a conferência sozinho: "Servidor e dados", "Conferência da captura".

Todo dia, depois das 7h:

- **DJEN.** O dia anterior é consultado de novo para cada OAB monitorada.
- **DataJud.** O dia anterior é consultado para uma amostra de 15 processos.
- **Comparação.** O resultado é comparado com o que foi capturado.
- **Se faltar algo.** A captura é refeita na hora e a gestão recebe um alerta.

Critério de aceite: a tela mostrar **"7 dias seguidos conferidos sem nada faltando"**.

Também vale comparar à mão alguns dias com o site do DJEN (comunica.pje.jus.br). Busque pela OAB e compare a contagem com a coluna "DJEN publicações".

## 105. Escritório piloto

Duas a quatro semanas com um escritório real.

1. **Antes de começar.**
   - Importe os processos (importação por planilha ou pela OAB).
   - Cadastre as OABs e a equipe.
   - Ligue a cópia externa.
2. **Semana 1.** Só intimações e prazos. Compare todo dia com o controle que o escritório já usa.
3. **Semanas 2 a 4.** Tarefas, agenda, financeiro e portal do cliente.
4. **Registro.** Todo problema ou pedido vai por "Enviar sugestão". A lista fica em "Enviar sugestão", visível para o sócio, que marca o que foi resolvido.
5. **Fim.** Reunião de 30 minutos com a lista, e decisão do que entra antes de abrir para outros escritórios.

## 106 e 107. Desempenho

Ver `docs/DESEMPENHO.md`. Resumo:

- Todas as telas abrem em menos de 0,4 s com 5 mil processos e 50 mil andamentos.
- 20 pessoas ao mesmo tempo no banco embutido, sem erros, com 95% dos pedidos abaixo de 0,75 s.

## 108. Diários estaduais

Hoje a maior parte das intimações dos tribunais estaduais sai pelo DJEN (Resolução CNJ 455/2022), que o SciAdv já captura por OAB. Os diários próprios em PDF continuam em alguns tribunais e para editais e publicações administrativas.

Os endereços dos PDFs mudam com frequência e muitos exigem navegação ou CAPTCHA. Por isso o sistema não traz endereços prontos sem conferência: um endereço errado daria a falsa impressão de que o diário está sendo lido.

Para cadastrar um diário, vá em Configurações, "Diários fora do DJEN":

1. Abra a edição de um dia no site do tribunal e copie o endereço do PDF.
2. Troque a data pelos marcadores: `{AAAA}` (ano), `{AA}` (ano com dois dígitos), `{MM}`, `{DD}`, `{AAAAMMDD}` ou `{DDMMAAAA}`.
   - Exemplo: `https://diario.tribunal.jus.br/edicoes/{AAAA}/{MM}/dj{AAAAMMDD}.pdf`.
3. Clique em "Cadastrar diário" e depois em "Ler" com a data de uma edição.
   - Se o tribunal não publicar um PDF por data, deixe o endereço em branco e use "Enviar e ler" com a edição baixada.

Diário que falhar 10 vezes seguidas deixa de ser lido sozinho.

Pendente: conferir com o escritório piloto quais diários ele usa e testar o endereço de cada um.

## 109. Prazos conferidos por advogado

Ver `docs/CASOS-PRAZO.md`: 18 casos calculados à mão cobrindo os ritos comum, trabalhista, Juizado Especial, Juizado da Fazenda e penal, além de feriados, recesso, prazo em dobro, dias corridos e indisponibilidade do sistema. O motor chega nas mesmas datas, e o teste `packages/prazos/test/casos.test.ts` garante isso.

Pendente: um advogado conferir cada caso e assinar o campo `conferidoPor`.

## 110. Enviar sugestão

O menu "Enviar sugestão" grava a sugestão no escritório. Se a pessoa marcar a opção, o diagnóstico vai anexado: versão, rotinas com erro e últimos erros da tela, sem dados de clientes.

O envio para o suporte usa uma de duas variáveis do servidor (ou as duas):

- `SCIADV_FEEDBACK_URL`: um webhook que recebe JSON;
- `SCIADV_SUPORTE_EMAIL`: um e-mail, pelo SMTP configurado.

A rotina reenvia o que ficou pendente.
