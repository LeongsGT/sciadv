/**
 * Executa as consultas uma após a outra. Uma conexão do Postgres atende uma consulta por vez;
 * disparar várias em paralelo no mesmo cliente é obsoleto no pg e será removido no pg 9.
 */
export async function emSequencia<T extends readonly (() => Promise<unknown>)[]>(
  tarefas: [...T],
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const resultados: unknown[] = [];
  for (const tarefa of tarefas) resultados.push(await tarefa());
  return resultados as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
}
