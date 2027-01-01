'use client';

import Link from 'next/link';
import { aceitarConvite, criarEscritorio, pedirAcesso } from '@/app/acoes';
import { BotaoEnviar, campo, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';

function Campo({ id, rotulo, ...resto }: { id: string; rotulo: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label className={rotuloCampo} htmlFor={id}>{rotulo}</label>
      <input id={id} name={id} className={campo} {...resto} />
    </div>
  );
}

/** Primeiro acesso: cria o escritório de verdade e a conta do sócio administrador. */
export function FormComecar({ demonstracaoAtiva }: { demonstracaoAtiva: boolean }) {
  const { ref, estado, ocupado, aoEnviar } = useEnvio(criarEscritorio);
  return (
    <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3">
      <Campo id="escritorio" rotulo="Nome do escritório *" required placeholder="Ex.: Silva & Souza Advocacia" autoFocus />
      <Campo id="cnpj" rotulo="CNPJ (opcional)" inputMode="numeric" placeholder="00.000.000/0000-00" />
      <hr className="border-borda" />
      <p className="text-xs text-texto-suave">Sua conta, como sócio(a) administrador(a):</p>
      <Campo id="nome" rotulo="Seu nome *" required autoComplete="name" />
      <Campo id="email" rotulo="Seu e-mail *" type="email" required autoComplete="username" />
      <Campo id="senha" rotulo="Senha (mínimo 8 caracteres) *" type="password" required minLength={8} autoComplete="new-password" />
      <Campo id="confirmacao" rotulo="Confirme a senha *" type="password" required minLength={8} autoComplete="new-password" />
      {demonstracaoAtiva && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="desativarDemonstracao" defaultChecked className="mt-1" />
          <span>Desligar as contas de demonstração <span className="text-texto-suave">(recomendado: a senha delas é pública)</span></span>
        </label>
      )}
      <Mensagem estado={estado} />
      <BotaoEnviar rotulo="Criar o escritório" pendente="Criando…" ocupado={ocupado} />
      <Link href="/entrar" className="text-center text-sm text-texto-suave hover:underline">Voltar para a entrada</Link>
    </form>
  );
}

/** Quem recebeu convite: e-mail + código + senha nova. */
export function FormConvite() {
  const { ref, estado, ocupado, aoEnviar } = useEnvio(aceitarConvite);
  return (
    <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3">
      <Campo id="email" rotulo="Seu e-mail (o que o sócio cadastrou) *" type="email" required autoComplete="username" autoFocus />
      <Campo id="codigo" rotulo="Código do convite *" required placeholder="ABCD-EFGH" autoComplete="one-time-code" className={`${campo} font-mono uppercase tracking-widest`} />
      <Campo id="senha" rotulo="Crie sua senha (mínimo 8 caracteres) *" type="password" required minLength={8} autoComplete="new-password" />
      <Campo id="confirmacao" rotulo="Confirme a senha *" type="password" required minLength={8} autoComplete="new-password" />
      <Mensagem estado={estado} />
      <BotaoEnviar rotulo="Entrar no SciAdv" pendente="Entrando…" ocupado={ocupado} />
      <Link href="/entrar" className="text-center text-sm text-texto-suave hover:underline">Já tenho senha</Link>
    </form>
  );
}

/** Criar conta pela tela de entrada: nome, e-mail e senha; a conta espera a aprovação do sócio. */
export function FormCriarConta() {
  const { ref, estado, ocupado, aoEnviar } = useEnvio(pedirAcesso);
  if (estado?.ok) {
    return (
      <div role="status" className="flex flex-col items-center gap-3 text-center">
        <span aria-hidden className="flex h-11 w-11 items-center justify-center rounded-full bg-ok/15 text-ok">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
        </span>
        <p className="text-sm font-medium">Pedido enviado</p>
        <p className="text-sm text-texto-suave">{estado.ok}</p>
        <Link href="/entrar" className="mt-1 text-sm font-medium text-destaque hover:underline">Voltar para a entrada</Link>
      </div>
    );
  }
  return (
    <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3">
      <Campo id="nome" rotulo="Seu nome completo *" required maxLength={200} autoComplete="name" autoFocus />
      <Campo id="email" rotulo="Seu e-mail *" type="email" required maxLength={200} autoComplete="username" />
      <Campo id="senha" rotulo="Crie sua senha (mínimo 8 caracteres) *" type="password" required minLength={8} autoComplete="new-password" />
      <Campo id="confirmacao" rotulo="Confirme a senha *" type="password" required minLength={8} autoComplete="new-password" />
      <Mensagem estado={estado} />
      <BotaoEnviar rotulo="Pedir acesso" pendente="Enviando…" ocupado={ocupado} />
      <Link href="/entrar" className="text-center text-sm text-texto-suave hover:underline">Já tenho conta</Link>
    </form>
  );
}
