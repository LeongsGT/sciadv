import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  aplicarIndicacaoAcao, ativarLicencaOfflineAcao, criarPedidoRecursoAcao, gerarCodigoIndicacaoAcao,
  publicarAcervoComunidadeAcao, salvarTelemetriaAcao,
} from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Licença, integrações e comunidade" };

const ABAS = [
  { id: "licenca", rotulo: "Licença e plano" },
  { id: "loja", rotulo: "Loja de integrações" },
  { id: "telemetria", rotulo: "Telemetria e indicação" },
  { id: "comunidade", rotulo: "Pedidos e comunidade" },
] as const;

const ROTULO_RECURSO: Record<string, string> = {
  jurimetria: "Jurimetria e painel do sócio",
  ia: "Assistente de IA e copiloto",
  empresa: "Portal e faturamento do cliente empresa",
  open_finance: "Open Finance",
  api_publica: "API pública e webhooks",
  filiais: "Múltiplas filiais",
  assinatura_propria: "Assinatura própria do SciAdv",
};

export default function PaginaLicenca({ searchParams }: PageProps<"/licenca">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Licença, integrações e comunidade</h1>
        <p className="text-sm text-texto-suave">Assentos contratados, ativação sem internet permanente, loja de integrações, telemetria opcional e acervo da comunidade.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/licenca">["searchParams"] }) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "licenca";

  let lic, eu, loja, pedidos, acervo;
  try {
    [lic, eu, loja, pedidos, acervo] = await Promise.all([
      api.licenca(),
      api.eu(),
      aba === "loja" ? api.lojaIntegracoes() : Promise.resolve([]),
      aba === "comunidade" ? api.pedidosRecurso() : Promise.resolve([]),
      aba === "comunidade" ? api.acervoComunidade() : Promise.resolve([]),
    ]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const socio = eu.papel === "socio_admin";

  return (
    <>
      <nav aria-label="Seções de licença" className="flex flex-wrap gap-1 border-b border-borda">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={`/licenca?aba=${a.id}`}
            aria-current={aba === a.id ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${aba === a.id ? "border-destaque font-medium" : "border-transparent text-texto-suave hover:text-texto"}`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>

      {aba === "licenca" && (
        <div className="flex flex-col gap-5">
          {lic.aviso && (
            <p role="status" className="rounded-lg border border-atencao/50 bg-atencao-fundo px-4 py-3 text-sm text-atencao">
              {lic.aviso}
            </p>
          )}
          <Secao titulo="Situação da licença e assentos">
            <dl className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-texto-suave">Plano</dt><dd className="font-semibold capitalize">{lic.plano}</dd></div>
              <div><dt className="text-xs text-texto-suave">Situação</dt><dd className="font-semibold capitalize">{lic.situacao}</dd></div>
              <div><dt className="text-xs text-texto-suave">Assentos</dt><dd className="font-semibold">{lic.assentosUsados} de {lic.assentosContratados}</dd></div>
              <div><dt className="text-xs text-texto-suave">Validade</dt><dd className="font-semibold">{lic.validaAte ? dataBr(lic.validaAte) : "Sem vencimento"}</dd></div>
            </dl>
          </Secao>

          <Secao titulo="Recursos liberados neste plano">
            <ul className="divide-y divide-borda text-sm">
              {Object.entries(lic.recursosAtivos).map(([chave, ativo]) => (
                <li key={chave} className="flex items-center justify-between px-4 py-2">
                  <span>{ROTULO_RECURSO[chave] ?? chave}</span>
                  <span className={`text-xs font-medium ${ativo ? "text-ok" : "text-texto-suave"}`}>
                    {ativo ? "Ativo" : "Desligado"}
                  </span>
                </li>
              ))}
            </ul>
            <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">
              Desligado aqui vale no servidor, e não só nesta tela: as rotas do recurso passam a recusar com a
              explicação de qual recurso falta. O que não é do recurso continua funcionando — conta bancária e
              conciliação, por exemplo, não dependem do Open Finance, e um documento já assinado continua
              valendo e sendo validável mesmo se a assinatura própria for desligada depois.
            </p>
          </Secao>

          {socio && (
            <Secao titulo="Ativação ou renovação sem internet permanente (chave offline)">
              <FormAcao acao={ativarLicencaOfflineAcao} rotulo="Ativar chave offline" className="flex flex-col gap-3 px-4 py-3 text-sm">
                <p className="text-xs text-texto-suave">
                  Cole a chave assinada (começa com <code>SCIA2.</code>) recebida na contratação ou renovação. A verificação acontece localmente, sem exigir acesso permanente à internet.
                </p>
                <p className="text-xs text-texto-suave">
                  Para pedir a chave, informe o código deste escritório: <code className="select-all">{lic.escritorioId}</code>. A chave só vale para ele.
                </p>
                <div>
                  <label htmlFor="lic-chave" className={rotuloCampo}>Chave de ativação offline</label>
                  <textarea id="lic-chave" name="chave" required rows={2} placeholder="SCIA2...." className={campo} />
                </div>
              </FormAcao>
            </Secao>
          )}
        </div>
      )}

      {aba === "loja" && (
        <Secao titulo="Loja de integrações" contagem={loja.length}>
          <ul className="divide-y divide-borda text-sm">
            {loja.map((it) => (
              <li key={it.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {it.nome}{" "}
                    <span className="ml-1 rounded bg-fundo px-1.5 py-0.5 text-xs font-normal text-texto-suave">{it.categoria}</span>
                  </p>
                  <p className="text-xs text-texto-suave">{it.descricao}</p>
                  <p className="mt-0.5 text-xs text-texto-suave">
                    {it.precisaContaTerceiro ? "Precisa de conta externa do escritório." : "Nativo do SciAdv (sem conta de terceiro)."}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3 text-xs">
                  <span className={it.ligada ? "font-medium text-ok" : "text-texto-suave"}>
                    {it.ligada ? "Ligada" : "Não configurada"}
                  </span>
                  <Link href={it.ondeConfigurar} className="rounded-md border border-borda px-2.5 py-1 hover:bg-fundo">
                    Configurar
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      {aba === "telemetria" && (
        <div className="flex flex-col gap-5">
          <Secao titulo="Telemetria opcional e explicada">
            <p className="mx-4 mt-3 rounded-md border border-borda bg-fundo px-3 py-2 text-xs text-texto-suave">
              Hoje o SciAdv não envia telemetria nenhuma: não existe envio implementado, nem com esta
              autorização ligada. A preferência fica guardada (e registrada na auditoria) para valer quando o
              envio existir — e aí será só o que está listado abaixo.
            </p>
            <div className="grid gap-4 px-4 py-3 text-sm sm:grid-cols-2">
              <div>
                <p className="font-medium">O que pode ser enviado (quando ligada)</p>
                <ul className="mt-1 list-disc pl-5 text-xs text-texto-suave">
                  {lic.telemetria.enviado.map((x) => <li key={x}>{x}</li>)}
                </ul>
              </div>
              <div>
                <p className="font-medium">O que NUNCA é enviado</p>
                <ul className="mt-1 list-disc pl-5 text-xs text-texto-suave">
                  {lic.telemetria.nuncaEnviado.map((x) => <li key={x}>{x}</li>)}
                </ul>
              </div>
            </div>
            {socio && (
              <FormAcao acao={salvarTelemetriaAcao} rotulo="Salvar preferência" className="flex flex-col gap-2 border-t border-borda px-4 py-3 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="ativa" value="sim" defaultChecked={lic.telemetria.ativa} />
                  Autorizar, desde já, o envio de telemetria técnica anônima para melhorar o SciAdv
                </label>
              </FormAcao>
            )}
          </Secao>

          <Secao titulo="Programa de indicação entre escritórios">
            <div className="flex flex-col gap-3 px-4 py-3 text-sm">
              <p className="text-xs text-texto-suave">
                Compartilhe o código do seu escritório com colegas para registrar a indicação comercial.
              </p>
              {lic.indicacao.meuCodigo ? (
                <p>Seu código de indicação: <strong className="font-mono">{lic.indicacao.meuCodigo}</strong></p>
              ) : socio ? (
                <FormAcao acao={gerarCodigoIndicacaoAcao} rotulo="Gerar código do escritório" variante="secundario" className="flex items-center gap-2">
                  {null}
                </FormAcao>
              ) : null}
              {lic.indicacao.indicadoPor ? (
                <p className="text-xs text-texto-suave">Indicado por: <strong className="font-mono">{lic.indicacao.indicadoPor}</strong></p>
              ) : socio ? (
                <FormAcao acao={aplicarIndicacaoAcao} rotulo="Registrar quem indicou" variante="secundario" className="flex flex-wrap items-end gap-2">
                  <div>
                    <label htmlFor="ind-cod" className={rotuloCampo}>Código de quem indicou</label>
                    <input id="ind-cod" name="codigo" required maxLength={30} placeholder="IND-XXXXXX" className={campo} />
                  </div>
                </FormAcao>
              ) : null}
            </div>
          </Secao>
        </div>
      )}

      {aba === "comunidade" && (
        <div className="flex flex-col gap-5">
          <Secao titulo="Pedidos de recurso e novidades" contagem={pedidos.length}>
            <div className="px-4 py-3">
              <p className="mb-3 text-xs text-texto-suave">
                Veja também <Link href="/novidades" className="text-destaque underline">O que mudou</Link>. Envie sugestões de recursos novos abaixo:
              </p>
              <FormAcao acao={criarPedidoRecursoAcao} rotulo="Enviar pedido de recurso" limparAoSalvar className="grid gap-2 text-sm">
                <div>
                  <label htmlFor="ped-tit" className={rotuloCampo}>Título</label>
                  <input id="ped-tit" name="titulo" required minLength={4} maxLength={160} className={campo} />
                </div>
                <div>
                  <label htmlFor="ped-desc" className={rotuloCampo}>O que ajudaria no dia a dia?</label>
                  <textarea id="ped-desc" name="descricao" required minLength={10} maxLength={2000} rows={2} className={campo} />
                </div>
              </FormAcao>
            </div>
            {pedidos.length > 0 && (
              <ul className="divide-y divide-borda border-t border-borda text-sm">
                {pedidos.map((p) => (
                  <li key={p.id} className="px-4 py-2.5">
                    <p className="font-medium">{p.titulo} <span className="ml-1 rounded bg-fundo px-1.5 py-0.5 text-xs font-normal text-texto-suave">{p.estado}</span></p>
                    <p className="text-xs text-texto-suave">{p.descricao}</p>
                    <p className="mt-0.5 text-xs text-texto-suave">Por {p.autor} em {dataBr(dataLocal(p.criado_em))}</p>
                  </li>
                ))}
              </ul>
            )}
          </Secao>

          <Secao titulo="Modelos e teses da comunidade (sem dados de clientes)" contagem={acervo.length}>
            <div className="px-4 py-3">
              <FormAcao acao={publicarAcervoComunidadeAcao} rotulo="Compartilhar modelo ou tese" limparAoSalvar className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <label htmlFor="com-tipo" className={rotuloCampo}>Tipo</label>
                  <select id="com-tipo" name="tipo" className={campo}>
                    <option value="modelo">Modelo</option>
                    <option value="tese">Tese</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="com-area" className={rotuloCampo}>Área</label>
                  <input id="com-area" name="area" defaultValue="civel" maxLength={60} className={campo} />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="com-tit" className={rotuloCampo}>Título</label>
                  <input id="com-tit" name="titulo" required minLength={4} maxLength={160} className={campo} />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="com-txt" className={rotuloCampo}>Conteúdo (use {"{{cliente.nome}}"} — CPF, CNPJ, CNJ e e-mail são bloqueados)</label>
                  <textarea id="com-txt" name="conteudo" required minLength={20} rows={3} className={campo} />
                </div>
              </FormAcao>
            </div>
            {acervo.length === 0 ? (
              <Vazio texto="Nenhum modelo ou tese compartilhado ainda." />
            ) : (
              <ul className="divide-y divide-borda border-t border-borda text-sm">
                {acervo.map((a) => (
                  <li key={a.id} className="px-4 py-3">
                    <p className="font-medium">{a.titulo} <span className="ml-1 rounded bg-fundo px-1.5 py-0.5 text-xs font-normal text-texto-suave">{a.tipo} · {a.area}</span></p>
                    <p className="mt-1 whitespace-pre-wrap text-xs text-texto-suave">{a.conteudo.slice(0, 300)}{a.conteudo.length > 300 ? "…" : ""}</p>
                  </li>
                ))}
              </ul>
            )}
          </Secao>
        </div>
      )}
    </>
  );
}
