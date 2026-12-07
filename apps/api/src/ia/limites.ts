// O que a IA do SciAdv não pode fazer (backlog 338).
//
// Não é texto de marketing: cada linha aqui corresponde a uma trava no código, e o teste
// `e2e-ia.test.ts` confere que elas valem. A lista aparece em Configurações → Assistente de IA,
// para a equipe e o cliente saberem onde está a fronteira.

export interface Limite { o_que: string; porque: string; onde: string }

export const LIMITES_IA: Limite[] = [
  {
    o_que: 'A IA não dá baixa em prazo.',
    porque: 'Baixar um prazo é dizer que o ato foi praticado. Isso é responsabilidade do advogado, com o comprovante do protocolo.',
    onde: 'Nenhuma rotina de IA escreve em app.prazos: a baixa só acontece pela tela, com comprovante (ou com a liberação registrada de quem pode).',
  },
  {
    o_que: 'A IA não protocola nada.',
    porque: 'O protocolo é ato privativo, assinado por quem tem procuração.',
    onde: 'O protocolo assistido prepara o arquivo; quem envia ao sistema do tribunal é a pessoa.',
  },
  {
    o_que: 'A IA não assina documento.',
    porque: 'A assinatura é do advogado ou do cliente, com certificado ou assinatura eletrônica própria.',
    onde: 'As assinaturas saem de app.assinaturas, sempre a partir de um pedido de gente.',
  },
  {
    o_que: 'A IA não manda mensagem ao cliente sozinha.',
    porque: 'O que vai ao cliente passa pelo advogado: a IA escreve o rascunho, a pessoa aprova.',
    onde: 'Os avisos de andamento nascem como rascunho e só saem quando alguém aprova (backlog 183).',
  },
  {
    o_que: 'A IA não lança nem baixa dinheiro.',
    porque: 'Receita, despesa e baixa mexem no caixa do escritório e no que o cliente deve.',
    onde: 'Nenhum caminho de IA escreve em app.lancamentos.',
  },
  {
    o_que: 'A IA não decide o prazo: ela sugere.',
    porque: 'A contagem é do motor de prazos, com o calendário do tribunal; a IA só lê a intimação e propõe o tipo e os dias.',
    onde: 'A sugestão fica ao lado do prazo, e o acerto dela é medido (backlog 235 e 339).',
  },
  {
    o_que: 'A IA não vê o que a pessoa não veria.',
    porque: 'O copiloto roda as consultas com o login de quem perguntou.',
    onde: 'A RLS do banco decide: processo sigiloso, financeiro e agenda de outra pessoa continuam fora.',
  },
  {
    o_que: 'A IA não inventa fonte.',
    porque: 'Resposta sem a linha que a sustenta é chute.',
    onde: 'O copiloto responde só com as linhas da consulta e mostra cada uma para conferir (backlog 325).',
  },
];
