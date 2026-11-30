'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { registrarErro } from '@/app/acoes';

/** Tela mostrada quando algo quebra; o erro vai para o registro do app (backlog 9). */
export function TelaErro({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    void registrarErro({
      mensagem: error.message || 'Erro sem mensagem', url: window.location.pathname, digest: error.digest,
      pilha: error.stack?.split('\n').slice(0, 8).join(' | '),
    });
  }, [error]);
  return (
    <div role="alert" className="mx-auto mt-16 flex max-w-lg flex-col gap-3 rounded-lg border border-borda bg-superficie p-6 text-sm">
      <h1 className="text-lg font-semibold">Algo deu errado nesta tela</h1>
      <p className="text-texto-suave">O erro foi anotado no registro do SciAdv. Tente de novo; se continuar, gere o pacote para o suporte em Sobre o SciAdv.</p>
      {error.digest && <p className="font-mono text-xs text-texto-suave">Referência: {error.digest}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={reset} className="rounded-md bg-destaque px-3 py-2 font-medium text-superficie">Tentar de novo</button>
        <Link href="/" className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Ir para Meu dia</Link>
      </div>
    </div>
  );
}
