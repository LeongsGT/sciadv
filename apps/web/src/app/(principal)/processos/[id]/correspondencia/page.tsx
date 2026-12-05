import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { apagarObjetoPostal, atualizarObjetoPostal, novoObjetoPostal } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "E-mail e Correios do processo" };

export default function CorrespondenciaPagina({ params }: PageProps<"/processos/[id]/correspondencia">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** Endereço de e-mail do processo (backlog 281) e rastreio dos Correios (288). */
async function Conteudo({ params }: { params: PageProps<"/processos/[id]/correspondencia">["params"] }) {
  const { id } = await params;
  let email, objetos;
  try {
    [email, objetos] = await Promise.all([api.emailDoProcesso(id), api.objetosPostais(id)]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← Processo</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">E-mail e Correios</h1>
      </div>
      <Secao titulo="E-mail do processo">
        <div className="flex flex-col gap-1 px-4 py-3 text-sm">
          {email.endereco ? (
            <p>Encaminhe ou copie para <span className="select-all rounded bg-fundo px-1.5 py-0.5 font-mono">{email.endereco}</span>: o e-mail e os anexos entram nos documentos deste processo.</p>
          ) : (
            <p className="text-texto-suave">Para ter um endereço, ligue a caixa de e-mail em Configurações › Comunicação (e a opção de e-mail no processo).</p>
          )}
          <p className="text-texto-suave">Ou ponha <span className="select-all font-mono">{email.assunto}</span> no assunto de um e-mail enviado para a caixa do escritório.</p>
        </div>
      </Secao>
      <Secao titulo="Cartas e AR dos Correios" contagem={objetos.length}>
        {objetos.length === 0 ? <Vazio texto="Nenhum objeto cadastrado." /> : (
          <ul className="divide-y divide-borda text-sm">
            {objetos.map((o) => (
              <li key={o.id} className="flex flex-col gap-1 px-4 py-3">
                <p><span className="font-mono">{o.codigo}</span> · {o.descricao}
                  <span className={`ml-2 text-xs ${o.entregue_em ? "text-ok" : "text-texto-suave"}`}>{o.situacao ?? (o.erro ? `erro: ${o.erro}` : "ainda não consultado")}</span></p>
                {o.eventos.length > 0 && (
                  <ol className="ml-4 list-disc text-xs text-texto-suave">
                    {o.eventos.slice(0, 5).map((e, i) => <li key={i}>{dataBr(dataLocal(e.em))} {hora(e.em)} · {e.descricao}{e.local ? ` · ${e.local}` : ""}</li>)}
                  </ol>
                )}
                <div className="flex gap-2 text-xs">
                  {!o.entregue_em && <FormAcao acao={atualizarObjetoPostal} rotulo="Consultar agora" variante="secundario" className="flex items-center gap-2"><input type="hidden" name="id" value={o.id} /></FormAcao>}
                  <FormAcao acao={apagarObjetoPostal} rotulo="Remover" variante="perigo" className="flex items-center gap-2"><input type="hidden" name="id" value={o.id} /></FormAcao>
                </div>
              </li>
            ))}
          </ul>
        )}
        <FormAcao acao={novoObjetoPostal} rotulo="Cadastrar" limparAoSalvar className="grid gap-3 border-t border-borda px-4 py-3 text-sm sm:grid-cols-3">
          <input type="hidden" name="processoId" value={id} />
          <div><label className={rotuloCampo} htmlFor="ob-cod">Código (etiqueta)</label><input id="ob-cod" name="codigo" required placeholder="AA123456785BR" className={campo} /></div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ob-desc">O que foi enviado</label><input id="ob-desc" name="descricao" required maxLength={200} placeholder="Notificação extrajudicial com AR" className={campo} /></div>
        </FormAcao>
      </Secao>
    </>
  );
}
