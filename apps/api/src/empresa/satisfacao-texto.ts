// O resumo de satisfação em texto (backlog 399), separado do serviço de propósito: aqui não se toca
// no banco, então o teste consegue conferir a redação sem subir o SciAdv inteiro.

/** Resultado de um mês de pesquisas de um cliente empresa. */
export interface SatisfacaoMes {
  cliente: string; mes: string; respostas: number; media: number | null; nps: number | null;
  piores: { numero: string | null; nota: number; comentario: string | null; responsavel: string | null }[];
}

const NOMES_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "novembro de 2026", do mês no formato aaaa-mm-dd. */
export const nomeMes = (mes: string) => `${NOMES_MES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

/** O texto do e-mail: só o que o sócio precisa para agir, sem inventar número que não veio de pesquisa. */
export function textoSatisfacao(s: SatisfacaoMes): string {
  const linhas = [
    `Satisfação de ${s.cliente} em ${nomeMes(s.mes)}.`,
    s.respostas === 0
      ? 'Nenhuma pesquisa foi respondida no mês.'
      : `${s.respostas} resposta${s.respostas > 1 ? 's' : ''}, nota média ${String(s.media).replace('.', ',')} e NPS ${s.nps}.`,
  ];
  if (s.piores.length) {
    linhas.push('', 'Onde doeu (notas até 6):');
    for (const p of s.piores) {
      linhas.push(`- Nota ${p.nota}${p.numero ? ` no processo ${p.numero}` : ''}${p.responsavel ? ` (responsável: ${p.responsavel})` : ''}${p.comentario ? `: "${p.comentario}"` : ''}`);
    }
  }
  linhas.push('', 'O detalhe por caso e por mês está no SciAdv, em Cliente empresa → Satisfação.');
  return linhas.join('\n');
}
