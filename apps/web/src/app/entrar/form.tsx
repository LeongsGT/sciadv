'use client';

import { useActionState } from 'react';
import { entrar } from '@/app/acoes';
import { BotaoEnviar, campo, Mensagem, rotuloCampo } from '@/components/formularios';

export function EntrarForm() {
  const [estado, acao] = useActionState(entrar, null);
  return (
    <form action={acao} className="flex flex-col gap-3">
      <div>
        <label className={rotuloCampo} htmlFor="email">E-mail</label>
        <input id="email" name="email" type="email" autoComplete="username" required autoFocus className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="senha">Senha</label>
        <input id="senha" name="senha" type="password" autoComplete="current-password" required className={campo} />
      </div>
      <Mensagem estado={estado} />
      <BotaoEnviar rotulo="Entrar" pendente="Entrando…" />
    </form>
  );
}

