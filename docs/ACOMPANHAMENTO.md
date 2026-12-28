# Como o SciAdv acompanha intimações, prazos e processos

Este documento explica, passo a passo, o caminho de uma intimação desde o Diário até o prazo na
sua agenda — e o que foi conferido contra os serviços reais do Judiciário em 27/12/2026.

---

## 1. De onde vêm as informações

| O quê | De onde | Com que frequência |
|---|---|---|
| **Intimações e citações** | **DJEN** — Diário de Justiça Eletrônico Nacional, do CNJ (`comunicaapi.pje.jus.br`), pesquisado pelo número da OAB | a cada 6 horas, para cada OAB com monitoramento ligado |
| **Andamentos do processo** (movimentos, decisões, classe, órgão) | **DataJud**, do CNJ (`api-publica.datajud.cnj.jus.br`) | a cada 12 horas, para cada processo ativo e monitorado |
| **Andamentos mais recentes**, nos tribunais com eSAJ | consulta pública do próprio tribunal | junto com o DataJud |

O DJEN é a fonte que importa para prazo: é nele que a intimação é publicada. O DataJud é
alimentado pelos tribunais **com atraso** — no teste de 27/12, um agravo com intimação publicada
em 18/12 tinha, no DataJud, o último movimento em julho. Por isso o SciAdv usa o DataJud como
histórico do processo, e não como aviso de prazo.

---

## 2. O caminho de uma intimação

1. **Você cadastra a OAB** (Configurações → OABs). O SciAdv busca no Diário as publicações dos
   **últimos 30 dias** daquela OAB. Uma intimação de 10 dias atrás com prazo de 15 dias úteis
   ainda está correndo, por isso 30 e não 7.
2. **A cada 6 horas** ele busca de novo, **a partir de onde a última busca que deu certo parou**
   (com dois dias de folga). Se o computador do escritório ficar desligado — férias, recesso —, a
   próxima busca recupera o período todo, até 60 dias para trás. Publicação repetida é
   reconhecida e não entra duas vezes.
3. **Publicação cancelada pelo tribunal** (o Diário marca assim a que foi publicada por engano)
   não entra.
4. A intimação chega na **Central de Intimações** já com o tipo de ato reconhecido (sentença,
   pauta, audiência, citação...) e com a marca **"fora da carteira"** quando o processo ainda não
   está cadastrado.
5. **Você abre a intimação.** Se o processo não está cadastrado, o link "Cadastre-o" abre o
   cadastro com o número preenchido; o botão "Buscar" traz classe, assunto e órgão do DataJud.
   Ao salvar, a intimação se liga sozinha ao processo, e os andamentos do DataJud entram.
6. **O SciAdv lê o texto e sugere o prazo** ("no prazo de cinco dias" → 5 dias úteis). Você
   confere, clica em **Calcular vencimento** e em **Criar prazo**.
7. **O prazo é calculado** pelo motor do SciAdv: publicação no primeiro dia útil depois da
   disponibilização, contagem a partir do dia útil seguinte, fins de semana, feriados e o recesso
   do CPC (art. 220, de 20/12 a 20/01) fora da conta. A memória do cálculo fica guardada.
8. **As tarefas da esteira** (redigir, protocolar) são criadas com datas antes do fatal, e os
   **alertas** avisam o responsável, depois a coordenação, depois o sócio.

### O que foi conferido com dados reais em 27/12/2026

Com uma OAB tirada de uma publicação pública do Diário, num banco de teste descartável:

- O Diário respondeu em menos de 1 segundo, no formato que o SciAdv lê.
- A OAB nova trouxe **18 publicações dos últimos 30 dias**; 17 entraram (uma era repetida). Com a
  janela antiga, de 7 dias, teriam entrado **zero**: de 20/12 em diante é recesso.
- Datas de publicação certas (disponibilizada na sexta → publicada na segunda).
- Sugestão de prazo certa a partir do texto real.
- Cálculo, com o recesso: disponibilizada em 04/12 → vence 14/12; em 11/12 → conta 4 dias, para no
  recesso e vence em 21/01; em 18/12 → começa a contar em 21/01 e vence 27/01.
- Cadastro do processo pelo número: o DataJud trouxe classe (Agravo de Instrumento), assunto e
  órgão, e **11 andamentos** (1 decisão). A intimação se ligou sozinha ao processo.
- Prazo criado a partir da intimação, com as tarefas "Redigir" e "Protocolar" antes do fatal, e a
  intimação marcada como triada, com o nome de quem triou.

---

## 3. Defeitos encontrados nesse teste, e já corrigidos

1. **O DataJud recusava a chave do SciAdv (erro 401) — os andamentos não atualizavam para
   ninguém.** O CNJ publica uma chave de acesso pública e a troca quando quer; a que vinha no
   SciAdv já tinha sido trocada. Agora o SciAdv vem com a chave vigente e, se o CNJ trocar de
   novo, **lê a chave nova na página oficial do CNJ** (`datajud-wiki.cnj.jus.br/api-publica/acesso`)
   e segue sem intervenção.
2. **O DataJud estava levando de 8 a 16 segundos por consulta, e o SciAdv desistia em 12.**
   Metade das consultas cairia mesmo com a chave certa. O limite agora é de 40 segundos.
3. **A falha do DataJud não aparecia em lugar nenhum.** Cada processo guardava "falha ao
   consultar", mas a rotina automática dizia que tinha dado certo. Agora, quando o DataJud falha
   para todos os processos, a rotina aparece com problema em **Servidor e dados**.
4. **A busca no Diário olhava só os últimos 7 dias** (ver itens 1 e 2 da seção anterior).
5. **Publicação cancelada pelo tribunal virava intimação.** Agora é ignorada.

---

## 4. O que depende do escritório

- **Cadastrar as OABs** de quem atua, com o monitoramento ligado.
- **Ligar os feriados dos tribunais em que atua.** O SciAdv traz os feriados nacionais e o recesso
  do CPC. Feriados de cada tribunal — por exemplo, o Dia da Justiça (8 de dezembro), que a Lei
  5.010/1966 dá à Justiça Federal — ficam num catálogo que o escritório liga por tribunal, porque
  variam e o SciAdv não presume regra que não pode conferir. Sem isso, um feriado local conta como
  dia útil no cálculo.
- **Deixar o computador servidor ligado.** Desligado, nada é buscado — mas, ao religar, o SciAdv
  recupera o que perdeu (até 60 dias).
- **Conferir o prazo antes de salvar.** O SciAdv sugere e calcula; a responsabilidade pelo prazo
  continua sendo do advogado (ver os termos de uso).
