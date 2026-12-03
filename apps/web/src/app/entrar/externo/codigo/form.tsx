'use client';

import { confirmarCodigoExterno } from '@/app/acoes';
import { BotaoEnviar, campo, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';

export function CodigoForm() {
  const { ref, estado, ocupado, aoEnviar } = useEnvio(confirmarCodigoExterno);
  return (
    <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3">
      <div>
        <label className={rotuloCampo} htmlFor="codigo">Código do aplicativo autenticador</label>
        <input id="codigo" name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7}
               required autoFocus placeholder="000000" className={`${campo} text-center font-mono text-lg tracking-[0.3em]`} />
        <p className="mt-1 text-xs text-texto-suave">Sua conta tem a verificação em duas etapas ligada: digite os 6 números do SciAdv no aplicativo autenticador.</p>
      </div>
      <Mensagem estado={estado} />
      <BotaoEnviar rotulo="Confirmar" pendente="Entrando…" ocupado={ocupado} />
      <a href="/entrar" className="text-center text-xs text-texto-suave hover:underline">Voltar</a>
    </form>
  );
}
