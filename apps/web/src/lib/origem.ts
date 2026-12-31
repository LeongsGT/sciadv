// Pedido de dentro ou de fora do escritório (backlog 14). A API aplica a política do escritório
// (desligado, só com verificação em duas etapas, liberado) aos pedidos marcados como "de fora".
//
// 1. Porta de acesso externo do app de desktop (túnel do Tailscale ou do Cloudflare): ela sempre
//    marca x-sciadv-externo = 1, e o navegador não consegue tirar essa marca.
// 2. Na porta normal, o endereço usado: IP da rede local, "localhost" ou o nome do computador
//    contam como dentro; domínio (ex.: escritorio.ts.net) ou IP da internet/Tailscale, como fora.

const PRIVADO = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^::1$/, /^fe80:/i, /^f[cd][0-9a-f]{2}:/i, /^::ffff:(127\.|10\.|192\.168\.)/i];
export const ipPrivado = (ip: string) => PRIVADO.some((r) => r.test(ip.trim()));

export function acessoExterno(h: Headers): boolean {
  if (h.get('x-sciadv-externo') === '1') return true;
  // Cabeçalhos de proxy só podem empurrar o pedido para "de fora", nunca trazer para dentro: quem
  // pede consegue escrevê-los à mão (ex.: CF-Connecting-IP: 10.0.0.1), e o proxy de verdade só
  // acrescenta o IP real no fim do X-Forwarded-For, sem apagar o que veio antes. Por isso basta
  // um IP público em qualquer posição para contar como fora.
  const cf = h.get('cf-connecting-ip');
  if (cf && !ipPrivado(cf)) return true;
  const ips = (h.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (ips.some((ip) => !ipPrivado(ip))) return true;
  const bruto = (h.get('host') ?? '').toLowerCase();
  // IPv6 vem entre colchetes ([::1]:3000); só fora deles o ":porta" é a porta.
  const host = bruto.startsWith('[') ? bruto.slice(1, bruto.indexOf(']') > 0 ? bruto.indexOf(']') : undefined) : bruto.replace(/:\d+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return !ipPrivado(host);
  if (!host.includes('.')) return false; // nome do computador na rede (ex.: SERVIDOR)
  if (/\.(local|lan|home|internal|intranet|localdomain|home\.arpa)$/.test(host)) return false;
  return true;
}

/** Aparelho e IP de quem pediu, repassados à API (sessões por aparelho e aviso de login suspeito). */
export function aparelho(h: Headers): Record<string, string> {
  const r: Record<string, string> = {};
  const ua = h.get('user-agent');
  if (ua) r['x-sciadv-ua'] = ua.replace(/[^ -~]/g, '').slice(0, 300);
  const ip = h.get('cf-connecting-ip') ?? h.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (ip && /^[0-9a-fA-F:.]{2,45}$/.test(ip)) r['x-sciadv-ip'] = ip;
  return r;
}
