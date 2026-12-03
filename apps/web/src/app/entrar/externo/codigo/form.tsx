'use client';

import { useRef, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { confirmarCodigoExterno, opcoesChaveExterno } from '@/app/acoes';
import { BotaoEnviar, campo, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';

/** Segunda etapa depois do Google/Microsoft: código do aplicativo ou chave de segurança. */
export function CodigoForm({ codigo = true, chave = false }: { codigo?: boolean; chave?: boolean }) {
  const { ref, estado, ocupado, aoEnviar } = useEnvio(confirmarCodigoExterno);
  const assercao = useRef<HTMLInputElement>(null);
  const [erroChave, setErroChave] = useState('');

  async function usarChave() {
    setErroChave('');
    const r = await opcoesChaveExterno();
    if (!r.opcoes) return setErroChave(r.erro ?? 'Não foi possível usar a chave.');
    try {
      const resposta = await startAuthentication({ optionsJSON: r.opcoes as Parameters<typeof startAuthentication>[0]['optionsJSON'] });
      assercao.current!.value = JSON.stringify(resposta);
      ref.current?.requestSubmit();
    } catch (e) {
      setErroChave((e as Error).name === 'NotAllowedError' ? 'A chave não foi usada (cancelado ou tempo esgotado). Tente de novo.' : `A chave de segurança não respondeu: ${(e as Error).message}`);
    }
  }

  return (
    <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3">
      <input ref={assercao} type="hidden" name="assercao" defaultValue="" />
      {chave && (
        <div className="flex flex-col gap-2">
          <button type="button" onClick={usarChave} disabled={ocupado} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
            Usar chave de segurança
          </button>
          {erroChave && <p role="alert" className="text-sm text-critico">{erroChave}</p>}
        </div>
      )}
      {codigo && (
        <div>
          <label className={rotuloCampo} htmlFor="codigo">{chave ? 'Ou o código do aplicativo autenticador' : 'Código do aplicativo autenticador'}</label>
          <input id="codigo" name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7}
                 required={!chave} autoFocus={!chave} placeholder="000000" className={`${campo} text-center font-mono text-lg tracking-[0.3em]`} />
          <p className="mt-1 text-xs text-texto-suave">Sua conta tem a verificação em duas etapas ligada: digite os 6 números do SciAdv no aplicativo autenticador.</p>
        </div>
      )}
      <Mensagem estado={estado} />
      {codigo && <BotaoEnviar rotulo="Confirmar" pendente="Entrando…" ocupado={ocupado} />}
      <a href="/entrar" className="text-center text-xs text-texto-suave hover:underline">Voltar</a>
    </form>
  );
}
