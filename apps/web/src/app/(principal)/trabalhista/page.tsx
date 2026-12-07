import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { guardarCalculoArea } from "@/app/acoes";
import { Carregando, ErroCarga } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Trabalhista" };

// Trabalhista (backlog 363 e 365): rescisão, horas extras, adicionais e a liquidação pela regra do
// tribunal. A conta roda pelo endereço, então o link da simulação pode ser mandado para quem confere.

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

const ABAS = [
  { id: "rescisao", rotulo: "Rescisão" },
  { id: "horas", rotulo: "Horas extras" },
  { id: "adicional", rotulo: "Adicionais" },
  { id: "liquidacao", rotulo: "Liquidação" },
] as const;

const MOTIVOS = [
  ["sem_justa_causa", "Dispensa sem justa causa"],
  ["justa_causa", "Dispensa por justa causa"],
  ["pedido_demissao", "Pedido de demissão"],
  ["acordo_484a", "Acordo (CLT, art. 484-A)"],
  ["termino_contrato", "Término do contrato"],
  ["rescisao_indireta", "Rescisão indireta"],
] as const;

export default function Trabalhista({ searchParams }: PageProps<"/trabalhista">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Trabalhista</h1>
        <p className="text-sm text-texto-suave">
          A conta que vai na planilha de juntada, com a lei de cada verba escrita na memória de cálculo.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/trabalhista">["searchParams"] }) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "rescisao";
  const v = (nome: string) => (typeof sp[nome] === "string" ? (sp[nome] as string) : "");
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={`/trabalhista?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>

      {aba === "rescisao" && (
        <Bloco titulo="Verbas rescisórias" descricao="CLT, arts. 477 e 487, Lei 12.506/2011 (aviso), Lei 4.090/1962 (13º) e Lei 8.036/1990 (FGTS).">
          <form method="get" className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="aba" value="rescisao" />
            <div>
              <label htmlFor="salarioMensal" className={rotuloCampo}>Salário mensal *</label>
              <input id="salarioMensal" name="salarioMensal" type="number" step="0.01" min="1" className={campo} defaultValue={v("salarioMensal")} required />
            </div>
            <div>
              <label htmlFor="motivo" className={rotuloCampo}>Motivo *</label>
              <select id="motivo" name="motivo" className={campo} defaultValue={v("motivo") || "sem_justa_causa"}>
                {MOTIVOS.map(([id, rotulo]) => <option key={id} value={id}>{rotulo}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="admissao" className={rotuloCampo}>Admissão *</label>
              <input id="admissao" name="admissao" type="date" className={campo} defaultValue={v("admissao")} required />
            </div>
            <div>
              <label htmlFor="saida" className={rotuloCampo}>Último dia trabalhado *</label>
              <input id="saida" name="saida" type="date" className={campo} defaultValue={v("saida")} required />
            </div>
            <div>
              <label htmlFor="feriasVencidasDias" className={rotuloCampo}>Dias de férias vencidas</label>
              <input id="feriasVencidasDias" name="feriasVencidasDias" type="number" min="0" max="90" className={campo} defaultValue={v("feriasVencidasDias")} />
            </div>
            <div>
              <label htmlFor="saldoFgts" className={rotuloCampo}>Saldo do FGTS (do extrato)</label>
              <input id="saldoFgts" name="saldoFgts" type="number" step="0.01" min="0" className={campo} defaultValue={v("saldoFgts")} />
            </div>
            <div>
              <label htmlFor="mediaVariaveis" className={rotuloCampo}>Média de comissões e variáveis</label>
              <input id="mediaVariaveis" name="mediaVariaveis" type="number" step="0.01" min="0" className={campo} defaultValue={v("mediaVariaveis")} />
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input type="checkbox" name="avisoCumprido" value="sim" defaultChecked={v("avisoCumprido") === "sim"} />
              Trabalhou o aviso prévio
            </label>
            <div className="sm:col-span-2">
              <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Calcular</button>
            </div>
          </form>
          {v("salarioMensal") && v("admissao") && v("saida") && (
            <div className="mt-4">
              <Suspense fallback={<Carregando texto="Somando as verbas…" />}>
                <Rescisao sp={sp} />
              </Suspense>
            </div>
          )}
        </Bloco>
      )}

      {aba === "horas" && (
        <Bloco titulo="Horas extras" descricao="Com o DSR da Súmula 172 do TST e os reflexos em 13º, férias e FGTS.">
          <form method="get" className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="aba" value="horas" />
            <div>
              <label htmlFor="salarioMensal" className={rotuloCampo}>Salário mensal *</label>
              <input id="salarioMensal" name="salarioMensal" type="number" step="0.01" min="1" className={campo} defaultValue={v("salarioMensal")} required />
            </div>
            <div>
              <label htmlFor="divisor" className={rotuloCampo}>Divisor (220 para 44h semanais)</label>
              <input id="divisor" name="divisor" type="number" min="1" max="300" className={campo} defaultValue={v("divisor") || "220"} />
            </div>
            <div>
              <label htmlFor="de" className={rotuloCampo}>Primeiro mês *</label>
              <input id="de" name="de" type="month" className={campo} defaultValue={v("de")} required />
            </div>
            <div>
              <label htmlFor="ate" className={rotuloCampo}>Último mês *</label>
              <input id="ate" name="ate" type="month" className={campo} defaultValue={v("ate")} required />
            </div>
            <div>
              <label htmlFor="horas" className={rotuloCampo}>Horas por mês *</label>
              <input id="horas" name="horas" type="number" step="0.5" min="0" max="400" className={campo} defaultValue={v("horas")} required />
            </div>
            <div>
              <label htmlFor="adicional" className={rotuloCampo}>Adicional (%)</label>
              <input id="adicional" name="adicional" type="number" min="0" max="200" className={campo} defaultValue={v("adicional") || "50"} />
            </div>
            <div>
              <label htmlFor="multaFgts" className={rotuloCampo}>Multa do FGTS nos reflexos (%)</label>
              <input id="multaFgts" name="multaFgts" type="number" min="0" max="40" className={campo} defaultValue={v("multaFgts") || "40"} />
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input type="checkbox" name="semReflexos" value="sim" defaultChecked={v("semReflexos") === "sim"} />
              Sem reflexos
            </label>
            <div className="sm:col-span-2">
              <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Calcular</button>
            </div>
          </form>
          {v("salarioMensal") && v("de") && v("ate") && v("horas") && (
            <div className="mt-4">
              <Suspense fallback={<Carregando />}>
                <Horas sp={sp} />
              </Suspense>
            </div>
          )}
        </Bloco>
      )}

      {aba === "adicional" && (
        <Bloco titulo="Adicionais" descricao="Noturno (CLT, art. 73), insalubridade (art. 192) e periculosidade (art. 193, § 1º).">
          <form method="get" className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="aba" value="adicional" />
            <div>
              <label htmlFor="tipo" className={rotuloCampo}>Adicional *</label>
              <select id="tipo" name="tipo" className={campo} defaultValue={v("tipo") || "periculosidade"}>
                <option value="periculosidade">Periculosidade (30% do salário base)</option>
                <option value="insalubridade">Insalubridade (% do salário mínimo)</option>
                <option value="noturno">Noturno (20%, com hora reduzida)</option>
              </select>
            </div>
            <div>
              <label htmlFor="salarioMensal" className={rotuloCampo}>Salário mensal *</label>
              <input id="salarioMensal" name="salarioMensal" type="number" step="0.01" min="1" className={campo} defaultValue={v("salarioMensal")} required />
            </div>
            <div>
              <label htmlFor="meses" className={rotuloCampo}>Meses *</label>
              <input id="meses" name="meses" type="number" min="1" max="600" className={campo} defaultValue={v("meses") || "12"} required />
            </div>
            <div>
              <label htmlFor="grau" className={rotuloCampo}>Grau (insalubridade)</label>
              <select id="grau" name="grau" className={campo} defaultValue={v("grau") || "medio"}>
                <option value="minimo">Mínimo (10%)</option>
                <option value="medio">Médio (20%)</option>
                <option value="maximo">Máximo (40%)</option>
              </select>
            </div>
            <div>
              <label htmlFor="horasNoturnas" className={rotuloCampo}>Horas noturnas por mês</label>
              <input id="horasNoturnas" name="horasNoturnas" type="number" step="0.5" min="0" max="400" className={campo} defaultValue={v("horasNoturnas")} />
            </div>
            <div>
              <label htmlFor="ano" className={rotuloCampo}>Ano (para o salário mínimo)</label>
              <input id="ano" name="ano" type="number" min="1994" max="2100" className={campo} defaultValue={v("ano")} />
            </div>
            <div className="sm:col-span-2">
              <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Calcular</button>
            </div>
          </form>
          {v("salarioMensal") && v("meses") && (
            <div className="mt-4">
              <Suspense fallback={<Carregando />}>
                <Adicional sp={sp} />
              </Suspense>
            </div>
          )}
        </Bloco>
      )}

      {aba === "liquidacao" && (
        <Suspense fallback={<Carregando />}>
          <Liquidacao sp={sp} />
        </Suspense>
      )}
    </div>
  );
}

type Sp = Record<string, string | string[] | undefined>;
const s = (sp: Sp, nome: string) => (typeof sp[nome] === "string" ? (sp[nome] as string) : "");

async function Rescisao({ sp }: { sp: Sp }) {
  const parametros = {
    salarioMensal: s(sp, "salarioMensal"), admissao: s(sp, "admissao"), saida: s(sp, "saida"),
    motivo: s(sp, "motivo") || "sem_justa_causa", avisoCumprido: s(sp, "avisoCumprido") === "sim",
    feriasVencidasDias: s(sp, "feriasVencidasDias"), saldoFgts: s(sp, "saldoFgts"), mediaVariaveis: s(sp, "mediaVariaveis"),
  };
  let r;
  try {
    r = await api.rescisao(parametros);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para calcular."} />;
  }
  return (
    <div className="flex flex-col gap-3">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
            <th className="py-2 pr-3 font-medium">Verba</th>
            <th className="py-2 pr-3 font-medium">Base</th>
            <th className="py-2 text-right font-medium">Valor</th>
          </tr>
        </thead>
        <tbody>
          {r.resultado.verbas.map((vb) => (
            <tr key={vb.descricao} className="border-b border-borda/50">
              <td className="py-1.5 pr-3">{vb.descricao}</td>
              <td className="py-1.5 pr-3 text-xs text-texto-suave">{vb.base}</td>
              <td className="py-1.5 text-right">{reais(vb.valor)}</td>
            </tr>
          ))}
          <tr className="border-b border-borda/50">
            <td className="py-1.5 pr-3">FGTS de 8% sobre as verbas salariais</td>
            <td />
            <td className="py-1.5 text-right">{reais(r.resultado.fgtsSobreVerbas)}</td>
          </tr>
          <tr className="border-b border-borda/50">
            <td className="py-1.5 pr-3">Multa do FGTS</td>
            <td />
            <td className="py-1.5 text-right">{reais(r.resultado.multaFgts)}</td>
          </tr>
          <tr className="font-semibold">
            <td className="py-2 pr-3">Total</td>
            <td />
            <td className="py-2 text-right">{reais(r.resultado.total)}</td>
          </tr>
        </tbody>
      </table>

      {r.resultado.avisos.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-aviso">
          {r.resultado.avisos.map((a) => <li key={a}>{a}</li>)}
        </ul>
      )}
      <Memoria linhas={r.resultado.memoria} />
      <Guardar tipo="rescisao" parametros={parametros} titulo="Verbas rescisórias" />
    </div>
  );
}

async function Horas({ sp }: { sp: Sp }) {
  // Um mês por linha, do primeiro ao último, com as mesmas horas e o mesmo adicional.
  const meses: { mes: string; horas: string; adicional: string }[] = [];
  const de = s(sp, "de");
  const ate = s(sp, "ate");
  for (let m = de; m <= ate && meses.length < 240; ) {
    meses.push({ mes: m, horas: s(sp, "horas"), adicional: s(sp, "adicional") || "50" });
    const [a, mm] = m.split("-").map(Number) as [number, number];
    m = mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, "0")}`;
  }
  const parametros = {
    salarioMensal: s(sp, "salarioMensal"), divisor: s(sp, "divisor") || "220",
    reflexos: s(sp, "semReflexos") !== "sim", multaFgts: s(sp, "multaFgts") || "40", meses,
  };
  let r;
  try {
    r = await api.horasExtras(parametros);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para calcular."} />;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <Numero rotulo="Horas extras" valor={r.resultado.horasExtras} />
        <Numero rotulo="DSR" valor={r.resultado.dsr} />
        <Numero rotulo="Total" valor={r.resultado.total} />
      </div>
      <div className="grid gap-3 text-sm sm:grid-cols-4">
        <Numero rotulo="13º" valor={r.resultado.decimoTerceiro} />
        <Numero rotulo="Férias + 1/3" valor={r.resultado.ferias} />
        <Numero rotulo="FGTS" valor={r.resultado.fgts} />
        <Numero rotulo="Multa" valor={r.resultado.multa} />
      </div>
      <p className="text-xs text-texto-suave">{meses.length} mês(es) apurado(s).</p>
      <Memoria linhas={r.resultado.memoria} />
      <Guardar tipo="horas" parametros={parametros} titulo="Horas extras" />
    </div>
  );
}

async function Adicional({ sp }: { sp: Sp }) {
  let r;
  try {
    r = await api.adicionalTrabalhista({
      tipo: s(sp, "tipo") || "periculosidade", salarioMensal: s(sp, "salarioMensal"), meses: s(sp, "meses"),
      grau: s(sp, "grau"), horasNoturnas: s(sp, "horasNoturnas"), ano: s(sp, "ano"),
    });
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para calcular."} />;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <Numero rotulo="Por mês" valor={r.resultado.porMes} />
        <Numero rotulo="Total do período" valor={r.resultado.total} />
      </div>
      {r.resultado.avisos.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-aviso">{r.resultado.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
      )}
      <Memoria linhas={r.resultado.memoria} />
    </div>
  );
}

async function Liquidacao({ sp }: { sp: Sp }) {
  let regras;
  try {
    regras = await api.indicesTribunal();
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar as regras."} />;
  }
  const siglas = [...new Set(regras.map((x) => x.sigla))];
  const sigla = s(sp, "sigla");
  const valor = s(sp, "valor");
  const dataParcela = s(sp, "dataParcela");
  const dataCalculo = s(sp, "dataCalculo");
  return (
    <>
      <Bloco titulo="Liquidação pela regra do tribunal" descricao="O índice e os juros que aquele tribunal aplica, com a fonte da regra na memória de cálculo.">
        <form method="get" className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="aba" value="liquidacao" />
          <div>
            <label htmlFor="sigla" className={rotuloCampo}>Tribunal ou regime *</label>
            <select id="sigla" name="sigla" className={campo} defaultValue={sigla || "GERAL"}>
              {siglas.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="dataCalculo" className={rotuloCampo}>Data do cálculo *</label>
            <input id="dataCalculo" name="dataCalculo" type="date" className={campo} defaultValue={dataCalculo} required />
          </div>
          <div>
            <label htmlFor="valor" className={rotuloCampo}>Valor da parcela *</label>
            <input id="valor" name="valor" type="number" step="0.01" min="0.01" className={campo} defaultValue={valor} required />
          </div>
          <div>
            <label htmlFor="dataParcela" className={rotuloCampo}>Data da parcela *</label>
            <input id="dataParcela" name="dataParcela" type="date" className={campo} defaultValue={dataParcela} required />
          </div>
          <div>
            <label htmlFor="jurosDesde" className={rotuloCampo}>Juros desde (citação)</label>
            <input id="jurosDesde" name="jurosDesde" type="date" className={campo} defaultValue={s(sp, "jurosDesde")} />
          </div>
          <div className="flex flex-col justify-end gap-1 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="multa523" value="sim" defaultChecked={s(sp, "multa523") === "sim"} />
              Multa de 10% (CPC, art. 523)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="honorariosCumprimento" value="sim" defaultChecked={s(sp, "honorariosCumprimento") === "sim"} />
              Honorários de 10% do cumprimento
            </label>
          </div>
          <div className="sm:col-span-2">
            <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Calcular</button>
          </div>
        </form>
        {valor && dataParcela && dataCalculo && (
          <div className="mt-4">
            <Suspense fallback={<Carregando texto="Buscando os índices…" />}>
              <ResultadoLiquidacao sp={sp} />
            </Suspense>
          </div>
        )}
      </Bloco>

      <Bloco titulo="As regras cadastradas" descricao="O que o SciAdv afirma, e de onde tirou. Falta a do seu tribunal? Cadastre em Áreas → Tabela de custas o que for de custas; a regra de índice vem com o sistema.">
        <ul className="flex flex-col gap-2 text-sm">
          {regras.map((x) => (
            <li key={`${x.sigla}-${x.desde}`} className="rounded-md border border-borda bg-superficie p-3">
              <div className="font-medium">{x.sigla} <span className="text-xs text-texto-suave">desde {dataBr(x.desde)}</span></div>
              <div className="text-xs text-texto-suave">Correção: {x.correcao.toUpperCase().replace("_", "-")} · Juros: {x.juros.replace(/_/g, " ")}</div>
              <div className="mt-1 text-xs">{x.fonte}</div>
            </li>
          ))}
        </ul>
      </Bloco>
    </>
  );
}

async function ResultadoLiquidacao({ sp }: { sp: Sp }) {
  const parametros = {
    sigla: s(sp, "sigla") || "GERAL", dataCalculo: s(sp, "dataCalculo"),
    parcelas: [{ descricao: "Parcela", valor: s(sp, "valor"), data: s(sp, "dataParcela") }],
    jurosDesde: s(sp, "jurosDesde"), multa523: s(sp, "multa523") === "sim",
    honorariosCumprimento: s(sp, "honorariosCumprimento") === "sim",
  };
  let r;
  try {
    r = await api.liquidacao(parametros);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para calcular."} />;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 text-sm sm:grid-cols-4">
        <Numero rotulo="Subtotal" valor={r.resultado.subtotal} />
        <Numero rotulo="Multa" valor={r.resultado.multa} />
        <Numero rotulo="Honorários" valor={r.resultado.honorariosCumprimento + r.resultado.honorarios} />
        <Numero rotulo="Total" valor={r.resultado.total} />
      </div>
      {r.resultado.avisos.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-aviso">{r.resultado.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
      )}
      <Memoria linhas={r.resultado.memoria} />
      <Guardar tipo="liquidacao" parametros={parametros} titulo={`Liquidação ${r.sigla}`} />
    </div>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: number }) {
  return (
    <div className="rounded-md border border-borda bg-superficie p-3">
      <div className="text-xs text-texto-suave">{rotulo}</div>
      <div className="text-lg font-semibold">{reais(valor)}</div>
    </div>
  );
}

function Memoria({ linhas }: { linhas: string[] }) {
  return (
    <details className="rounded-md border border-borda bg-superficie p-3">
      <summary className="cursor-pointer text-sm font-medium">Memória de cálculo</summary>
      <ul className="mt-2 flex flex-col gap-1 text-xs text-texto-suave">
        {linhas.map((m, i) => <li key={`${i}-${m.slice(0, 12)}`}>{m}</li>)}
      </ul>
    </details>
  );
}

function Guardar({ tipo, parametros, titulo }: { tipo: string; parametros: object; titulo: string }) {
  return (
    <details className="rounded-md border border-borda bg-superficie p-3">
      <summary className="cursor-pointer text-sm font-medium">Guardar no histórico do processo</summary>
      <div className="mt-3">
        <FormAcao acao={guardarCalculoArea} rotulo="Guardar cálculo">
          <input type="hidden" name="tipo" value={tipo} />
          <input type="hidden" name="parametros" value={JSON.stringify(parametros)} />
          <div>
            <label htmlFor={`titulo-${tipo}`} className={rotuloCampo}>Título *</label>
            <input id={`titulo-${tipo}`} name="titulo" className={campo} defaultValue={titulo} required maxLength={200} />
          </div>
          <div>
            <label htmlFor={`processo-${tipo}`} className={rotuloCampo}>Processo (opcional)</label>
            <input id={`processo-${tipo}`} name="processoId" className={campo} placeholder="identificador do processo" />
          </div>
        </FormAcao>
      </div>
    </details>
  );
}
