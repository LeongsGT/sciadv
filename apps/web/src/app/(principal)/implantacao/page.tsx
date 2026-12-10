import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { apagarDemonstracao, marcarDiaAcompanhamentoAcao, marcarImplantacao } from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type AcompanhamentoImplantacao, type Implantacao, type MarcaImplantacao } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Implantação" };

/**
 * Implantação (backlog 201, 204 e 205): os primeiros passos de um escritório novo, o que ainda falta
 * conferir antes de confiar no sistema e a remoção da demonstração.
 */
export default function PaginaImplantacao() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Implantação</h1>
        <p className="text-sm text-texto-suave">O que configurar para começar e o que conferir antes de confiar no SciAdv no dia a dia.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

const SITUACAO: Record<string, { rotulo: string; tom: string }> = {
  pendente: { rotulo: "Pendente", tom: "text-texto-suave" },
  configurado: { rotulo: "Configurado, falta testar", tom: "text-atencao" },
  testado: { rotulo: "Testado", tom: "text-ok" },
  dispensado: { rotulo: "Dispensado", tom: "text-texto-suave" },
};

function Marca({ marca }: { marca: MarcaImplantacao }) {
  return (
    <p className="text-xs text-texto-suave">
      {marca.situacao === "dispensado" ? "Dispensado" : marca.situacao === "testado" ? "Testado" : "Feito"} por {marca.por} em {dataBr(dataLocal(marca.marcado_em))}
      {marca.observacao ? `: ${marca.observacao}` : ""}
    </p>
  );
}

async function Conteudo() {
  let d: Implantacao;
  let acompanhamento: AcompanhamentoImplantacao | null = null;
  let socio = false;
  try {
    const [r, eu, ac] = await Promise.all([
      api.implantacao(),
      api.eu(),
      api.acompanhamentoImplantacao().catch(() => null),
    ]);
    d = r;
    acompanhamento = ac;
    socio = eu.papel === "socio_admin";
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const { progresso } = d;
  return (
    <>
      <Secao titulo={`Primeiros passos (${progresso.passos} de ${progresso.totalPassos})`}>
        <div className="px-4 pt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-fundo" role="progressbar" aria-label="Primeiros passos"
               aria-valuemin={0} aria-valuemax={progresso.totalPassos} aria-valuenow={progresso.passos}>
            <div className="h-full bg-ok" style={{ width: `${Math.round((progresso.passos / progresso.totalPassos) * 100)}%` }} />
          </div>
          {d.primeirosPassosConcluidos && <p className="mt-2 text-sm font-medium text-ok">Tudo pronto para começar.</p>}
        </div>
        <ul className="divide-y divide-borda">
          {d.passos.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="font-medium">
                  <span aria-hidden className={p.feito ? "text-ok" : "text-texto-suave"}>{p.feito ? "✓ " : "○ "}</span>
                  {p.titulo}<span className="sr-only">{p.feito ? " (feito)" : " (pendente)"}</span>
                </p>
                <p className="text-xs text-texto-suave">{p.descricao}</p>
                {p.marca && <Marca marca={p.marca} />}
              </div>
              {socio && !p.automatico && (
                <FormAcao acao={marcarImplantacao} rotulo={p.marca ? "Desfazer" : "Dispensar"} variante="secundario" className="flex shrink-0 items-center text-xs">
                  <input type="hidden" name="chave" value={`passo:${p.id}`} />
                  {!p.marca && <input type="hidden" name="situacao" value="dispensado" />}
                </FormAcao>
              )}
            </li>
          ))}
        </ul>
      </Secao>

      {acompanhamento && (
        <Secao titulo={`Acompanhamento das 2 primeiras semanas (${acompanhamento.concluidos} de ${acompanhamento.total} dias)`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 text-xs text-texto-suave">
            <p>Lista de conferência diária para acompanhar os 10 primeiros dias úteis de uso real.</p>
            <Link href="/sugestao?tipo=ajuda" className="text-destaque hover:underline">
              Reportar problema ao suporte →
            </Link>
          </div>
          <ul className="divide-y divide-borda">
            {acompanhamento.dias.map((dia) => (
              <li key={dia.dia} className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    <span className={dia.situacao === "ok" ? "text-ok" : dia.situacao === "problema" ? "text-critico" : "text-texto-suave"}>
                      {dia.situacao === "ok" ? "✓ " : dia.situacao === "problema" ? "! " : "○ "}
                    </span>
                    Dia {dia.dia}: {dia.titulo}
                  </p>
                  <p className="text-xs text-texto-suave">{dia.descricao}</p>
                  {dia.observacao && <p className="mt-1 text-xs text-texto-suave">Obs.: {dia.observacao}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <FormAcao acao={marcarDiaAcompanhamentoAcao} rotulo="Conferido" variante="secundario" className="flex items-center text-xs">
                    <input type="hidden" name="dia" value={String(dia.dia)} />
                    <input type="hidden" name="situacao" value="ok" />
                  </FormAcao>
                  <FormAcao acao={marcarDiaAcompanhamentoAcao} rotulo="Com problema" variante="secundario" className="flex items-center text-xs">
                    <input type="hidden" name="dia" value={String(dia.dia)} />
                    <input type="hidden" name="situacao" value="problema" />
                  </FormAcao>
                </div>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      <Secao titulo={`O que falta para usar de verdade (${progresso.validacoes} de ${progresso.totalValidacoes})`}>
        <p className="px-4 pt-3 text-xs text-texto-suave">
          Conferências que dependem de gente, de contas reais ou de tempo. O que o SciAdv consegue ver aparece sozinho;
          o resto o sócio marca quando testar. O roteiro de cada uma está na Central de ajuda, em &quot;Validação em uso real&quot;.
        </p>
        <ul className="divide-y divide-borda">
          {d.validacoes.map((v) => {
            const s = SITUACAO[v.situacao]!;
            return (
              <li key={v.chave} className="flex flex-col gap-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">{v.titulo} <span className="text-xs font-normal text-texto-suave">(item {v.item})</span></p>
                  <span className={`text-xs font-medium ${s.tom}`}>{s.rotulo}{v.chave === "captura" && v.diasSemFalta != null ? ` · ${v.diasSemFalta} de 7 dias sem falta` : ""}</span>
                </div>
                <p className="text-xs text-texto-suave">{v.descricao}</p>
                {v.marca && <Marca marca={v.marca} />}
                {socio && (
                  v.marca ? (
                    <FormAcao acao={marcarImplantacao} rotulo="Desfazer a marca" variante="secundario" className="flex items-center text-xs">
                      <input type="hidden" name="chave" value={`validacao:${v.chave}`} />
                    </FormAcao>
                  ) : (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-destaque">Marcar</summary>
                      <FormAcao acao={marcarImplantacao} rotulo="Salvar" className="mt-2 grid gap-2 sm:grid-cols-[auto_1fr]">
                        <input type="hidden" name="chave" value={`validacao:${v.chave}`} />
                        <div>
                          <label className={rotuloCampo} htmlFor={`sit-${v.chave}`}>Situação</label>
                          <select id={`sit-${v.chave}`} name="situacao" className={campo} defaultValue="testado">
                            <option value="testado">Testado</option>
                            <option value="dispensado">Não se aplica</option>
                          </select>
                        </div>
                        <div>
                          <label className={rotuloCampo} htmlFor={`obs-${v.chave}`}>Observação (quem, quando, como)</label>
                          <input id={`obs-${v.chave}`} name="observacao" maxLength={1000} className={campo} />
                        </div>
                      </FormAcao>
                    </details>
                  )
                )}
              </li>
            );
          })}
        </ul>
      </Secao>

      {d.demonstracao.existe && !d.demonstracao.ehEsta && socio && (
        <Secao titulo="Demonstração">
          <div className="flex flex-col gap-3 px-4 py-3 text-sm">
            <p>
              O escritório de demonstração (Andrade &amp; Lima) ainda está neste servidor{d.demonstracao.ativa ? ", com as contas ligadas" : ", com as contas desligadas"}.
              Os dados dele nunca se misturam com os seus. Apagar remove tudo o que é da demonstração e não tem volta.
            </p>
            <FormAcao acao={apagarDemonstracao} rotulo="Apagar a demonstração" pendente="Apagando…" variante="perigo" className="flex flex-col gap-2 sm:max-w-sm">
              <label className={rotuloCampo} htmlFor="conf-demo">Digite APAGAR para confirmar</label>
              <input id="conf-demo" name="confirmacao" required autoComplete="off" className={campo} />
            </FormAcao>
          </div>
        </Secao>
      )}
    </>
  );
}
