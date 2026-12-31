import { createHmac, randomInt } from 'node:crypto';
import { isIP } from 'node:net';

// Integrações, terceira rodada, sem rede nem banco (backlog 281, 283, 288 e 289). Testado em integracoes3.test.ts.

// --- 281: e-mail no processo --------------------------------------------------------------------

const ALFABETO = 'abcdefghijkmnpqrstuvwxyz23456789';
export const novoCodigoEmail = () => Array.from({ length: 6 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');

/**
 * Códigos de processo citados no e-mail: no endereço ("caixa+p-abc123@dominio") ou no assunto
 * ("[P-ABC123]"). Sem repetir; minúsculas.
 */
export function codigosDoEmail(enderecos: string[], assunto: string): string[] {
  const achados = [
    ...enderecos.flatMap((e) => [...e.toLowerCase().matchAll(/\+p-?([a-z2-9]{6})@/g)].map((m) => m[1]!)),
    ...[...assunto.matchAll(/\[\s*p-([a-z2-9]{6})\s*\]/gi)].map((m) => m[1]!.toLowerCase()),
  ];
  return [...new Set(achados)];
}

/** Endereço do processo a partir do e-mail da caixa: "nome+p-código@domínio". */
export function enderecoDoProcesso(caixa: string, codigo: string): string | null {
  const m = /^([^@+\s]+)(?:\+[^@]*)?@([^@\s]+)$/.exec(caixa.trim().toLowerCase());
  return m ? `${m[1]}+p-${codigo}@${m[2]}` : null;
}

// --- 283: webhooks -----------------------------------------------------------------------------

export const EVENTOS = {
  'intimacao.nova': 'Intimação nova na caixa',
  'prazo.vencendo': 'Prazo vencendo (3 dias antes, 1 dia antes e no dia)',
  'pagamento.recebido': 'Pagamento recebido (receita baixada)',
  'ping': 'Teste de conexão',
} as const;

/** Assinatura do corpo, no cabeçalho X-SciAdv-Assinatura: "sha256=" + HMAC-SHA256(segredo, corpo). */
export const assinarWebhook = (segredo: string, corpo: string) => `sha256=${createHmac('sha256', segredo).update(corpo).digest('hex')}`;

/** Quando tentar de novo depois de uma falha (6 tentativas ao todo; depois, desiste). */
export function proximaTentativa(tentativas: number, agora = Date.now()): Date | null {
  const minutos = [1, 5, 30, 120, 360][tentativas - 1];
  return minutos === undefined ? null : new Date(agora + minutos * 60_000);
}

/** Endereço privado (rede interna, o próprio computador): o webhook não pode mirar nele. */
export function ipPrivado(ip: string): boolean {
  if (isIP(ip) === 6) {
    const x = ip.toLowerCase();
    if (x === '::1' || x === '::' || x.startsWith('fc') || x.startsWith('fd') || /^fe[89ab]/.test(x)) return true;
    const v4 = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x)?.[1];
    if (v4) return ipPrivado(v4);
    // O new URL() escreve [::ffff:127.0.0.1] como ::ffff:7f00:1: sem isto, o localhost passava.
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
    if (hex) {
      const [alto, baixo] = [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16)];
      return ipPrivado(`${alto >> 8}.${alto & 255}.${baixo >> 8}.${baixo & 255}`);
    }
    return false;
  }
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Horário dos Correios vem em Brasília sem fuso: põe o -03:00 só quando falta. */
export function comFusoBrasilia(v: string): string {
  return /([zZ]|[+-]\d{2}:?\d{2})$/.test(v) || !/T\d{2}:\d{2}/.test(v) ? v : `${v}-03:00`;
}

// --- 288: Correios --------------------------------------------------------------------------------

/** Código de objeto dos Correios (AA123456789BR), com o dígito verificador conferido. */
export function codigoObjetoValido(codigo: string): boolean {
  const c = codigo.trim().toUpperCase();
  const m = /^[A-Z]{2}(\d{8})(\d)[A-Z]{2}$/.exec(c);
  if (!m) return false;
  const pesos = [8, 6, 4, 2, 3, 5, 9, 7];
  const soma = [...m[1]!].reduce((s, d, i) => s + Number(d) * pesos[i]!, 0);
  const resto = soma % 11;
  const dv = resto === 0 ? 5 : resto === 1 ? 0 : 11 - resto;
  return dv === Number(m[2]);
}

export const entregue = (descricao: string) => /objeto entregue|entregue ao destinat/i.test(descricao);

// --- 289: telefonia -----------------------------------------------------------------------------

/** Telefone para comparar: só dígitos, sem o 55 do Brasil e sem o 0 da operadora. */
export function telefoneComparavel(t: string): string {
  let d = t.replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length > 11 && d.startsWith('0')) d = d.slice(d.length - 11);
  return d.slice(-11);
}
