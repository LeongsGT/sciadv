import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Carregando, Secao } from "@/components/estado";
import { SobreDesktop } from "@/components/sobre-desktop";
import { api } from "@/lib/api";
import { limparErrosInterface } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";

export const metadata: Metadata = { title: "Sobre o SciAdv" };

const MODOS: Record<string, string> = { local: "Só neste computador", servidor: "Servidor do escritório", cliente: "Conectado ao servidor" };

export default function Sobre() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Sobre o SciAdv</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  await connection();
  const [eu, diag] = await Promise.all([api.eu().catch(() => null), api.diagnostico().catch(() => null)]);
  const modo = process.env.SCIADV_MODO;
  const enderecos = (process.env.SCIADV_ENDERECOS_REDE ?? "").split(",").filter(Boolean);
  const socio = eu?.papel === "socio_admin";
  const horas = diag ? Math.floor(diag.noArSeg / 3600) : 0;
  return (
    <>
      <Secao titulo="Versão e conexão">
        <dl className="grid grid-cols-[150px_1fr] gap-y-1 px-4 py-3 text-sm">
          <dt className="text-texto-suave">Versão</dt><dd>{process.env.SCIADV_VERSAO ?? "desenvolvimento"}</dd>
          <dt className="text-texto-suave">Modo</dt><dd>{modo ? MODOS[modo] ?? modo : "desenvolvimento"}</dd>
          {enderecos.length > 0 && <><dt className="text-texto-suave">Endereço na rede</dt><dd className="font-mono text-xs">{enderecos.join(" · ")}</dd></>}
          {diag && (
            <>
              <dt className="text-texto-suave">Serviços</dt><dd>no ar há {horas >= 1 ? `${horas} h` : `${Math.ceil(diag.noArSeg / 60)} min`} · Node {diag.node} · {diag.banco}</dd>
              <dt className="text-texto-suave">Anexos cifrados</dt>
              <dd>{diag.documentosCifrados} de {diag.documentos}{diag.documentosCifrados < diag.documentos ? " (os antigos estão sendo cifrados aos poucos)" : ""}</dd>
            </>
          )}
        </dl>
      </Secao>

      <Secao titulo="Este computador">
        <div className="px-4 py-3"><SobreDesktop socio={socio} /></div>
      </Secao>

      {socio && (
        <Suspense fallback={null}>
          <ErrosDeTela />
        </Suspense>
      )}
      {socio && (
        <Secao titulo="Exportar os dados do escritório">
          <div className="flex flex-col gap-2 px-4 py-3 text-sm">
            <p className="text-texto-suave">
              Um arquivo .zip com todos os dados em JSON (processos, prazos, clientes, financeiro, agenda, auditoria) e os documentos anexados,
              já decifrados. Serve para portabilidade (LGPD) e para ter uma cópia fora do SciAdv. Guarde em lugar seguro: ele contém tudo.
            </p>
            <p className="text-xs text-texto-suave">Para os dados de um cliente só (pedido do titular), use o botão na ficha do cliente.</p>
            <div><a href="/exportar/escritorio" className="inline-block rounded-md bg-destaque px-3 py-2 font-medium text-superficie">Exportar tudo (.zip)</a></div>
          </div>
        </Secao>
      )}
    </>
  );
}

/** Erros de tela recentes (backlog 116), para o sócio repassar ao suporte. */
async function ErrosDeTela() {
  const erros = await api.errosInterface().catch(() => null);
  if (!erros) return null;
  return (
    <Secao titulo="Erros de tela (últimos 30 dias)" contagem={erros.reduce((s, e) => s + e.vezes, 0)}>
      {erros.length === 0 ? (
        <p className="px-4 py-3 text-sm text-texto-suave">Nenhum erro registrado. 🎉</p>
      ) : (
        <>
          <ul className="divide-y divide-borda">
            {erros.map((e) => (
              <li key={e.mensagem} className="px-4 py-2.5 text-sm">
                <p className="font-medium">{e.mensagem}</p>
                <p className="text-xs text-texto-suave">
                  {[`${e.vezes} vez(es)`, `última em ${new Date(e.ultimo).toLocaleString("pt-BR")}`, e.tela ? `tela ${e.tela}` : null,
                    e.referencia ? `ref. ${e.referencia}` : null].filter(Boolean).join(" · ")}
                </p>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-borda px-4 py-2 text-xs text-texto-suave">
            <span>Os detalhes completos vão no pacote para o suporte (acima). Depois de resolvido, limpe a lista.</span>
            <FormAcao acao={limparErrosInterface} rotulo="Limpar a lista" variante="secundario" className="flex items-center gap-2">{null}</FormAcao>
          </div>
        </>
      )}
    </Secao>
  );
}
