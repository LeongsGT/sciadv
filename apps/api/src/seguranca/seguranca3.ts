import { createHash, randomInt } from 'node:crypto';

// Segurança, terceira rodada, sem banco (backlog 278 e 280): códigos de recuperação da verificação
// em duas etapas e o prazo e os textos de comunicação de incidente. Testado em seguranca3.test.ts.

// Sem letras e números que se confundem (0/O, 1/I/L).
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Dez códigos de uso único no formato XXXX-XXXX. */
export function gerarCodigosRecuperacao(n = 10): string[] {
  const um = () => Array.from({ length: 8 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
  const codigos = new Set<string>();
  while (codigos.size < n) {
    const c = um();
    codigos.add(`${c.slice(0, 4)}-${c.slice(4)}`);
  }
  return [...codigos];
}

/** O código como a pessoa digitou (minúsculas, sem traço, com espaços) vira a mesma forma antes do hash. */
export const normalizarCodigo = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const ehCodigoRecuperacao = (t: string) => /^[A-Z0-9]{8}$/.test(normalizarCodigo(t)) && !/^\d+$/.test(normalizarCodigo(t));
export const hashCodigo = (t: string) => createHash('sha256').update(`sciadv-recuperacao:${normalizarCodigo(t)}`).digest('hex');

// --- 280: incidente -----------------------------------------------------------------------------

/**
 * Prazo para comunicar à ANPD e aos titulares: 3 dias úteis a partir do conhecimento do incidente
 * (Resolução CD/ANPD nº 15/2024, art. 6º). Conta só os dias de semana; feriados não entram.
 */
export function prazoComunicacao(conhecidoEm: string): string {
  const d = new Date(`${conhecidoEm.slice(0, 10)}T12:00:00Z`);
  let uteis = 0;
  while (uteis < 3) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) uteis++;
  }
  return d.toISOString().slice(0, 10);
}

export interface Incidente {
  titulo: string; descricao: string; ocorrido_em: string | null; conhecido_em: string; dados_afetados: string[];
  titulares_estimados: number | null; risco: 'baixo' | 'relevante'; medidas: string | null;
}
export interface Escritorio { nome: string; cnpj: string | null; encarregado: string | null; email: string | null }

const br = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : 'não identificada');

/** Rascunhos da comunicação à ANPD (campos do formulário) e aos titulares, para o escritório revisar. */
export function comunicadosIncidente(i: Incidente, e: Escritorio) {
  const dados = i.dados_afetados.length ? i.dados_afetados.join(', ') : 'a definir';
  const anpd = [
    'COMUNICAÇÃO DE INCIDENTE DE SEGURANÇA À ANPD (rascunho para o formulário do site da ANPD)', '',
    `Controlador: ${e.nome}${e.cnpj ? `, CNPJ ${e.cnpj}` : ''}.`,
    `Encarregado (DPO): ${e.encarregado ?? 'informar'}${e.email ? `, ${e.email}` : ''}.`, '',
    `1. Descrição do incidente: ${i.titulo}. ${i.descricao}`,
    `2. Data do incidente: ${br(i.ocorrido_em)}. Data do conhecimento: ${br(i.conhecido_em)}.`,
    `3. Dados pessoais afetados: ${dados}.`,
    `4. Titulares afetados (estimativa): ${i.titulares_estimados ?? 'em levantamento'}. Clientes do escritório e partes dos processos.`,
    `5. Riscos aos titulares: ${i.risco === 'relevante' ? 'o incidente pode causar dano relevante (dados sigilosos de processos e documentos pessoais).' : 'baixo, pela avaliação inicial.'}`,
    `6. Medidas tomadas e a tomar: ${i.medidas ?? 'a descrever'}.`,
    '7. Medidas de segurança já existentes: documentos cifrados no disco, controle de acesso por papel e por processo, verificação em duas etapas, auditoria encadeada por hash e cópia externa cifrada.',
    `8. Prazo: comunicação em até 3 dias úteis do conhecimento, até ${br(prazoComunicacao(i.conhecido_em))}. Se faltar informação, comunicar o que se sabe e completar depois.`,
  ].join('\n');
  const titulares = [
    `Assunto: Aviso sobre um incidente de segurança em ${e.nome}`, '',
    'Prezado(a),', '',
    `Informamos que em ${br(i.conhecido_em)} identificamos um incidente de segurança: ${i.titulo}.`,
    `Dados que podem ter sido afetados: ${dados}.`,
    `O que já fizemos: ${i.medidas ?? 'contivemos o incidente e estamos apurando o ocorrido'}.`,
    'O que recomendamos: desconfie de contatos em nome do escritório pedindo dados, senhas ou pagamentos; em caso de dúvida, ligue para o escritório pelos números de sempre.',
    `Para falar com o encarregado de dados: ${e.encarregado ?? 'o escritório'}${e.email ? `, ${e.email}` : ''}.`, '',
    e.nome,
  ].join('\n');
  return { prazo: prazoComunicacao(i.conhecido_em), anpd, titulares };
}
