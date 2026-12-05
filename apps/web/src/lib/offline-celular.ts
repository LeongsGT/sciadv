// Celular sem internet (backlog 291): o pacote do dia (prazos, agenda e tarefas) fica no aparelho,
// cifrado com AES-GCM por uma chave criada no próprio celular e que não pode ser exportada (fica no
// IndexedDB do navegador). Vale por 3 dias; desligar a opção ou sair apaga tudo. A página
// /offline.html lê o mesmo banco. As funções de cifra são testadas em offline-celular.test.ts.

export const BANCO = 'sciadv-offline';
export const VALIDADE_MS = 3 * 86_400_000;
export const OPCAO = 'sciadv-celular-offline';

export async function novaChave(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function cifrar(chave: CryptoKey, dados: unknown): Promise<{ iv: Uint8Array; cifrado: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, new TextEncoder().encode(JSON.stringify(dados)));
  return { iv, cifrado };
}

export async function decifrar<T>(chave: CryptoKey, c: { iv: Uint8Array; cifrado: ArrayBuffer }): Promise<T> {
  const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: c.iv as BufferSource }, chave, c.cifrado);
  return JSON.parse(new TextDecoder().decode(claro)) as T;
}

export const vencido = (guardadoEm: number, agora = Date.now()) => agora - guardadoEm > VALIDADE_MS;

// --- IndexedDB -----------------------------------------------------------------------------------

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, falha) => {
    const r = indexedDB.open(BANCO, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('dados'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => falha(r.error);
  });
}

async function op<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  return new Promise((ok, falha) => {
    const t = db.transaction('dados', modo);
    const r = fn(t.objectStore('dados'));
    t.oncomplete = () => { db.close(); ok(r.result); };
    t.onerror = () => { db.close(); falha(t.error); };
  });
}

const ler = <T>(k: string) => op<T | undefined>('readonly', (s) => s.get(k) as IDBRequest<T | undefined>);
const gravar = (k: string, v: unknown) => op('readwrite', (s) => s.put(v, k));

/** Só o dia da pessoa: a lista de clientes do pacote do desktop não vai para o celular. */
export function doCelular(pacote: Record<string, unknown>) {
  return { hoje: pacote.hoje, usuario: pacote.usuario, escritorio: pacote.escritorio, prazos: pacote.prazos, eventos: pacote.eventos, tarefas: pacote.tarefas };
}

/** Guarda o pacote cifrado; cria a chave na primeira vez. */
export async function atualizarPacote(pacote: Record<string, unknown>): Promise<void> {
  let chave = await ler<CryptoKey>('chave');
  if (!chave) { chave = await novaChave(); await gravar('chave', chave); }
  await gravar('pacote', { ...(await cifrar(chave, doCelular(pacote))), em: Date.now() });
}

export type Anotada = { id: string; tipo: 'tarefa'; titulo: string; data: string | null; criadoEm: string };

/** Tarefas anotadas sem internet (pela /offline.html), para mandar quando a conexão voltar. */
export async function fila(): Promise<Anotada[]> {
  return (await ler<Anotada[]>('fila')) ?? [];
}

export async function limparFila(ids: string[]): Promise<void> {
  await gravar('fila', (await fila()).filter((x) => !ids.includes(x.id)));
}

/** Apaga tudo (desligar a opção ou sair da conta). */
export async function apagarTudo(): Promise<void> {
  localStorage.removeItem(OPCAO);
  await new Promise<void>((ok) => { const r = indexedDB.deleteDatabase(BANCO); r.onsuccess = r.onerror = r.onblocked = () => ok(); });
}
