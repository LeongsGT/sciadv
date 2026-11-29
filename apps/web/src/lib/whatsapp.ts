// Andamento em linguagem simples para mandar ao cliente pelo WhatsApp (backlog 92).
// O texto abre no WhatsApp para a pessoa revisar antes de enviar; nada é enviado sozinho.

const EXPLICACOES: [RegExp, string][] = [
  [/tr[aâ]nsito em julgado/i, 'a decisão ficou definitiva: não cabe mais recurso'],
  [/improced[eê]ncia|improcedente/i, 'o juiz julgou o pedido improcedente (contra quem pediu)'],
  [/proced[eê]ncia em parte|parcialmente procedente/i, 'o juiz julgou o pedido parcialmente procedente (atendeu uma parte)'],
  [/proced[eê]ncia|procedente/i, 'o juiz julgou o pedido procedente (a favor de quem pediu)'],
  [/homologa[çc][aã]o.*acordo|acordo/i, 'o acordo foi homologado pelo juiz'],
  [/senten[çc]a/i, 'saiu a sentença do processo'],
  [/ac[oó]rd[aã]o/i, 'o tribunal julgou o recurso'],
  [/liminar|tutela|antecipa/i, 'o juiz decidiu um pedido urgente (liminar)'],
  [/audi[eê]ncia/i, 'há movimentação de audiência no processo'],
  [/cita[çc][aã]o/i, 'a outra parte foi chamada oficialmente ao processo (citação)'],
  [/conclus/i, 'o processo foi encaminhado ao juiz para análise'],
  [/mero expediente|despacho/i, 'o juiz deu um andamento de rotina no processo'],
  [/juntada/i, 'um documento foi juntado ao processo'],
  [/expedi[çc][aã]o/i, 'o cartório expediu um documento (por exemplo, mandado ou ofício)'],
  [/publica[çc][aã]o|disponibiliza/i, 'foi publicada uma intimação no Diário'],
  [/remessa|remetidos/i, 'o processo foi enviado a outro setor ou instância'],
  [/recebid|recurso/i, 'há movimentação de recurso no processo'],
  [/arquiva|baixa definitiva/i, 'o processo foi arquivado'],
  [/distribu/i, 'o processo foi distribuído (entrou oficialmente no tribunal)'],
  [/decis[aã]o|decid/i, 'o juiz tomou uma decisão no processo'],
];

export function explicarAndamento(descricao: string): string {
  return EXPLICACOES.find(([re]) => re.test(descricao))?.[1] ?? `houve uma movimentação no processo (${descricao.toLowerCase()})`;
}

export function mensagemCliente(o: { cliente: string; numero: string; descricao: string; data: string; escritorio: string }): string {
  const primeiro = o.cliente.split(' ')[0];
  return `Olá, ${primeiro}! Atualização do seu processo nº ${o.numero}: em ${o.data}, ${explicarAndamento(o.descricao)}. `
    + 'Não é preciso fazer nada agora; avisaremos se houver algo que dependa de você. Qualquer dúvida, estamos à disposição. '
    + `— ${o.escritorio}`;
}

export const linkWhatsappTexto = (telefone: string, texto: string) =>
  `https://wa.me/55${telefone.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')}?text=${encodeURIComponent(texto)}`;
