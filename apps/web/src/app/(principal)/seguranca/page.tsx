import type { Metadata } from "next";
import { Suspense } from "react";
import { encerrarSessoes, trocarMinhaSenha } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { DoisFatores } from "@/components/seguranca";
import { api, ErroApi, type Eu, type PoliticaSeguranca } from "@/lib/api";
import { papel } from "@/lib/formato";

export const metadata: Metadata = { title: "Minha segurança" };

export default function MinhaSeguranca() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Minha segurança</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let eu: Eu, politica: PoliticaSeguranca;
  try {
    [eu, politica] = await Promise.all([api.eu(), api.politica()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const regra = `mínimo ${politica.senha_minima}${politica.senha_variada ? ", com letras e números" : ""}`;
  return (
    <>
      {(eu.senhaVencida || eu.precisa2fa) && (
        <div role="alert" className="rounded-lg border border-atencao bg-atencao-fundo px-4 py-3 text-sm text-atencao">
          <p className="font-medium">O escritório pede uma ação antes de continuar:</p>
          <ul className="mt-1 list-disc pl-5">
            {eu.senhaVencida && <li>Sua senha passou de {politica.senha_validade_dias} dias. Troque abaixo.</li>}
            {eu.precisa2fa && <li>A verificação em duas etapas é obrigatória neste escritório. Ligue abaixo.</li>}
          </ul>
        </div>
      )}

      <Secao titulo="Senha">
        <div className="px-4 py-3">
          <p className="mb-3 text-sm text-texto-suave">{eu.nome} · {eu.email} · {papel(eu.papel)}</p>
          <FormAcao acao={trocarMinhaSenha} rotulo="Trocar senha" limparAoSalvar className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={rotuloCampo} htmlFor="atual">Senha atual</label>
              <input id="atual" name="atual" type="password" autoComplete="current-password" required className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="nova">Nova senha ({regra})</label>
              <input id="nova" name="nova" type="password" autoComplete="new-password" minLength={politica.senha_minima} required className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="confirmacao">Repita a nova senha</label>
              <input id="confirmacao" name="confirmacao" type="password" autoComplete="new-password" minLength={politica.senha_minima} required className={campo} />
            </div>
          </FormAcao>
          <p className="mt-2 text-xs text-texto-suave">Trocar a senha encerra as sessões abertas em outros computadores.</p>
        </div>
      </Secao>

      <Secao titulo="Verificação em duas etapas">
        <div className="px-4 py-3">
          <DoisFatores ativo={eu.totpAtivo} />
        </div>
      </Secao>

      <Secao titulo="Sessões">
        <div className="px-4 py-3">
          <p className="mb-3 text-sm text-texto-suave">
            Esqueceu o SciAdv aberto em outro computador? Encerre as outras sessões: quem estiver lá precisa entrar de novo.
            {eu.inatividadeMinutos ? ` Pela política do escritório, a sessão também se encerra sozinha depois de ${eu.inatividadeMinutos} minutos sem uso.` : ""}
          </p>
          <FormAcao acao={encerrarSessoes} rotulo="Sair dos outros dispositivos" pendente="Encerrando…" variante="secundario">
            {null}
          </FormAcao>
        </div>
      </Secao>
    </>
  );
}
