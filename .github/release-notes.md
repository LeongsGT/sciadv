## Novidades desta versão

- **Criar conta na tela de entrada:** quem ainda não tem acesso clica em "Criar conta", informa nome, e-mail e senha, e um sócio administrador aprova (escolhendo o papel) ou recusa em Equipe. Os sócios recebem um aviso no sino e por e-mail. A conta só entra depois de aprovada e não ocupa assento enquanto espera.
- **Visual novo:** tela de entrada com apresentação do SciAdv, menu com a tela atual destacada, cartões e botões mais suaves, transições leves ao navegar e ao passar o mouse. O modo leve e a opção do Windows de reduzir movimento desligam as animações.
- **Conferência geral:** todos os testes do servidor, da interface e do banco passaram de novo; um teste de metas do financeiro que só valia em dezembro foi corrigido para a virada do ano.
- **Abertura do banco corrigida:** a 0.9.4 e a 0.9.5 não abriam num computador com escritório em uso, porque um arquivo de exemplo da demonstração esbarrava nos alertas do escritório. Agora os arquivos da demonstração não rodam onde já existe escritório de verdade e nunca impedem o banco de abrir. Nenhum dado é apagado.
- **Banco novo à prova de queda:** se a energia cair enquanto o banco é criado pela primeira vez, a próxima abertura recomeça a criação em vez de travar.
- **Abertura do banco com motivo:** se o banco não abrir, o SciAdv tenta de novo sozinho e mostra na tela o motivo que o banco deu.
- **Esqueci a senha com confirmação do Windows:** no computador que guarda os dados do escritório, "Esqueci a senha" na tela de entrada (ou "Recuperar o acesso do sócio" no ícone perto do relógio) agora pede a senha ou o PIN de um administrador do Windows antes de trocar a senha do sócio. Depois da troca, o sócio sai de todos os aparelhos, os sócios do escritório recebem um aviso com a hora e o usuário do Windows, e o sócio recebe um e-mail se o escritório tiver e-mail configurado. São até 3 trocas por hora, e a verificação em duas etapas continua valendo.
- **Mais segurança:** a chave de licença que vem no programa não pode mais ser trocada por uma variável do computador, um endereço IPv6 escrito de outro jeito não leva mais o servidor a buscar a própria rede, e dois cliques ao mesmo tempo no primeiro acesso não criam dois escritórios.
- **Segurança:** documentos HTML e SVG abrem como download, a janela do app só dá permissão (câmera, microfone, localização) à própria interface, o portal do cliente limita os links errados por endereço e o código de dois fatores depois do Google/Microsoft tem limite de tentativas.
- **Licença:** chave de ativação nova (`SCIA2`), que o servidor do escritório só confere e não consegue emitir, presa ao código do escritório e recusada quando vencida.
- **Captura e andamentos:** o DJEN espera e tenta de novo quando o limite de consultas estoura, busca dia a dia quando o período passa de mil publicações, e uma falha em um processo, diário, agenda ou inteiro teor não para mais a fila de todos. Só a decisão nova vira alerta.
- **Caixa de e-mail:** caixa recriada no servidor volta a ser lida, e o avanço é guardado mensagem a mensagem.
- **Avisos:** WhatsApp de um escritório com problema não segura os outros, Teams e Slack recebem cada aviso uma vez só, e o aviso no celular tenta de novo quando o serviço falha.
- **Prazos:** excluir uma data do calendário recalcula os prazos que ela empurrou.
- **Instalador:** instalar por cima da versão anterior fica rápido e não trava mais por causa de um arquivo em uso; os dados do escritório continuam onde estavam.
- **Financeiro:** um lançamento não ganha dois boletos com dois cliques, a baixa não grava em dobro e a conciliação automática grava o valor que entrou no banco.

## Como instalar

1. Baixe **SciAdv-Setup-X.Y.Z.exe** abaixo, em "Assets".
2. Abra o arquivo e siga o instalador. Ele cria o atalho **SciAdv** na área de trabalho e no menu Iniciar.
3. Abra o SciAdv pelo atalho e entre com uma das contas do escritório de demonstração (clique no nome na tela de entrada). A senha de todas é `sciadv123`:
   - Helena Andrade (sócia): helena@demo.sciadv.test
   - Rafael Costa (coordenação): rafael@demo.sciadv.test
   - Luísa Martins (associada): luisa@demo.sciadv.test
   - Pedro Souza (estagiário): pedro@demo.sciadv.test

Não precisa instalar mais nada: banco de dados, serviços e interface vêm dentro do app. A primeira abertura leva cerca de 40 segundos; as seguintes, alguns segundos. Os dados ficam em `%APPDATA%\SciAdv` e continuam lá ao reinstalar ou atualizar: cada versão nova só acrescenta o que falta no banco.

Se o Windows mostrar "O Windows protegeu o computador", clique em "Mais informações" e depois em "Executar assim mesmo". O aviso aparece porque o instalador ainda não tem assinatura digital.

Para desinstalar: Configurações do Windows > Aplicativos > SciAdv > Desinstalar.

## O que dá para fazer

- **Entrar e trocar de usuário:** login por e-mail e senha; "Sair / trocar usuário" no canto inferior esquerdo. Cada pessoa vê o que o seu papel permite.
- **Meu dia:** alertas críticos, prazos fatais dos próximos 5 dias úteis, audiências de hoje, revisões pendentes e intimações para triar.
- **Captura do DJEN:** cadastre suas OABs em Configurações; as publicações do Diário de Justiça Eletrônico Nacional chegam sozinhas à Central de Intimações a cada 6 horas (ou na hora, com "Buscar agora"), sem duplicar e já vinculadas ao processo quando ele está na carteira.
- **Intimações:** leitura com prazos e datas destacados, criar prazo direto da intimação, vincular a um processo, arquivar como ciência ou como "não é do escritório".
- **Processos:** cadastrar (o tribunal sai do número CNJ), editar, ficha completa com partes, prazos, tarefas e intimações.
- **Prazos:** cálculo automático com feriados e recesso (vencimento fatal e marcos D-4, D-2 e D-1), esteira de tarefas opcional, baixa com comprovante de protocolo (sem comprovante, só sócio ou coordenação, com justificativa).
- **Tarefas:** quadro por etapa, criar, delegar, mudar status; concluir uma etapa da esteira libera a próxima.
- **Agenda:** audiências, reuniões e perícias em períodos de duas semanas, com prazos fatais no mesmo dia, participantes, link da sala e vínculo com o processo.
- **Alertas (sino):** aviso quando uma tarefa é atribuída a você, chega para revisar, volta da revisão ou a próxima etapa é liberada, e quando um prazo é atribuído a você. Prazo fatal vencendo hoje ou amanhã, ou já vencido sem baixa, vira alerta crítico; sem ciência no tempo configurado, sobe para a coordenação e depois para os sócios.
- **Busca rápida (Ctrl+K):** encontra processo (número, cliente, parte), tarefa ou tela pelo teclado.
- **Configurações:** trocar a própria senha; a sócia cadastra pessoas da equipe, muda papéis, desativa quem saiu e redefine senhas; marcos internos (D-4, D-2, D-1) e tempo de escalonamento ajustáveis.

## Limitações

- O escritório começa com os dados de demonstração.
- Regras de prazo e calendário ainda pendentes de validação por especialista.

O arquivo **SciAdv-codigo-vX.Y.Z.zip** traz o código-fonte, para desenvolvimento.
