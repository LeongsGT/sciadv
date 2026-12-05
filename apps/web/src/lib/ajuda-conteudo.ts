// Conteúdo da ajuda (backlog 100 e 206): a ajuda de cada tela (F1) e os guias da Central de ajuda.

/** Ajuda de cada tela: [prefixo do caminho, título, itens]. Do mais específico ao mais geral. */
export const AJUDA: [string, string, string[]][] = [
  ['/implantacao', 'Implantação', ['Primeiros passos: o que o escritório precisa configurar; o SciAdv marca sozinho o que já consegue ver.', 'O que falta para usar de verdade: conferências com contas reais, o piloto e os prazos conferidos por advogado. O sócio marca cada uma quando testar.', 'Apagar a demonstração remove o escritório de exemplo por inteiro, sem tocar nos seus dados.']],
  ['/ajuda', 'Central de ajuda', ['Busque por qualquer palavra: a busca olha a ajuda de todas as telas e os guias.', 'Não achou? "Pedir ajuda" abre um pedido ao suporte com código do caso.']],
  ['/sugestao', 'Enviar sugestão e pedir ajuda', ['Escolha "Preciso de ajuda" para abrir um pedido ao suporte: ele ganha um código e a resposta aparece aqui e no sino.', 'Ideias, problemas e elogios também chegam ao sócio do escritório.']],
  ['/novidades', 'O que mudou', ['As novidades de cada versão, da mais nova para a mais antiga.']],
  ['/termos', 'Termos de uso e privacidade', ['A versão atual dos termos. Quando o texto muda, todos aceitam de novo no próximo acesso.']],
  ['/intimacoes', 'Intimações', ['Abra a intimação para ler o teor completo e decidir: criar prazo (o SciAdv sugere o tipo e a contagem), vincular a um processo, agendar a audiência ou dar ciência.', 'A etiqueta (Sentença, Decisão, Para se manifestar...) é a classificação automática pelo texto.', '"Verificar: possível homônimo" aparece quando a intimação veio pelo nome e pode ser de outra pessoa.', 'Marque várias para dar ciência de uma vez.']],
  ['/prazos', 'Prazos', ['Os prazos abertos do escritório, do mais urgente ao mais distante.', 'Aba Prescrição: prazos de direito material (prescrição e decadência) cadastrados na ficha dos processos, com aviso 180, 90, 30 e 7 dias antes.', 'Aba Calendário: a revisão anual do calendário e o arquivo para levar os feriados do escritório a outra instalação.', '"Exigir 2 conferências" num prazo fatal: ele só vale depois que dois advogados conferirem.', 'Prazo novo: na ficha do processo ou pela intimação. O cálculo mostra os dias excluídos (feriados, suspensões) e o rito (Juizado, trabalhista, penal).', 'Baixa: anexe o comprovante de protocolo. Sem comprovante, só sócio ou coordenação, com justificativa.']],
  ['/tarefas', 'Tarefas', ['Arraste os cartões entre as colunas para mudar a situação.', 'Clique no cartão para abrir: checklist, comentários (@nome avisa alguém), revisor e repetição.', '▶ no cartão liga o cronômetro; as horas vão para "Horas".']],
  ['/agenda/disponibilidade', 'Achar horário livre', ['Marque as pessoas (e a sala, se precisar) e veja os horários livres em comum, das 8h às 19h.', 'Clique num horário para abrir o compromisso já preenchido.']],
  ['/agenda', 'Agenda', ['Clique num horário vazio para marcar; clique num compromisso para ver, editar ou cancelar.', 'Atalhos: T (hoje), ← → (navegar), D S M A (dia, semana, mês, ano), N (novo).', 'Compromissos podem repetir (toda semana, todo mês...) e reservar uma sala do escritório.', 'Sua agenda do Google ou do Outlook aparece aqui (em verde-azulado) depois de ligada em Configurações › Minha agenda no Google e no Outlook.']],
  ['/clientes/importar', 'Importar clientes', ['Envie uma planilha .xlsx ou .csv com uma linha de títulos (Nome, CPF, Celular...).', 'Nada é gravado antes de você conferir a prévia; linhas com problema ficam de fora com o motivo.']],
  ['/clientes', 'Clientes', ['A ficha do cliente reúne processos, prazos, documentos, atendimentos e financeiro.', '"Relatórios": contingências para o balanço do cliente empresa e o relatório periódico por e-mail.', '"Pedir documentos": monte a lista (há listas prontas); o cliente envia cada item pelo portal e você é avisado quando chega o último.', 'Daqui também: Contatos (parte contrária, peritos...), Captação (funil de novos clientes) e importar planilha.', 'O aviso amarelo de conflito de interesses aparece quando o cliente já foi parte contrária.']],
  ['/contatos', 'Contatos', ['Parte contrária, advogado da outra parte, perito, testemunha e correspondente, cadastrados uma vez.', 'Na ficha do processo, escolha o contato em Partes ou Envolvidos.']],
  ['/captacao', 'Captação', ['Cada cartão é um contato interessado: de "Primeiro contato" a "Fechado" (vira cliente) ou "Perdido".', 'A data de retorno fica vermelha quando passa.']],
  ['/biblioteca', 'Biblioteca', ['Teses, trechos e julgados do escritório, com área e etiquetas. A busca ignora acentos.', 'No editor da peça, a biblioteca aparece ao lado: "Inserir no cursor" põe o texto onde você parou de escrever.', 'Na jurisprudência do processo, "Copiar para a biblioteca" guarda o julgado para outros casos.']],
  ['/seguranca/escritorio', 'Segurança do escritório', ['Quanto dos documentos está cifrado e se a auditoria está íntegra; exporte a auditoria como prova.', 'Atividade fora do padrão: muitos documentos ou processos abertos em pouco tempo e entrada de madrugada avisam os sócios.', 'Quebra do vidro: o sócio abre um processo restrito por 24 horas, com motivo e aviso a todos que têm acesso.', 'Política por papel: senha, duas etapas e inatividade diferentes para estagiários, por exemplo.']],
  ['/boletim', 'Boletim aos clientes', ['Novidades legais e avisos gerais por e-mail, só para os clientes que autorizaram (na ficha ou no portal).', 'Cada e-mail traz o link para sair; a saída fica registrada.']],
  ['/integracoes/api', 'API do SciAdv', ['Cada rota com exemplos de pedido e de resposta. O arquivo openapi.json serve para importar no Postman, no Zapier ou no Make.']],
  ['/cofre', 'Cofre', ['Senhas dos portais dos tribunais e certificados, cifrados. O sócio libera cada item para quem precisa.', 'Ver a senha ou baixar o certificado pede o motivo, que fica registrado.']],
  ['/processos/', 'Ficha do processo', ['Dados, partes, envolvidos, prazos, tarefas, andamentos do tribunal (DataJud) e linha do tempo.', 'E-mail e Correios: encaminhe e-mails para o endereço do processo (vão para os documentos) e acompanhe as cartas com AR.', 'Peças: redija no app a partir de um modelo, com versões, revisão antes de protocolar e Word gerado no processo.', 'Preparar protocolo: junte os documentos num PDF só com índice e confira a lista do tipo de peça. Alvarás: do pedido ao repasse ao cliente.', 'Editar dados: classe, vara, juiz e o rito (muda as regras de prazo).', 'Gerar documento: procuração, contrato e outros modelos já preenchidos.', 'Com o assistente de IA ligado: "Resumir o processo".']],
  ['/processos', 'Processos', ['Filtre por responsável, área, situação, risco e etiquetas; salve filtros que usa sempre.', 'Novo processo: com número CNJ, ou caso consultivo/administrativo sem número.', 'Importar: a carteira pela OAB (DJEN) ou por planilha.']],
  ['/modelos', 'Modelos', ['Modelos com campos como {{cliente.nome}} que se preenchem sozinhos.', 'Os padrão não se alteram: duplique para editar.', '"Usar" abre a prévia; daí dá para guardar em Word, baixar ou imprimir.']],
  ['/documentos', 'Documentos', ['Busque por qualquer trecho de dentro dos PDFs e documentos do Word, sem se preocupar com acentos.', 'PDF digitalizado (só imagem) não tem texto pesquisável.']],
  ['/timesheet', 'Horas', ['Lance horas à mão (1:30, 45min, 2) ou use o cronômetro.', 'Totais por advogado, cliente e processo; baixe a planilha do período.']],
  ['/relatorios', 'Relatórios', ['Processos por cliente: imprimir em PDF ou baixar em Excel.', 'Relatórios salvos: guarde um filtro da carteira e receba a planilha por e-mail toda semana ou todo mês.', 'Indicadores (gestão): por área, tempo em cada fase, processos parados e tempo até a sentença por vara.', 'Painel da gestão e indicadores de êxito: para quem tem a permissão de relatórios.']],
  ['/financeiro', 'Financeiro', [
    'Lançamentos, contratos de honorários, recibos e prestação de contas por cliente.',
    'Em cada receita: "Cobrar" emite boleto e PIX pelo Asaas ou gera o PIX copia e cola com a chave do escritório; "Nota fiscal" emite a NFS-e ou registra a nota feita na prefeitura.',
    'Em Contratos, "Dividir honorários" define a parte de cada sócio e correspondente; cada recebimento gera os repasses, que você paga na aba Repasses.',
    'A pagar: o sócio define o valor a partir do qual a conta espera a aprovação dele; anexe o boleto em cada conta. Você é avisado 3 dias antes e no vencimento.',
    'Impostos: escolha o regime e veja a provisão de cada mês com as datas das guias. Fechamento: mês fechado não aceita mudança no que foi pago até o sócio reabrir.',
    'Orçamento, Inadimplência, Distribuição de lucros e Cartão de crédito: previsto × realizado, risco de cada cliente, quotas dos sócios e a fatura do cartão para conciliar.',
    'Só quem tem a permissão de financeiro vê esta tela.',
  ]],
  ['/auditoria', 'Auditoria', ['Quem fez o quê e quando, inclusive entradas no sistema. Os registros não podem ser alterados.']],
  ['/configuracoes', 'Configurações', ['OABs e nomes monitorados, equipe, escritório, aparência, permissões, salas, notificações, e-mail, assistente de IA, cobrança e nota fiscal, diários fora do DJEN, sua agenda do Google ou do Outlook, acesso de fora do escritório, login com Google ou Microsoft e assinatura eletrônica.', 'Senha, verificação em duas etapas e sessões ficam em "Minha segurança".']],
  ['/seguranca', 'Minha segurança', ['Códigos de recuperação: para entrar se perder o celular do autenticador. Guarde fora do computador.', 'Troque a senha, ligue a verificação em duas etapas (código do celular) e encerre sessões em outros computadores.']],
  ['/sobre', 'Sobre o SciAdv', ['Versão, pastas, atualização e o pacote para o suporte.', 'O sócio guarda aqui a chave de recuperação dos anexos e exporta os dados do escritório.']],
  ['/', 'Meu dia', ['O que pede atenção hoje: alertas críticos, prazos fatais dos próximos 5 dias úteis, audiências, revisões e intimações para triar.', 'Clique em cada item para ir direto ao processo ou à tarefa.']],
];


export interface Guia { id: string; titulo: string; resumo: string; passos: string[]; link?: { href: string; rotulo: string } }

/** Guias da Central de ajuda: tarefas que atravessam várias telas. */
export const GUIAS: Guia[] = [
  { id: 'primeiros-passos', titulo: 'Primeiros passos do escritório', resumo: 'O que configurar na primeira semana.', link: { href: '/implantacao', rotulo: 'Abrir a Implantação' }, passos: [
    'Dados do escritório (CNPJ e endereço) em Configurações › Escritório.',
    'OABs dos advogados em Configurações › OABs: as intimações do DJEN chegam por elas.',
    'Equipe em Configurações › Equipe: cada pessoa recebe um código de convite.',
    'Carteira de processos em Processos › Importar (pela OAB, por planilha ou de outro sistema).',
    'Feriados municipais em Prazos › Calendário.',
    'E-mail do escritório, cópia externa do backup e a sua verificação em duas etapas.',
    'Depois de criar o escritório de verdade, apague a demonstração na tela Implantação.',
  ] },
  { id: 'computador-novo', titulo: 'Restaurar num computador novo', resumo: 'O servidor queimou, foi roubado ou vai ser trocado.', passos: [
    'Instale o SciAdv no computador novo e abra. Na tela de entrada, escolha "Criar o escritório".',
    'Em "Já uso o SciAdv: restaurar de uma cópia externa", informe onde está a cópia (pasta ou S3) e a senha da cópia.',
    'Escolha a cópia mais recente, digite RESTAURAR e aguarde baixar o banco e os documentos.',
    'Feche e abra o SciAdv: a restauração termina na abertura e todos entram com as senhas de antes.',
    'Confira a última intimação e o último lançamento, e ligue de novo a cópia externa em Servidor e dados.',
  ] },
  { id: 'backup', titulo: 'Backup e cópia externa', resumo: 'Onde ficam as cópias e como saber se estão em dia.', link: { href: '/servidor', rotulo: 'Abrir Servidor e dados' }, passos: [
    'O SciAdv faz backup do banco e dos documentos todo dia, na pasta de backups deste computador.',
    'A cópia externa leva o backup cifrado para fora do computador (outra pasta, disco de rede ou S3). Sem ela, um problema no computador leva o backup junto.',
    'Anote a senha da cópia fora do computador: sem ela não há como restaurar.',
    'Os sócios recebem aviso quando o backup atrasa, falha ou quando o teste de restauração mensal não passa.',
  ] },
  { id: 'atualizacao', titulo: 'Atualizações', resumo: 'Como o SciAdv se atualiza.', link: { href: '/novidades', rotulo: 'Ver o que mudou' }, passos: [
    'O app procura versões novas sozinho e instala ao fechar. O banco é atualizado na abertura seguinte.',
    'Antes de atualizar, o SciAdv faz um backup.',
    'Depois de atualizar, um aviso no topo leva ao "O que mudou".',
  ] },
  { id: 'prazos', titulo: 'Como o prazo é calculado', resumo: 'Disponibilização, publicação, início e vencimento.', passos: [
    'Publicação: o primeiro dia útil depois da disponibilização no Diário.',
    'Início: o primeiro dia útil depois da publicação. O dia do começo não conta; o do vencimento conta.',
    'Dias úteis pulam fins de semana, feriados e suspensões (como o recesso de 20/12 a 20/01). Dias corridos contam tudo, mas o vencimento em dia sem expediente vai para o próximo dia útil.',
    'Em dobro para Fazenda, Defensoria e MP; nunca nos Juizados. No penal, os prazos são corridos e o recesso não suspende.',
    'A memória de cálculo de cada prazo mostra os dias pulados. A conferência final é sempre do advogado.',
    'Intimação no portal (PJe, eproc): conta como feita na consulta ou, sem consulta, no fim de 10 dias corridos do envio. Registre na ficha do processo; o SciAdv calcula a ciência e avisa 2 dias antes.',
    'Prescrição: anos e meses vencem no dia de igual número; interrupção recomeça o prazo inteiro; suspensão empurra o fim; decadência não se interrompe nem se suspende.',
  ] },
  { id: 'validacao', titulo: 'Validação em uso real', resumo: 'O que conferir antes de confiar só no SciAdv.', link: { href: '/implantacao', rotulo: 'Abrir a Implantação' }, passos: [
    'Captura: deixe a conferência diária completar 7 dias sem nada faltando (Servidor e dados).',
    'Integrações: teste Asaas, ZapSign e o login com Google ou Microsoft com contas de teste antes de usar com clientes.',
    'Prazos: peça a um advogado para conferir os casos de referência do cálculo.',
    'Restauração: faça uma vez a restauração num computador de teste.',
    'Marque cada item na tela Implantação à medida que conferir.',
  ] },
  { id: 'suporte', titulo: 'Pedir ajuda ao suporte', resumo: 'Como abrir um pedido e acompanhar a resposta.', link: { href: '/sugestao?tipo=ajuda', rotulo: 'Pedir ajuda' }, passos: [
    'Em "Enviar sugestão", escolha "Preciso de ajuda", conte o que aconteceu e, se quiser, anexe o diagnóstico técnico.',
    'O pedido ganha um código (como ABCD-2345). Use o código se falar com o suporte por outro meio.',
    'A resposta aparece na mesma tela e no sino de alertas.',
  ] },
  { id: 'acesso-de-fora', titulo: 'Acessar de fora do escritório', resumo: 'Celular e casa sem abrir porta no roteador.', link: { href: '/configuracoes', rotulo: 'Abrir as Configurações' }, passos: [
    'Nunca abra a porta do SciAdv no roteador. O acesso de fora passa por um túnel seguro que roda no computador servidor.',
    'Tailscale (mais simples): instale no servidor e nos celulares da equipe, entre com a mesma conta e, no servidor, ligue o "serve" apontando para a porta 47801. O endereço fica como https://servidor.seu-tailnet.ts.net.',
    'Cloudflare Tunnel (sem instalar nada no celular): crie o túnel no painel da Cloudflare com um domínio do escritório e aponte para http://127.0.0.1:47801 no servidor.',
    'A porta 47801 marca todo acesso como "de fora": em Configurações › Política de segurança, escolha se o acesso de fora fica desligado, só com verificação em duas etapas ou liberado.',
    'Teste do celular com o Wi-Fi desligado: abra o endereço https, entre e confira o aviso de acesso de fora na auditoria.',
  ] },
  { id: 'celular', titulo: 'SciAdv no celular', resumo: 'Instalar, notificações com botão, audiência e sem internet.', link: { href: '/audiencia', rotulo: 'Abrir as audiências' }, passos: [
    'Instale pelo navegador (Android: "Instalar app"; iPhone: Compartilhar › "Adicionar à Tela de Início"). Segure o ícone para os atalhos: agenda de hoje, meus prazos, audiências e digitalizar.',
    'Notificações: ligue em Configurações (seção do celular). O aviso de tarefa tem "Concluir" e "Adiar 1 dia"; o de prazo tem "Cumprido", que só dá baixa sem comprovante para quem pode; os demais abrem o processo para anexar o protocolo.',
    'Modo audiência: em Audiências (ou no compromisso da agenda), a ficha resumida, a rota no Google Maps ou Waze, notas rápidas, o resultado e o prazo que saiu na audiência.',
    'Compartilhar: no celular, compartilhe foto, PDF ou áudio com o SciAdv e escolha o processo.',
    'Assinatura na tela: no documento, "Cliente assina na tela"; o cliente assina com o dedo e o SciAdv guarda um PDF novo com a página de assinatura (assinatura eletrônica simples, Lei 14.063/2020).',
    'Sem internet: em Minha segurança › Celular sem internet, guarde o seu dia no aparelho (cifrado, vale 3 dias). Tarefas anotadas sem conexão vão quando ela voltar. Sair da conta apaga tudo.',
  ] },
];
