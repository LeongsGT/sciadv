'use client';

import { entrar } from '@/app/acoes';
import { BotaoEnviar, campo, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';

export function EntrarForm() {
  // Senha errada não apaga o e-mail digitado (sem o reset automático do <form action>).
  const { ref, estado, ocupado, aoEnviar } = useEnvio(entrar);
  return (
    <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3">
      <div>
        <label className={rotuloCampo} htmlFor="email">E-mail</label>
        <input id="email" name="email" type="email" autoComplete="username" required autoFocus className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="senha">Senha</label>
        <input id="senha" name="senha" type="password" autoComplete="current-password" required className={campo} />
      </div>
      <Mensagem estado={estado} />
      <BotaoEnviar rotulo="Entrar" pendente="Entrando…" ocupado={ocupado} />
    </form>
  );
}

