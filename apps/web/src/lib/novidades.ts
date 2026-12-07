// O que mudou em cada versão (backlog 209). A versão mais nova primeiro. Ao preparar uma release,
// acrescente a entrada com o número da tag (sem o "v"): é ela que aparece depois de atualizar.

export interface Novidade { versao: string; data: string; destaques: { area: string; itens: string[] }[] }

export const NOVIDADES: Novidade[] = [
  {
    versao: '0.4.0',
    data: '2026-12',
    destaques: [
      { area: 'Implantação', itens: [
        'Tela "Implantação" com os primeiros passos do escritório e o que falta conferir antes de confiar no sistema.',
        'Restaurar a cópia externa direto no primeiro acesso de um computador novo.',
        'Apagar a demonstração com um clique, depois de criar o escritório de verdade.',
        'Central de ajuda com busca, "Pedir ajuda" com código do caso e resposta do suporte dentro do app.',
      ] },
      { area: 'Intimações e prazos', itens: [
        'Prescrição e decadência com interrupção e suspensão, intimação do portal com ciência automática, pauta semanal para imprimir e lembrete de audiência ao cliente e às testemunhas.',
        'Calendário nacional dos anos seguintes gerado sozinho, revisão anual, feriados da Justiça Federal e transferência do calendário entre instalações.',
        'Conferência diária da captura: o DJEN e o DataJud são consultados de novo e o que faltar é recapturado.',
        'Prazos em horas, ritos (Juizado, trabalhista, penal), portarias de suspensão e conferência de prazos.',
      ] },
      { area: 'Processos, documentos e IA', itens: [
        'Consulta pública dos tribunais, linha do tempo, jurisprudência ligada ao processo e protocolo assistido.',
        'Versões e pastas de documentos, modelos condicionais, Word para PDF, assinatura com certificado A1 e digitalização.',
      ] },
      { area: 'Integrações', itens: [
        'E-mail encaminhado para o endereço do processo vai para os documentos dele, com os anexos.',
        'Webhooks assinados para outros sistemas (intimação nova, prazo vencendo, pagamento recebido), com Zapier e Make pela API e a documentação navegável.',
        'Rastreio dos Correios no processo, ligações da central telefônica no atendimento e boletim por e-mail para os clientes que autorizaram.',
      ] },
      { area: 'Áreas do direito', itens: [
        'Previdenciário: CNIS do segurado com os vínculos, tempo de contribuição (concomitância conta uma vez), carência e cada regra da EC 103 com o que falta e quando vai fechar.',
        'RMI pela média de 100% dos salários de 07/1994 em diante, corrigidos pelo INPC, com os atrasados e a conferência contra o que o INSS concedeu.',
        'Trabalhista: verbas rescisórias por motivo (com a projeção do aviso indenizado), horas extras com DSR e reflexos, adicional noturno, de insalubridade e de periculosidade.',
        'Liquidação pela regra do tribunal: IPCA-E e SELIC do trabalhista (ADCs 58 e 59), SELIC da Fazenda (EC 113/2021) e a regra da Lei 14.905/2024, com a fonte escrita na memória de cálculo.',
        'Acordo como objeto próprio: parcelas geradas na hora, garantia, o que acontece se descumprir, multa e juros do atraso, e quitação automática quando a última parcela cai.',
        'Cumprimento de sentença: do trânsito em julgado saem o prazo de 15 dias úteis do art. 523 e a peça em rascunho, sem recomeçar o processo.',
        'Família: débito de alimentos mês a mês, separando as três prestações do pedido de prisão (Súmula 309 do STJ) do que vai para execução, e a revisão pelo rendimento de hoje.',
        'Criminal: atestado de pena com detração, remição, falta grave e as frações do art. 112 da LEP; prisão em flagrante, preventiva e temporária com os prazos em horas.',
        'Massificado: uma peça por linha de planilha, conferida antes do protocolo, e os andamentos repetidos separados em pilhas por regra de texto.',
        'Cadastros de cada área: débitos fiscais, certidões com aviso de vencimento, precatórios e RPV, depósitos judiciais, condenações por fornecedor, contratos do cliente, habilitação de crédito, assembleia, perícia e testemunhas.',
        'Custas por tribunal e piso da tabela da OAB: as duas tabelas são carregadas pelo escritório, com a fonte. Sem tabela, o sistema diz que não tem base — não inventa valor.',
      ] },
      { area: 'Produtividade e equipe', itens: [
        'Cada tipo de tarefa vale um peso em pontos, combinado pela equipe: mede o trabalho entregue, não a hora de chegada.',
        'Meta por pessoa e do escritório, comparada com o esperado até hoje — não com a meta do mês inteiro no dia 5.',
        'O SciAdv compara o peso combinado com o tempo apontado de verdade e sugere ajuste quando o peso não bate.',
        '"O meu dia" monta o dia até a sua capacidade; o prazo de hoje entra sempre e o que não cabe é dito.',
        'Custo por ponto (despesa paga ÷ pontos) e bônus do período simulado antes de fechar, por pontos e prazos no prazo.',
        'Delegação com "recebi": sem aceite no prazo, a tarefa volta para quem delegou. Foco: um tempo sem notificação, menos a crítica.',
        'Desempenho com retrabalho medido, avaliação do período que a pessoa lê, jornada por semana e escala de plantão e férias.',
        'Pauta da reunião gerada do sistema, base de conhecimento do escritório e a saída de alguém com a carteira passada de uma vez.',
      ] },
      { area: 'IA que trabalha', itens: [
        'Copiloto: pergunte em português sobre prazos, tarefas, processos, agenda, equipe e atendimento; a resposta sai dos dados do escritório, com os links para conferir, e respeita o que cada pessoa pode ver.',
        'Custo da IA à vista: gasto por uso, por pessoa e por mês, com teto que corta antes de estourar. O preço de cada modelo é cadastrado pelo escritório — o SciAdv não inventa preço.',
        'Modelo por tarefa: triagem com o rápido e barato, peça e revisão com o mais forte. Quem quiser pode usar um servidor de IA no próprio escritório.',
        'Regras do escritório: "quando acontecer isso, faça aquilo", montadas na tela e testadas contra os últimos 30 dias antes de ligar.',
        'Resumo do processo refeito sozinho quando entra andamento novo, e o resumo da semana de cada pessoa na segunda de manhã.',
        'Reescrever em linguagem simples, listar o que o adversário vai dizer, perguntar sobre um documento com o trecho, comparar versões, resumir transcrição e conferir o cálculo da outra parte.',
        'O que a IA não faz está escrito na tela, com o porquê e onde está a trava, e o acerto dela é medido pelas conferências de quem usa.',
      ] },
      { area: 'Atendimento e captação', itens: [
        'Caixa de atendimento: WhatsApp, portal, e-mail, telefone e balcão numa tela só, com dono, estado e o que falta responder.',
        'Número desconhecido no WhatsApp vira contato e lead no funil, com a conversa ligada a ele.',
        'Meta de primeira resposta medida por canal e por pessoa, com aviso a quem deixou passar.',
        'Resposta automática fora do horário dizendo quando o escritório responde, e rodízio dos leads entre quem atende.',
        'Triagem da primeira mensagem (área, urgência, comarca) pela IA, para a pessoa conferir, e modelos aprovados da Meta para falar fora da janela de 24 horas.',
        'Proposta de honorários com até três opções e validade, respondida pelo cliente num link, e o fechamento criando contrato e parcelas.',
        'Score do caso, origem do lead (campanha e anúncio), retomada do lead parado, nota do atendimento e parceiros que indicam, com comissão.',
        'Publicidade conferida pelo Provimento 205/2021 da OAB antes de publicar, com a decisão do escritório registrada.',
      ] },
      { area: 'Celular', itens: [
        'Notificações com botão: concluir ou adiar a tarefa e dar o prazo como cumprido (para quem pode) direto do aviso.',
        'Modo audiência: ficha resumida, rota no Google Maps ou Waze, notas rápidas, resultado e o prazo que saiu na audiência.',
        'Compartilhar foto, PDF ou áudio do celular direto no processo, assinatura do cliente na tela e atalhos no ícone do app.',
        'Dia sem internet: prazos, agenda e tarefas guardados cifrados no aparelho, e tarefas anotadas vão quando a conexão volta.',
        'Telas testadas num celular, com letra grande e leitor de tela.',
      ] },
      { area: 'Segurança e privacidade', itens: [
        'Auditoria encadeada por hash e exportável como prova, alerta de atividade fora do padrão e acesso de emergência a processo restrito.',
        'Cofre de senhas dos tribunais e certificados, códigos de recuperação da verificação em duas etapas e política de senha por papel.',
        'Retenção por tipo de documento com descarte registrado e plano de resposta a incidentes com os rascunhos para a ANPD e os titulares.',
      ] },
      { area: 'Indicadores e relatórios', itens: [
        'Indicadores por área, tempo em cada fase, processos parados, êxito por tipo de ação e tempo até a sentença por vara.',
        'Contingências para o balanço do cliente empresa, relatório periódico ao cliente, resumo semanal de cada advogado e relatórios salvos com envio agendado.',
        'Dados em CSV para Power BI e Excel, e fase e próximo passo de cada processo no portal do cliente.',
      ] },
      { area: 'Produção jurídica', itens: [
        'Peças redigidas no app a partir dos modelos, com versões, revisão antes de protocolar (com ou sem IA) e Word gerado no processo.',
        'Biblioteca do escritório com teses, trechos e julgados, inserida no texto da peça.',
        'PDF único para protocolo com índice e páginas numeradas, lista de conferência por tipo de peça, alvarás até o repasse e pedido de documentos ao cliente pelo portal.',
      ] },
      { area: 'Financeiro', itens: [
        'Contas a pagar com aprovação do sócio e boleto, provisão de impostos, fechamento do mês e relatório mensal aos sócios por e-mail.',
        'Orçamento por centro de custo, risco de inadimplência por cliente, honorários por fase, distribuição de lucros e conciliação do cartão de crédito.',
        'Conciliação OFX, DRE, fluxo projetado, régua de cobrança, horas, centros de custo, metas e adiantamentos.',
      ] },
      { area: 'Clientes e equipe', itens: [
        'Pré-cadastro, portal com mensagens, avisos de andamento, pesquisa de satisfação e página do escritório.',
        'Ausências com substituto, produtividade, carteiras por área, correspondentes, filiais, treinamento e alertas no Teams ou Slack.',
      ] },
      { area: 'Operação', itens: [
        'Servidor e dados: registro do servidor com filtro, histórico das rotinas com gráfico, integridade do banco e reinícios automáticos.',
        'Aviso de manutenção para a equipe e bloqueio das gravações durante a atualização.',
        'Resumo mensal da saúde do servidor por e-mail para os sócios e arquivo morto para processos encerrados há anos.',
      ] },
      { area: 'Infraestrutura e segurança', itens: [
        'Cópia externa cifrada, PostgreSQL como opção, servidor reserva, chaves de acesso, ferramentas LGPD e acessibilidade.',
        'Enviar sugestão de dentro do app.',
      ] },
    ],
  },
];
