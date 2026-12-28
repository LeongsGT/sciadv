# Necessidades do dia a dia: advogado e equipe

Levantadas em 27/12/2026 usando o SciAdv como cada pessoa do escritório de demonstração — a
sócia (Helena), a associada (Luísa) e o estagiário (Pedro) —, nas telas que se usa todo dia:
Meu dia, Intimações, Prazos, Tarefas, ficha do processo. Cada item diz o que atrapalhava e o que
mudou.

## Corrigido nesta rodada

| # | Para quem | O que atrapalhava | O que mudou |
|---|---|---|---|
| 1 | todos, principalmente a equipe | O **Meu dia** não mostrava as **tarefas da pessoa**. Para o estagiário, cujo trabalho é cumprir o que foi delegado, a tela inicial ficava vazia. | Bloco **Minhas tarefas**: atrasadas, de hoje e dos próximos 7 dias, com o processo e o botão **Concluir** na própria linha. |
| 2 | todos | O Meu dia mostrava só **audiências** de hoje. Reunião, diligência e atendimento marcados na agenda não apareciam. | Bloco **Agenda de hoje**, com todos os compromissos do dia. |
| 3 | todos | O bloco de prazos dizia "até qua, 27/01" no título e "nos próximos 5 dias úteis" no texto. | O texto diz a mesma data do título. |
| 4 | sócio e coordenação | Ao abrir uma intimação de processo ainda não cadastrado, o caminho era: cadastrar o processo, cair na ficha do processo e voltar à intimação procurando-a de novo. | Depois de cadastrar, o SciAdv **volta sozinho para a intimação**, já ligada ao processo, pronta para criar o prazo. |
| 5 | todos | A **ficha do processo** tem 11 seções e mais de três telas de altura; os andamentos ficavam no fim, e seções vazias ocupavam espaço. | **Sumário no topo** com cada seção e a quantidade de itens (clique leva até ela). |
| 6 | equipe | O menu do estagiário e do associado mostrava telas que não são para eles: **Licença e plano** (assunto de sócio e coordenação) e **Compliance** (que só o sócio administrador abre). | Essas duas saem do menu de quem não pode usá-las; o resto do menu já seguia as permissões. |
| 7 | equipe | Abrir uma tela sem permissão mostrava "Não foi possível carregar os dados", como se fosse defeito. | A tela diz que **é restrita** e a quem pedir acesso. |
| 8 | todos | No **quadro de tarefas**, as cinco colunas ficavam espremidas: título do cartão em três linhas. | Colunas com largura mínima legível; quando não cabem, o quadro rola para o lado. |
| 9 | quem está conhecendo | A **demonstração** marcava prazos e etapas em **feriado, fim de semana e recesso** (fatal em 01/01, revisão no Natal). Quem abre pela primeira vez conclui que o SciAdv calcula errado. | As datas da demonstração caem em dias úteis. |
| 10 | quem está começando | O **passeio guiado** abria de novo a cada tela até a pessoa clicar em "Pular", cobrindo o trabalho. | Abre sozinho só no Meu dia; nas outras telas, só pela Ajuda (F1). |

## Já estava bom (conferido)

- Busca rápida (Ctrl K) de qualquer tela: processo pelo número, cliente pelo nome.
- Aviso para quem recebe uma tarefa delegada (alerta "tarefa atribuída").
- Triagem de intimações em lote (marcar várias e arquivar como ciência).
- Prazo criado direto da intimação, com sugestão lida no texto e as tarefas da esteira.
- Baixa de prazo exigindo comprovante; conferência por outra pessoa.

## Depende de algo fora do código

Estas são as que mais pesam para um escritório trocar de sistema, e nenhuma se resolve só
programando (detalhes em `docs/O-QUE-O-SCIADV-FAZ.md`, seção 5):

- **Importar do Astrea, Projuris, ADVBOX ou planilha** — precisa de um arquivo de exportação real
  de um desses sistemas para escrever o importador certo.
- **WhatsApp pela API oficial da Meta** — precisa da conta na Meta.
- **Assinatura ICP-Brasil** — precisa de um certificado A1 para testar.
- **Instalador assinado** e **atualização automática** — precisa do certificado de assinatura de
  código e da decisão de onde publicar as versões.
- **Feriados de 2027 de cada tribunal** — conferência humana, tribunal por tribunal.
