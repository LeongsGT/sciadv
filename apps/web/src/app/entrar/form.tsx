'use client';

import { useRef, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { entrar } from '@/app/acoes';
import { BotaoEnviar, campo, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';

export function EntrarForm() {
  // Senha errada não apaga o e-mail digitado (sem o reset automático do <form action>).
  const { ref, estado, ocupado, aoEnviar } = useEnvio(entrar);
  const assercao = useRef<HTMLInputElement>(null);
  const [erroChave, setErroChave] = useState('');
  const pedeCodigo = !!estado?.precisaCodigo;
  const temCodigo = estado?.temCodigo !== false;
  const opcoes = estado?.opcoesChave;

  // Chave de segurança (passkey): o navegador pede o toque ou a digital e devolve a assinatura.
  async function usarChave() {
    setErroChave('');
    try {
      const r = await startAuthentication({ optionsJSON: opcoes as Parameters<typeof startAuthentication>[0]['optionsJSON'] });
      assercao.current!.value = JSON.stringify(r);
      ref.current?.requestSubmit();
    } catch (e) {
      setErroChave((e as Error).name === 'NotAllowedError' ? 'A chave não foi usada (cancelado ou tempo esgotado). Tente de novo.' : `A chave de segurança não respondeu: ${(e as Error).message}`);
    }
  }

  return (
    <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3">
      <div className={pedeCodigo ? 'hidden' : ''}>
        <label className={rotuloCampo} htmlFor="email">E-mail</label>
        <input id="email" name="email" type="email" autoComplete="username" required autoFocus className={campo} />
      </div>
      <div className={pedeCodigo ? 'hidden' : ''}>
        <label className={rotuloCampo} htmlFor="senha">Senha</label>
        <input id="senha" name="senha" type="password" autoComplete="current-password" required className={campo} />
      </div>
      <input ref={assercao} type="hidden" name="assercao" defaultValue="" />
      <input type="hidden" name="temCodigo" value={temCodigo ? 'sim' : 'nao'} />
      {pedeCodigo && opcoes && (
        <div className="flex flex-col gap-2 rounded-md border border-borda p-3">
          <p className="text-sm">Confirme com a sua <strong>chave de segurança</strong> (chave USB, digital ou o celular).</p>
          <button type="button" onClick={usarChave} disabled={ocupado} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
            Usar chave de segurança
          </button>
          {erroChave && <p role="alert" className="text-sm text-critico">{erroChave}</p>}
        </div>
      )}
      {pedeCodigo && temCodigo && (
        <div>
          <label className={rotuloCampo} htmlFor="codigo">{opcoes ? 'Ou o código do aplicativo autenticador' : 'Código do aplicativo autenticador'}</label>
          <input id="codigo" name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7}
                 required={!opcoes} autoFocus={!opcoes} placeholder="000000" className={`${campo} text-center font-mono text-lg tracking-[0.3em]`} />
          <p className="mt-1 text-xs text-texto-suave">Abra o Google Authenticator, Microsoft Authenticator ou similar e digite os 6 números do SciAdv.</p>
        </div>
      )}
      <Mensagem estado={estado?.precisaCodigo && !estado.erro ? null : estado} />
      {(!pedeCodigo || temCodigo) && <BotaoEnviar rotulo={pedeCodigo ? 'Confirmar' : 'Entrar'} pendente="Entrando…" ocupado={ocupado} />}
      {pedeCodigo && (
        <button type="button" onClick={() => window.location.reload()} className="text-xs text-texto-suave hover:underline">
          Voltar e entrar com outra conta
        </button>
      )}
    </form>
  );
}
