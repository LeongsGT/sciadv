'use client';

import { useActionState } from 'react';
import { perguntarAoAcervo } from '@/app/acoes';
import { campo } from '@/lib/estilos';

/** Pergunta em linguagem natural sobre os documentos do escritório (backlog 166). */
export function PerguntaAcervo({ processoId }: { processoId?: string }) {
  const [estado, perguntar, ocupado] = useActionState(perguntarAoAcervo, null);
  const r = estado?.resposta;
  return (
    <div className="flex flex-col gap-3">
      <form action={perguntar} className="flex flex-col gap-2 sm:flex-row">
        {processoId && <input type="hidden" name="processoId" value={processoId} />}
        <label htmlFor="pergunta-acervo" className="sr-only">Pergunta sobre os documentos</label>
        <input id="pergunta-acervo" name="pergunta" required maxLength={1000} defaultValue={estado?.pergunta}
               placeholder='Ex.: quais contratos têm multa acima de 10%?' className={campo} />
        <button disabled={ocupado} className="shrink-0 rounded-md border border-borda px-4 py-2 text-sm hover:bg-fundo disabled:opacity-50">
          {ocupado ? 'Lendo os documentos…' : 'Perguntar à IA'}
        </button>
      </form>
      {estado?.erro && <p role="alert" className="text-sm text-critico">{estado.erro}</p>}
      {r && (
        <div role="status" className="rounded-md border border-borda bg-fundo px-3 py-2 text-sm">
          <p className="whitespace-pre-wrap">{r.resposta}</p>
          {r.documentos.length > 0 && (
            <>
              <p className="mt-3 text-xs font-medium text-texto-suave">Documentos lidos pela IA (os citados em destaque):</p>
              <ol className="mt-1 flex flex-col gap-0.5 text-xs">
                {r.documentos.map((d) => (
                  <li key={d.id} className={r.citados.includes(d.n) ? 'font-medium' : 'text-texto-suave'}>
                    [{d.n}] <a href={`/documento/${d.id}`} className="text-destaque hover:underline">{d.nome}</a>
                    {d.numero_cnj ? ` · ${d.numero_cnj}` : ''}{d.pessoa ? ` · ${d.pessoa}` : ''}
                  </li>
                ))}
              </ol>
            </>
          )}
          <p className="mt-2 text-xs text-texto-suave">A IA lê só os documentos que têm as palavras da pergunta, e às vezes só o começo deles. Confira nos documentos.</p>
        </div>
      )}
    </div>
  );
}
