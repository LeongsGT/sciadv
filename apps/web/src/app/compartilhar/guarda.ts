import 'server-only';
import { randomUUID } from 'node:crypto';

// Arquivos compartilhados do celular (backlog 295) esperando a escolha do processo: ficam só na
// memória do servidor web, por 30 minutos, e saem na primeira vez que são usados.
type Compartilhado = { usuario: string; arquivos: { nome: string; mime: string; base64: string }[]; texto: string | null; em: number };
const guarda = new Map<string, Compartilhado>();
const VALIDADE = 30 * 60_000;

function limpar() {
  for (const [k, v] of guarda) if (Date.now() - v.em > VALIDADE) guarda.delete(k);
}

export function guardarCompartilhado(c: Omit<Compartilhado, 'em'>): string {
  limpar();
  const id = randomUUID();
  guarda.set(id, { ...c, em: Date.now() });
  return id;
}

/** Só para a mesma sessão que compartilhou. */
export function verCompartilhado(id: string, sessao: string | undefined) {
  limpar();
  const c = guarda.get(id);
  return c && sessao && c.usuario === sessao.slice(-16) ? c : null;
}

export function pegarCompartilhado(id: string, sessao: string | undefined) {
  const c = verCompartilhado(id, sessao);
  if (c) guarda.delete(id);
  return c;
}
