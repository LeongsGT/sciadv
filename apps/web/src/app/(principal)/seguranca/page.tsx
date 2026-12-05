import type { Metadata } from "next";
import { Suspense } from "react";
import { encerrarSessao, encerrarSessoes, removerChave, salvarMeuWhatsapp, trocarMinhaSenha } from "@/app/acoes";
import { CadastrarChave } from "@/components/chave-seguranca";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { DoisFatores } from "@/components/seguranca";
import { CodigosRecuperacao } from "@/components/seguranca3";
import { OpcaoCelularOffline } from "@/components/celular-offline";
import { api, ErroApi, type ChaveSeguranca, type Eu, type PoliticaSeguranca, type SessaoAparelho } from "@/lib/api";
import { dataBr, dataLocal, hora, papel } from "@/lib/formato";

const quando = (iso: string) => `${dataBr(dataLocal(iso))} às ${hora(iso)}`;
const MEIO: Record<string, string> = { senha: "senha", google: "Google", microsoft: "Microsoft", convite: "convite", primeiro_acesso: "primeiro acesso", renovada: "renovada" };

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
  let eu: Eu, politica: PoliticaSeguranca, sessoes: { atual: string | null; sessoes: SessaoAparelho[] }, chaves: ChaveSeguranca[], codigos: { restantes: number };
  try {
    [eu, politica, sessoes, chaves, codigos] = await Promise.all([api.eu(), api.politica(), api.minhasSessoes(), api.minhasChaves(), api.codigosRecuperacao()]);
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

      <Secao titulo="Celular sem internet">
        <div className="px-4 py-3">
          <OpcaoCelularOffline />
        </div>
      </Secao>

      <Secao titulo="Códigos de recuperação">
        <div className="px-4 py-3">
          <CodigosRecuperacao restantes={codigos.restantes} podeGerar={eu.totpAtivo || chaves.length > 0} />
        </div>
      </Secao>

      <Secao titulo="Chaves de segurança" contagem={chaves.length}>
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="text-texto-suave">
            Uma chave física (YubiKey, por exemplo), a digital do notebook ou o celular confirmam o login no lugar do código do aplicativo.
            É o segundo fator mais seguro: não dá para ser enganado por um site falso. Funciona no app do SciAdv, em localhost ou no
            domínio do escritório com https.
          </p>
          {chaves.length > 0 && (
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {chaves.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>{k.nome} <span className="text-xs text-texto-suave">· cadastrada em {dataBr(dataLocal(k.criada_em))}{k.ultimo_uso_em ? ` · usada ${quando(k.ultimo_uso_em)}` : " · ainda não usada"}</span></span>
                  <FormAcao acao={removerChave} rotulo="Remover" variante="perigo" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={k.id} />
                  </FormAcao>
                </li>
              ))}
            </ul>
          )}
          <CadastrarChave />
        </div>
      </Secao>

      <Secao titulo="WhatsApp para alertas críticos">
        <FormAcao acao={salvarMeuWhatsapp} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-3 px-4 py-3">
          <div>
            <label className={rotuloCampo} htmlFor="meu-zap">Seu WhatsApp (em branco remove)</label>
            <input id="meu-zap" name="whatsapp" inputMode="tel" defaultValue={eu.whatsapp ? `(${eu.whatsapp.slice(2, 4)}) ${eu.whatsapp.slice(4)}` : ""} placeholder="(31) 99999-0000" className={campo} />
          </div>
          <p className="text-xs text-texto-suave">Prazo fatal, escalonamento e plantão chegam também por WhatsApp, se o escritório ligou.</p>
        </FormAcao>
      </Secao>

      <Secao titulo="Aparelhos conectados" contagem={sessoes.sessoes.length}>
        <ul className="divide-y divide-borda text-sm">
          {sessoes.sessoes.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <span>
                <strong className="font-medium">{s.navegador ?? "Navegador"} no {s.sistema ?? "sistema desconhecido"}</strong>
                {s.id === sessoes.atual && <span className="ml-2 rounded bg-destaque/15 px-1.5 py-0.5 text-[11px] text-destaque">este aparelho</span>}
                <span className="block text-xs text-texto-suave">
                  Entrou {quando(s.criada_em)} por {MEIO[s.meio] ?? s.meio}{s.externo ? ", de fora do escritório" : ""}{s.ip ? ` · ${s.ip}` : ""} · último uso {quando(s.ultimo_uso_em)}
                </span>
              </span>
              {s.id !== sessoes.atual && (
                <FormAcao acao={encerrarSessao} rotulo="Encerrar" variante="secundario" className="flex items-center gap-2">
                  <input type="hidden" name="id" value={s.id} />
                </FormAcao>
              )}
            </li>
          ))}
        </ul>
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
