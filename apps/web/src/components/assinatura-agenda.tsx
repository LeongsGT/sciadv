'use client';

import { useState, useTransition } from 'react';
import { desligarAssinaturaAgenda, gerarAssinaturaAgenda } from '@/app/acoes';

/**
 * Link pessoal da agenda em iCal (backlog 71): o Outlook, o Calendário da Apple ou o Thunderbird
 * assinam e passam a mostrar os compromissos e prazos fatais da pessoa (só leitura).
 */
export function AssinaturaAgenda({ ativa }: { ativa: boolean }) {
  const [url, setUrl] = useState('');
  const [msg, setMsg] = useState('');
  const [pendente, iniciar] = useTransition();
  const gerar = () => iniciar(async () => {
    const r = await gerarAssinaturaAgenda();
    if (r?.token) { setUrl(`${window.location.origin}/ical/${r.token}.ics`); setMsg(''); } else setMsg(r?.erro ?? '');
  });
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-texto-suave">
        Veja seus compromissos e prazos fatais no Outlook do computador (Arquivo → Configurações de Conta → Calendários da Internet → Novo),
        no Calendário da Apple ou no Thunderbird. Atualiza a cada 30 minutos; as alterações continuam sendo feitas no SciAdv.
      </p>
      {url ? (
        <div className="flex flex-col gap-2">
          <p>Copie o endereço abaixo e cole no programa de agenda. Ele só aparece agora: guarde-o como uma senha.</p>
          <div className="flex gap-2">
            <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Endereço da agenda" className="min-w-0 flex-1 rounded-md border border-borda bg-fundo px-2 py-1.5 font-mono text-xs" />
            <button type="button" onClick={() => navigator.clipboard?.writeText(url).then(() => setMsg('Copiado.'))} className="rounded-md border border-borda px-3 py-1.5 text-xs hover:bg-fundo">Copiar</button>
          </div>
        </div>
      ) : (
        <p>{ativa ? 'Você já tem um link ativo. Gerar outro desliga o anterior.' : 'Nenhum link ativo.'}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={pendente} onClick={gerar} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
          {ativa || url ? 'Gerar novo link' : 'Gerar link da minha agenda'}
        </button>
        {(ativa || url) && (
          <button type="button" disabled={pendente} onClick={() => iniciar(async () => { const r = await desligarAssinaturaAgenda(); setUrl(''); setMsg(r?.ok ?? r?.erro ?? ''); })}
                  className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo disabled:opacity-60">Desligar link</button>
        )}
        {msg && <span role="status" className="text-xs text-texto-suave">{msg}</span>}
      </div>
      <p className="text-xs text-texto-suave">
        O Google Agenda busca o link pela internet; com o SciAdv instalado só no escritório, ele não alcança o endereço. Use o Outlook do computador ou o celular na rede do escritório.
      </p>
    </div>
  );
}
