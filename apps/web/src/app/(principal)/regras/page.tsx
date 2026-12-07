import type { Metadata } from "next";
import { Suspense } from "react";
import { apagarRegra, criarRegra, ligarRegra, testarRegra } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Regras do escritório" };

// Regras do escritório (backlog 326 e 327): "quando acontecer isso, faça aquilo", montadas na tela,
// testadas contra o passado antes de ligar, e com o registro do que cada uma fez.

const OPERADORES = [
  { valor: "igual", rotulo: "é" }, { valor: "diferente", rotulo: "não é" },
  { valor: "contem", rotulo: "contém" }, { valor: "nao_contem", rotulo: "não contém" },
  { valor: "maior", rotulo: "é maior que" }, { valor: "menor", rotulo: "é menor que" },
];

export default function Regras() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Regras do escritório</h1>
        <p className="text-sm text-texto-suave">
          O que o SciAdv faz sozinho quando algo acontece: criar a próxima tarefa, avisar alguém, etiquetar o processo. Toda regra é
          testada contra os últimos dias antes de ser ligada, e tudo o que ela fizer fica registrado.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let d: Awaited<ReturnType<typeof api.regras>>;
  try {
    d = await api.regras();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const execucoes = await api.execucoesRegras(30).catch(() => ({ itens: [] }));
  const campos = d.gatilhos.flatMap((g) => g.campos.map((c) => ({ ...c, gatilho: g.gatilho })));
  return (
    <>
      <Secao titulo="Regras" contagem={d.itens.length}>
        {!d.itens.length ? <Vazio texto="Nenhuma regra ainda. Comece por uma pequena: quando a tarefa de análise terminar, criar a de protocolo." /> : (
          <ul className="divide-y divide-borda">
            {d.itens.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-sm font-medium">{r.nome}</span>
                  <span className={`rounded border px-1.5 py-0.5 text-[11px] ${r.ativa ? "border-destaque text-destaque" : "border-borda text-texto-suave"}`}>
                    {r.ativa ? "ligada" : "desligada"}
                  </span>
                  <span className="text-xs text-texto-suave">
                    {r.execucoes} execução(ões){r.ultima ? ` · última em ${dataBr(dataLocal(r.ultima))}` : ""}
                  </span>
                </div>
                <p className="text-sm text-texto-suave">{r.frase}</p>
                {r.testada_em ? (
                  <p className="text-xs text-texto-suave">
                    Testada em {dataBr(dataLocal(r.testada_em))}: {r.testada_achados} caso(s) teriam entrado nos últimos 30 dias.
                  </p>
                ) : <p className="text-xs text-aviso">Ainda não testada. Teste antes de ligar.</p>}
                <div className="flex flex-wrap gap-2">
                  <FormAcao acao={testarRegra} rotulo="Testar nos últimos 30 dias" variante="secundario" className="contents">
                    <input type="hidden" name="id" value={r.id} /><input type="hidden" name="dias" value="30" />
                  </FormAcao>
                  <FormAcao acao={ligarRegra} rotulo={r.ativa ? "Desligar" : "Ligar"} variante={r.ativa ? "secundario" : "primario"} className="contents">
                    <input type="hidden" name="id" value={r.id} /><input type="hidden" name="ativa" value={r.ativa ? "nao" : "sim"} />
                  </FormAcao>
                  <FormAcao acao={apagarRegra} rotulo="Apagar" variante="perigo" className="contents">
                    <input type="hidden" name="id" value={r.id} />
                  </FormAcao>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <Secao titulo="Nova regra">
        <FormAcao acao={criarRegra} rotulo="Criar regra (desligada)" limparAoSalvar className="flex flex-col gap-3 px-4 py-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="r-nome">Nome da regra</label>
              <input id="r-nome" name="nome" required maxLength={120} className={campo} placeholder="Depois da análise, protocolar" />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="r-gatilho">Quando acontecer</label>
              <select id="r-gatilho" name="gatilho" required className={campo}>
                {d.gatilhos.map((g) => <option key={g.gatilho} value={g.gatilho}>{g.rotulo}</option>)}
              </select>
            </div>
          </div>
          <fieldset className="rounded border border-borda px-3 py-2">
            <legend className="px-1 text-xs text-texto-suave">E só se (opcional)</legend>
            {[0, 1].map((i) => (
              <div key={i} className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr]">
                <div>
                  <label className="sr-only" htmlFor={`cond-campo-${i}`}>Campo da condição {i + 1}</label>
                  <select id={`cond-campo-${i}`} name="condCampo" defaultValue="" className={campo}>
                    <option value="">—</option>
                    {campos.map((c) => <option key={`${c.gatilho}-${c.campo}`} value={c.campo}>{c.rotulo}</option>)}
                  </select>
                </div>
                <div>
                  <label className="sr-only" htmlFor={`cond-op-${i}`}>Comparação da condição {i + 1}</label>
                  <select id={`cond-op-${i}`} name="condOperador" defaultValue="contem" className={campo}>
                    {OPERADORES.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
                  </select>
                </div>
                <div>
                  <label className="sr-only" htmlFor={`cond-valor-${i}`}>Valor da condição {i + 1}</label>
                  <input id={`cond-valor-${i}`} name="condValor" maxLength={200} className={campo} placeholder="valor" />
                </div>
              </div>
            ))}
            <p className="mt-1 text-[11px] text-texto-suave">
              Os campos mudam conforme o gatilho escolhido; use só os que fazem sentido para ele (a regra é conferida ao salvar).
            </p>
          </fieldset>
          <fieldset className="rounded border border-borda px-3 py-2">
            <legend className="px-1 text-xs text-texto-suave">Então faça (pelo menos uma)</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="a-tarefa">Criar a tarefa</label>
                <input id="a-tarefa" name="acaoTarefaTitulo" maxLength={200} className={campo} placeholder="Protocolar a peça" />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="a-dias">Para daqui a (dias)</label>
                <input id="a-dias" name="acaoTarefaDias" type="number" min={0} max={365} className={campo} />
              </div>
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="a-desc">Descrição da tarefa</label>
                <input id="a-desc" name="acaoTarefaDescricao" maxLength={300} className={campo} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="a-aviso">Avisar com o título</label>
                <input id="a-aviso" name="acaoAvisoTitulo" maxLength={200} className={campo} placeholder="Saiu sentença neste processo" />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="a-quem">Avisar quem</label>
                <select id="a-quem" name="acaoAvisoQuem" defaultValue="responsavel" className={campo}>
                  <option value="responsavel">O responsável</option>
                  <option value="coordenacao">A coordenação</option>
                  <option value="socios">Os sócios</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="a-etiqueta">Pôr a etiqueta no processo</label>
                <input id="a-etiqueta" name="acaoEtiqueta" maxLength={40} className={campo} placeholder="urgente" />
              </div>
            </div>
          </fieldset>
        </FormAcao>
      </Secao>

      <Secao titulo="O que as regras fizeram (30 dias)" contagem={execucoes.itens.length}>
        {!execucoes.itens.length ? <Vazio texto="Nenhuma regra agiu no período." /> : (
          <ul className="divide-y divide-borda">
            {execucoes.itens.slice(0, 50).map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-2 px-4 py-2 text-sm">
                <span className="font-medium">{e.regra}</span>
                <span className="text-xs text-texto-suave">
                  {e.alvo_tipo} · {dataBr(dataLocal(e.em))} · {e.feito.map((f) => Object.keys(f).join(", ")).join(" / ") || "nada"}
                </span>
                {e.erro ? <span className="text-xs text-critico">{e.erro}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}
