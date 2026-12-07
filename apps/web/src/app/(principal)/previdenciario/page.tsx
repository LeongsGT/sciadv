import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { guardarCalculoArea } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";
import { CadastroArea } from "../areas/_registro";

export const metadata: Metadata = { title: "Previdenciário" };

// Previdenciário (backlog 361 e 362): o CNIS, o tempo de contribuição, a carência, cada regra da
// EC 103 com o que falta, e a RMI com os atrasados e a conferência contra o que o INSS concedeu.

const data = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default function Previdenciario({ searchParams }: PageProps<"/previdenciario">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Previdenciário</h1>
        <p className="text-sm text-texto-suave">
          O CNIS cadastrado uma vez responde três perguntas: quanto tempo tem, qual regra fecha e quando, e quanto o benefício dá.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/previdenciario">["searchParams"] }) {
  const sp = await searchParams;
  const cnisId = typeof sp.cnis === "string" ? sp.cnis : undefined;
  let registros;
  let lista;
  try {
    [registros, lista] = await Promise.all([api.registros(), api.registroLinhas("cnis")]);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar o previdenciário."} />;
  }
  const regCnis = registros.find((r) => r.chave === "cnis")!;
  const regVinculos = registros.find((r) => r.chave === "cnis-vinculos")!;
  const regParametros = registros.find((r) => r.chave === "previdencia-parametros")!;

  return (
    <div className="flex flex-col gap-4">
      <Bloco titulo="Segurados com CNIS cadastrado">
        {lista.length === 0
          ? <Vazio texto="Nenhum CNIS cadastrado ainda. Cadastre abaixo e depois lance os vínculos." />
          : (
            <div className="flex flex-wrap gap-2">
              {lista.map((c) => (
                <Link
                  key={c.id}
                  href={`/previdenciario?cnis=${c.id}`}
                  className={`rounded-md border px-3 py-1.5 text-sm ${
                    cnisId === c.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
                  }`}
                >
                  {data(c.nascimento as string)} · {String(c.sexo) === "f" ? "F" : "M"} · {String(c.especie)}
                </Link>
              ))}
            </div>
          )}
        <div className="mt-3">
          <CadastroArea registro={regCnis} linhas={[]} />
        </div>
      </Bloco>

      {cnisId && (
        <Suspense fallback={<Carregando texto="Somando o tempo…" />}>
          <Simulacao cnisId={cnisId} quando={typeof sp.data === "string" ? sp.data : undefined} dib={typeof sp.dib === "string" ? sp.dib : undefined} />
        </Suspense>
      )}

      {cnisId && (
        <Bloco titulo="Vínculos deste CNIS" descricao="Cada período de contribuição, com os salários mês a mês para a RMI.">
          <Suspense fallback={<Carregando />}>
            <Vinculos registro={regVinculos} cnisId={cnisId} />
          </Suspense>
        </Bloco>
      )}

      <Bloco titulo="Piso e teto por ano" descricao="A RMI é limitada pelos dois. Os anos que o SciAdv não tem como afirmar ficam para a gestão cadastrar.">
        <Suspense fallback={<Carregando />}>
          <Parametros registro={regParametros} />
        </Suspense>
      </Bloco>
    </div>
  );
}

async function Vinculos({ registro, cnisId }: { registro: { chave: string } & Parameters<typeof CadastroArea>[0]["registro"]; cnisId: string }) {
  const linhas = await api.registroLinhas("cnis-vinculos", { paiId: cnisId });
  return <CadastroArea registro={registro} linhas={linhas} filtros={{ cnis_id: cnisId }} />;
}

async function Parametros({ registro }: { registro: Parameters<typeof CadastroArea>[0]["registro"] }) {
  const linhas = await api.registroLinhas("previdencia-parametros");
  return <CadastroArea registro={registro} linhas={linhas} />;
}

async function Simulacao({ cnisId, quando, dib }: { cnisId: string; quando?: string; dib?: string }) {
  let s;
  try {
    s = await api.simulacaoPrevidencia(cnisId, quando);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para simular."} />;
  }
  return (
    <>
      <Bloco titulo={`Simulação de ${s.cnis.nome}`} descricao={`Na data de ${data(s.data)}, com ${s.vinculos} vínculo(s) lançado(s).`}>
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-md border border-borda bg-superficie p-3">
            <div className="text-xs text-texto-suave">Tempo de contribuição</div>
            <div className="text-lg font-semibold">{s.tempo.anos}a {s.tempo.meses}m {s.tempo.diasResto}d</div>
            {s.tempo.diasConvertidos > 0 && <div className="text-xs text-texto-suave">inclui {s.tempo.diasConvertidos} dia(s) de conversão de tempo especial</div>}
          </div>
          <div className="rounded-md border border-borda bg-superficie p-3">
            <div className="text-xs text-texto-suave">Carência</div>
            <div className="text-lg font-semibold">{s.carencia} contribuições</div>
            <div className="text-xs text-texto-suave">a lei pede 180</div>
          </div>
          <div className="rounded-md border border-borda bg-superficie p-3">
            <div className="text-xs text-texto-suave">Idade</div>
            <div className="text-lg font-semibold">{s.idade.anos}a {s.idade.meses}m</div>
          </div>
        </div>

        <form method="get" className="mt-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="cnis" value={cnisId} />
          <div>
            <label htmlFor="data" className={rotuloCampo}>Simular em outra data</label>
            <input id="data" name="data" type="date" defaultValue={s.data} className={campo} />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Simular</button>
        </form>

        <ul className="mt-4 flex flex-col gap-2">
          {s.regras.map((r) => (
            <li key={r.codigo} className="rounded-md border border-borda bg-superficie p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{r.nome}</span>
                <span className={`text-xs font-medium ${r.cumpre ? "text-ok" : "text-texto-suave"}`}>
                  {r.cumpre ? "cumpre hoje" : s.quandoCumpre[r.codigo] ? `cumpre em ${data(s.quandoCumpre[r.codigo])}` : "não cumpre"}
                </span>
              </div>
              <div className="text-xs text-texto-suave">{r.fundamento}</div>
              <table className="mt-2 w-full text-xs">
                <tbody>
                  {r.exigencias.map((e) => (
                    <tr key={e.o_que} className="border-t border-borda/50">
                      <td className="py-1 pr-2">{e.o_que}</td>
                      <td className="py-1 pr-2 text-texto-suave">pede {e.exigido}</td>
                      <td className="py-1 pr-2">tem {e.tem}</td>
                      <td className={`py-1 ${e.cumpre ? "text-ok" : "text-aviso"}`}>{e.cumpre ? "ok" : "falta"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-texto-suave">{s.aviso}</p>
      </Bloco>

      <Bloco titulo="RMI e atrasados" descricao="Média de 100% dos salários de 07/1994 em diante, corrigidos pelo INPC, com o coeficiente da EC 103.">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="cnis" value={cnisId} />
          <div>
            <label htmlFor="dib" className={rotuloCampo}>DIB (início do benefício) *</label>
            <input id="dib" name="dib" type="date" defaultValue={dib ?? s.cnis.dib?.slice(0, 10) ?? ""} className={campo} required />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Calcular a RMI</button>
        </form>
        {dib && (
          <div className="mt-3">
            <Suspense fallback={<Carregando texto="Corrigindo os salários…" />}>
              <Rmi cnisId={cnisId} dib={dib} />
            </Suspense>
          </div>
        )}
      </Bloco>
    </>
  );
}

async function Rmi({ cnisId, dib }: { cnisId: string; dib: string }) {
  let r;
  try {
    r = await api.rmi(cnisId, { dib });
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para calcular a RMI."} />;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-md border border-borda bg-superficie p-3">
          <div className="text-xs text-texto-suave">Média de {r.resultado.mesesUsados} salário(s)</div>
          <div className="text-lg font-semibold">{reais(r.resultado.media)}</div>
        </div>
        <div className="rounded-md border border-borda bg-superficie p-3">
          <div className="text-xs text-texto-suave">Coeficiente</div>
          <div className="text-lg font-semibold">{r.resultado.coeficiente}%</div>
        </div>
        <div className="rounded-md border border-borda bg-superficie p-3">
          <div className="text-xs text-texto-suave">RMI{r.resultado.limitada ? ` (no ${r.resultado.limitada})` : ""}</div>
          <div className="text-lg font-semibold">{reais(r.resultado.rmi)}</div>
        </div>
      </div>

      {r.resultado.avisos.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-aviso">
          {r.resultado.avisos.map((a) => <li key={a}>{a}</li>)}
        </ul>
      )}

      <details className="rounded-md border border-borda bg-superficie p-3">
        <summary className="cursor-pointer text-sm font-medium">Memória de cálculo</summary>
        <ul className="mt-2 flex flex-col gap-1 text-xs text-texto-suave">
          {r.resultado.memoria.map((m) => <li key={m}>{m}</li>)}
        </ul>
      </details>

      {r.atrasados.length > 0 && (
        <div>
          <div className="text-sm font-medium">Atrasados: {reais(r.totalAtrasados)} em {r.atrasados.length} parcela(s)</div>
          <p className="text-xs text-texto-suave">
            A correção e os juros das parcelas saem na tela de liquidação, com a regra do tribunal (as parcelas já vêm prontas para colar lá).
          </p>
        </div>
      )}

      <p className="text-xs text-texto-suave">{r.aviso}</p>

      <details className="rounded-md border border-borda bg-superficie p-3">
        <summary className="cursor-pointer text-sm font-medium">Guardar no histórico do processo</summary>
        <div className="mt-3">
          <FormAcao acao={guardarCalculoArea} rotulo="Guardar cálculo">
            <input type="hidden" name="tipo" value="rmi" />
            <input type="hidden" name="cnisId" value={cnisId} />
            <input type="hidden" name="parametros" value={JSON.stringify({ dib })} />
            <div>
              <label htmlFor="titulo" className={rotuloCampo}>Título *</label>
              <input id="titulo" name="titulo" className={campo} defaultValue={`RMI de ${r.cnis.nome}`} required maxLength={200} />
            </div>
            <div>
              <label htmlFor="processoId" className={rotuloCampo}>Processo (opcional)</label>
              <input id="processoId" name="processoId" className={campo} placeholder="identificador do processo" />
            </div>
          </FormAcao>
        </div>
      </details>
    </div>
  );
}
