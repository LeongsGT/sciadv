// Regras da caixa de intimações (backlog 146), sem dependências: usadas pela API e pelos testes.

const CNJ = /\b(\d{7})-?(\d{2})\.?(\d{4})\.?(\d)\.?(\d{2})\.?(\d{4})\b/g;

/** O remetente está na lista (endereço exato ou domínio, com ou sem @)? */
export function remetenteAceito(de: string, lista: string[]): boolean {
  const e = de.trim().toLowerCase();
  return lista.some((r) => {
    const x = r.trim().toLowerCase();
    if (!x) return false;
    if (x.includes('@') && !x.startsWith('@')) return e === x;
    const dominio = x.replace(/^@/, '');
    return e.endsWith(`@${dominio}`) || e.endsWith(`.${dominio}`);
  });
}

/** Números CNJ (20 dígitos) citados no texto, sem repetir. */
export function numerosCnj(t: string): string[] {
  return [...new Set([...t.matchAll(CNJ)].map((m) => m.slice(1).join('')))];
}
