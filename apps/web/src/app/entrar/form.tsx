'use client';

import { entrar } from '@/app/acoes';
import { BotaoEnviar, campo, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';

export function EntrarForm() {
  // Senha errada não apaga o e-mail digitado (sem o reset automático do <form action>).
  const { ref, estado, ocupado, aoEnviar } = useEnvio(entrar);
  const pedeCodigo = !!estado?.precisaCodigo;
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
      {pedeCodigo && (
        <div>
          <label className={rotuloCampo} htmlFor="codigo">Código do aplicativo autenticador</label>
          <input id="codigo" name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7}
                 required autoFocus placeholder="000000" className={`${campo} text-center font-mono text-lg tracking-[0.3em]`} />
          <p className="mt-1 text-xs text-texto-suave">Abra o Google Authenticator, Microsoft Authenticator ou similar e digite os 6 números do SciAdv.</p>
        </div>
      )}
      <Mensagem estado={estado?.precisaCodigo && !estado.erro ? null : estado} />
      <BotaoEnviar rotulo={pedeCodigo ? 'Confirmar' : 'Entrar'} pendente="Entrando…" ocupado={ocupado} />
      {pedeCodigo && (
        <button type="button" onClick={() => window.location.reload()} className="text-xs text-texto-suave hover:underline">
          Voltar e entrar com outra conta
        </button>
      )}
    </form>
  );
}
