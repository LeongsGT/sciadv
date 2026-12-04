'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { trocarResponsavelPrazo } from '@/app/acoes';
import type { PainelPrazos } from '@/lib/api';

const br = (d: string) => d.split('-').reverse().join('/');

/**
 * Painel de prazos por pessoa (backlog 145): uma coluna por pessoa, com a carga da semana. A gestão
 * arrasta o cartão para outra coluna para redistribuir; pelo teclado, escolhe a pessoa na lista do cartão.
 */
export function PainelPrazosPessoas({ dados, gestor }: { dados: PainelPrazos; gestor: boolean }) {
  const [msg, setMsg] = useState<{ ok?: string; erro?: string }>({});
  const [sobre, setSobre] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  const mover = (id: string, para: string) => {
    const p = dados.prazos.find((x) => x.id === id);
    if (!p || p.responsavel_id === para) return;
    iniciar(async () => setMsg(await trocarResponsavelPrazo(id, para)));
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-texto-suave">
        Prazos em aberto que vencem nos próximos {dados.dias} dias (e os vencidos), por responsável.
        {gestor ? ' Arraste um cartão para outra pessoa para passar o prazo; ela é avisada.' : ''}
      </p>
      <p role="status" aria-live="polite" className={`min-h-5 text-sm ${msg.erro ? 'text-critico' : 'text-ok'}`}>{pendente ? 'Passando o prazo…' : msg.erro ?? msg.ok ?? ''}</p>
      <div className="relative flex gap-3 overflow-x-auto pb-2">
        {dados.pessoas.map((pessoa) => {
          const meus = dados.prazos.filter((p) => p.responsavel_id === pessoa.id);
          const carga = pessoa.semana >= 8 ? 'text-critico' : pessoa.semana >= 5 ? 'text-atencao' : 'text-texto-suave';
          return (
            <section key={pessoa.id} aria-label={`Prazos de ${pessoa.nome}`}
                     onDragOver={gestor ? (e) => { e.preventDefault(); setSobre(pessoa.id); } : undefined}
                     onDragLeave={gestor ? () => setSobre((s) => (s === pessoa.id ? null : s)) : undefined}
                     onDrop={gestor ? (e) => { e.preventDefault(); setSobre(null); mover(e.dataTransfer.getData('text/plain'), pessoa.id); } : undefined}
                     className={`flex w-64 shrink-0 flex-col rounded-lg border bg-superficie ${sobre === pessoa.id ? 'border-destaque' : 'border-borda'}`}>
              <header className="border-b border-borda px-3 py-2">
                <h3 className="text-sm font-semibold">{pessoa.nome}</h3>
                <p className={`text-xs ${carga}`}>{pessoa.semana} prazo(s) nesta semana · {pessoa.tarefas} tarefa(s) abertas</p>
              </header>
              <ul className="flex min-h-24 flex-col gap-2 p-2">
                {meus.length === 0 && <li className="px-1 text-xs text-texto-suave">Sem prazos no período.</li>}
                {meus.map((p) => (
                  <li key={p.id} draggable={gestor} onDragStart={(e) => e.dataTransfer.setData('text/plain', p.id)}
                      className={`rounded-md border px-2 py-1.5 text-xs ${p.vencido ? 'border-critico/60 bg-critico-fundo' : 'border-borda bg-fundo'} ${gestor ? 'cursor-grab' : ''}`}>
                    <Link href={`/processos/${p.processo_id}`} className="font-medium hover:underline">{p.descricao}</Link>
                    <span className="block text-texto-suave">{p.numero_cnj}</span>
                    <span className={`block ${p.vencido ? 'font-medium text-critico' : ''}`}>fatal {br(p.data_vencimento)}{p.conferido ? '' : ' · sem conferência'}</span>
                    {gestor && (
                      <label className="mt-1 flex items-center gap-1">
                        <span className="sr-only">Passar {p.descricao} para</span>
                        <select value={p.responsavel_id} onChange={(e) => mover(p.id, e.target.value)} disabled={pendente}
                                className="w-full rounded border border-borda bg-superficie px-1 py-0.5 text-xs">
                          {dados.pessoas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                        </select>
                      </label>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
