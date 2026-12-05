import type { Metadata } from "next";
import { Suspense } from "react";
import { enviarBoletim } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Boletim aos clientes" };

export default function Boletim() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Boletim aos clientes</h1>
        <p className="text-sm text-texto-suave">Novidades legais e avisos do escritório por e-mail, só para quem autorizou (na ficha do cliente ou no portal). Cada e-mail traz o link para sair.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

/** Boletim (backlog 290). */
async function Conteudo() {
  let r;
  try {
    r = await api.boletins();
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="O boletim é do sócio e da coordenação." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <Secao titulo={`Novo boletim · ${r.inscritos} cliente(s) autorizaram`}>
        <FormAcao acao={enviarBoletim} rotulo={`Enviar a ${r.inscritos} cliente(s)`} pendente="Enviando…" limparAoSalvar className="flex flex-col gap-3 px-4 py-3 text-sm">
          <div><label className={rotuloCampo} htmlFor="bo-ass">Assunto</label><input id="bo-ass" name="assunto" required minLength={3} maxLength={150} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="bo-corpo">Texto (linha em branco separa os parágrafos)</label><textarea id="bo-corpo" name="corpo" required minLength={10} rows={10} className={campo} /></div>
          <p className="text-xs text-texto-suave">Sai pelo e-mail do escritório (Configurações). Não mande informação de processo: o boletim é para todos os que autorizaram.</p>
        </FormAcao>
      </Secao>
      <Secao titulo="Enviados" contagem={r.boletins.length}>
        {r.boletins.length === 0 ? <Vazio texto="Nenhum boletim ainda." /> : (
          <ul className="divide-y divide-borda text-sm">
            {r.boletins.map((b) => <li key={b.id} className="px-4 py-2">{b.assunto} <span className="text-xs text-texto-suave">· {b.criado_por}{b.enviado_em ? `, ${dataBr(dataLocal(b.enviado_em))} · ${b.destinatarios} enviado(s)${b.falhas ? `, ${b.falhas} falha(s)` : ""}` : ""}</span></li>)}
          </ul>
        )}
      </Secao>
    </>
  );
}
