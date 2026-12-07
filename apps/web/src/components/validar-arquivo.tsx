'use client';

import { useState, useTransition } from 'react';
import { conferirValidacaoPublica } from '@/app/acoes';

async function sha256DoArquivo(arquivo: File): Promise<string> {
  const buf = await arquivo.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Confere localmente o SHA-256 do PDF escolhido contra o código de validação (sem enviar o arquivo). */
export function ValidarArquivo({ codigo }: { codigo: string }) {
  const [resultado, setResultado] = useState<{ integro: boolean | null; revogado: boolean; erro?: string; nome?: string } | null>(null);
  const [ocupado, iniciar] = useTransition();

  function aoEscolher(e: React.ChangeEvent<HTMLInputElement>) {
    const arq = e.target.files?.[0];
    if (!arq) return;
    iniciar(async () => {
      try {
        const sha = await sha256DoArquivo(arq);
        const r = await conferirValidacaoPublica(codigo, sha);
        setResultado({ ...r, nome: arq.name });
      } catch {
        setResultado({ integro: null, revogado: false, erro: 'Não foi possível ler o arquivo selecionado.' });
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <label htmlFor="validar-pdf" className="mb-1 block text-xs font-medium text-texto-suave">
          Escolha o arquivo PDF que você recebeu para conferir se ele não foi alterado
        </label>
        <input id="validar-pdf" type="file" accept="application/pdf,.pdf" onChange={aoEscolher} disabled={ocupado} className="w-full text-sm" />
        <p className="mt-1 text-xs text-texto-suave">O cálculo do código criptográfico (SHA-256) é feito no seu navegador; o PDF não precisa sair do seu computador.</p>
      </div>
      {ocupado && <p role="status" className="text-sm text-texto-suave">Conferindo arquivo…</p>}
      {resultado?.erro && <p role="alert" className="rounded-md border border-critico bg-critico-fundo px-3 py-2 text-sm text-critico">{resultado.erro}</p>}
      {resultado && !resultado.erro && resultado.integro === true && (
        <p role="status" className="rounded-md border border-ok bg-superficie px-3 py-2 text-sm font-medium text-ok">
          Arquivo íntegro ({resultado.nome}): o PDF confere exatamente com o documento assinado.
          {resultado.revogado ? ' Atenção: este código de validação foi revogado pelo escritório.' : ''}
        </p>
      )}
      {resultado && !resultado.erro && resultado.integro === false && (
        <p role="alert" className="rounded-md border border-critico bg-critico-fundo px-3 py-2 text-sm font-medium text-critico">
          Arquivo alterado ou diferente ({resultado.nome}): este PDF não confere com o documento assinado registrado neste código.
        </p>
      )}
    </div>
  );
}
