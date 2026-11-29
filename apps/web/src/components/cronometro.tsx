'use client';

import { useEffect, useState, useTransition } from 'react';
import { iniciarCronometro, pararCronometro } from '@/app/acoes';

/** Liga o cronômetro numa tarefa ou num processo (backlog 65). */
export function BotaoCronometro({ tarefaId, processoId, rotulo = 'Cronometrar' }: { tarefaId?: string; processoId?: string; rotulo?: string }) {
  const [pendente, iniciar] = useTransition();
  const [msg, setMsg] = useState('');
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pendente} title="Ligar o cronômetro (horas vão para o timesheet)"
              onClick={(e) => {
                e.stopPropagation();
                const fd = new FormData();
                if (tarefaId) fd.set('tarefaId', tarefaId);
                if (processoId) fd.set('processoId', processoId);
                iniciar(async () => {
                  const r = await iniciarCronometro(null, fd);
                  setMsg(r?.erro ?? '');
                });
              }}
              className="rounded border border-borda px-1.5 py-0.5 text-[11px] hover:bg-superficie disabled:opacity-50">
        ▶ {rotulo}
      </button>
      {msg && <span role="alert" className="text-[11px] text-critico">{msg}</span>}
    </span>
  );
}

const relogio = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/** Cronômetro rodando, sempre à vista na barra lateral, com o botão de parar. */
export function CronometroAtivo({ iniciadoEm, rotulo }: { iniciadoEm: string; rotulo: string }) {
  const [agora, setAgora] = useState(() => Date.now());
  const [pendente, iniciar] = useTransition();
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="mx-3 mb-2 flex items-center gap-2 rounded-md border border-destaque/50 bg-fundo px-2.5 py-1.5" role="timer" aria-label="Cronômetro ligado">
      <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-critico" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-mono text-sm">{relogio(agora - Date.parse(iniciadoEm))}</p>
        <p className="truncate text-[11px] text-texto-suave" title={rotulo}>{rotulo}</p>
      </div>
      <button type="button" disabled={pendente} onClick={() => iniciar(async () => { await pararCronometro(); })}
              className="rounded border border-borda px-2 py-1 text-xs hover:bg-superficie disabled:opacity-50">
        Parar
      </button>
    </div>
  );
}
