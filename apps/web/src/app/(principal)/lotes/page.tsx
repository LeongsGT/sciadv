import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { apagarLote, apagarRegraTriagem, aplicarRegraTriagem, criarLote, gerarPecasDoLote, mandarLoteParaProtocolo, salvarRegraTriagem } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Ação em lote" };

// Massificado (backlog 371 e 372): a peça por linha de planilha e a triagem dos andamentos
// repetidos. Nas duas, o sistema prepara e separa; o protocolo e a baixa são de quem confere.

const ABAS = [
  { id: "lotes", rotulo: "Ação em lote" },
  { id: "triagem", rotulo: "Triagem de andamentos" },
] as const;

const ESTADO_ITEM: Record<string, { texto: string; tom: string }> = {
  pendente: { texto: "pendente", tom: "text-texto-suave" },
  gerada: { texto: "gerada", tom: "text-ok" },
  protocolada: { texto: "na fila de protocolo", tom: "text-destaque" },
  erro: { texto: "com problema", tom: "text-critico" },
  ignorada: { texto: "ignorada", tom: "text-texto-suave" },
};

export default function Lotes({ searchParams }: PageProps<"/lotes">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Ação em lote</h1>
        <p className="text-sm text-texto-suave">
          Para o volume repetido: uma peça por linha da planilha, e os andamentos repetidos separados em pilhas. Nada vai a protocolo sem alguém conferir.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/lotes">["searchParams"] }) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "lotes";
  const id = typeof sp.id === "string" ? sp.id : undefined;
  if (id) return <Detalhe id={id} />;
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={`/lotes?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      {aba === "lotes"
        ? <Suspense fallback={<Carregando />}><ListaLotes /></Suspense>
        : <Suspense fallback={<Carregando />}><Triagem dias={Number(typeof sp.dias === "string" ? sp.dias : 30) || 30} /></Suspense>}
    </div>
  );
}

async function ListaLotes() {
  let lotes;
  let modelos;
  try {
    [lotes, modelos] = await Promise.all([api.lotes(), api.modelos().catch(() => ({ itens: [] }))]);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar os lotes."} />;
  }
  const listaModelos = (modelos as { itens?: { id: string; nome: string }[] }).itens ?? [];
  return (
    <>
      <Bloco titulo="Lotes">
        {lotes.length === 0
          ? <Vazio texto="Nenhum lote ainda. Monte o primeiro abaixo, a partir de uma planilha." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {lotes.map((l) => (
                <li key={l.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link href={`/lotes?id=${l.id}`} className="font-medium underline">{l.nome}</Link>
                    <span className="text-xs text-texto-suave">{l.estado.replace(/_/g, " ")}</span>
                  </div>
                  <div className="text-xs text-texto-suave">
                    {l.itens} linha(s) · {l.geradas} gerada(s) · {l.protocoladas} na fila · {l.erros} com problema
                    {l.modelo && <> · modelo: {l.modelo}</>}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Novo lote" descricao="A primeira linha da planilha é o cabeçalho; cada título vira um campo do modelo (Nome do Cliente → {{nome_do_cliente}}).">
        <FormAcao acao={criarLote} rotulo="Montar lote" pendente="Lendo a planilha…">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="nome" className={rotuloCampo}>Nome do lote *</label>
              <input id="nome" name="nome" className={campo} required maxLength={200} />
            </div>
            <div>
              <label htmlFor="arquivo" className={rotuloCampo}>Planilha (.xlsx ou .csv) *</label>
              <input id="arquivo" name="arquivo" type="file" accept=".xlsx,.csv" className={campo} required />
            </div>
            <div>
              <label htmlFor="modeloId" className={rotuloCampo}>Modelo da peça</label>
              <select id="modeloId" name="modeloId" className={campo} defaultValue="">
                <option value="">— escolher depois —</option>
                {listaModelos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="tipoPeca" className={rotuloCampo}>Tipo da peça</label>
              <select id="tipoPeca" name="tipoPeca" className={campo} defaultValue="peticao_inicial">
                <option value="peticao_inicial">Petição inicial</option>
                <option value="contestacao">Contestação</option>
                <option value="replica">Réplica</option>
                <option value="recurso">Recurso</option>
                <option value="manifestacao">Manifestação</option>
                <option value="outra">Outra</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="obrigatorias" className={rotuloCampo}>Colunas obrigatórias (separadas por vírgula, no nome do campo)</label>
              <input id="obrigatorias" name="obrigatorias" className={campo} placeholder="nome, cpf, processo_id" />
            </div>
          </div>
          <p className="text-xs text-texto-suave">
            Para a peça ser gerada, a linha precisa apontar um processo já cadastrado, numa coluna chamada &quot;Processo id&quot;.
          </p>
        </FormAcao>
      </Bloco>
    </>
  );
}

async function Detalhe({ id }: { id: string }) {
  let d;
  try {
    d = await api.lote(id);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar o lote."} />;
  }
  const geradas = d.itens.filter((i) => i.estado === "gerada");
  return (
    <div className="flex flex-col gap-4">
      <Link href="/lotes" className="text-sm underline">Voltar aos lotes</Link>

      <Bloco titulo={d.lote.nome} descricao={`${d.itens.length} linha(s) · ${String(d.lote.estado).replace(/_/g, " ")}`}>
        <div className="flex flex-wrap items-start gap-3">
          <FormAcao acao={gerarPecasDoLote} rotulo="Gerar as peças" pendente="Gerando…" className="flex items-center gap-2">
            <input type="hidden" name="id" value={id} />
          </FormAcao>
          <FormAcao acao={apagarLote} rotulo="Apagar lote" variante="perigo" pendente="Apagando…" className="flex items-center gap-2">
            <input type="hidden" name="id" value={id} />
          </FormAcao>
        </div>
      </Bloco>

      {geradas.length > 0 && (
        <Bloco titulo="Conferir e mandar para o protocolo" descricao="Abra cada peça, leia, e marque só as que você conferiu.">
          <FormAcao acao={mandarLoteParaProtocolo} rotulo="Mandar as marcadas para o protocolo">
            <input type="hidden" name="id" value={id} />
            <ul className="flex flex-col gap-1 text-sm">
              {geradas.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <input type="checkbox" id={`item-${i.id}`} name="item" value={i.id} />
                  <label htmlFor={`item-${i.id}`}>Linha {i.linha}</label>
                  {i.peca_id && <Link href={`/processos/${i.processo_id}`} className="text-xs underline">abrir o processo</Link>}
                </li>
              ))}
            </ul>
          </FormAcao>
        </Bloco>
      )}

      <Bloco titulo="Linhas">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                <th className="py-2 pr-3 font-medium">Linha</th>
                <th className="py-2 pr-3 font-medium">Dados</th>
                <th className="py-2 pr-3 font-medium">Estado</th>
                <th className="py-2 font-medium">Problema</th>
              </tr>
            </thead>
            <tbody>
              {d.itens.map((i) => (
                <tr key={i.id} className="border-b border-borda/50">
                  <td className="py-2 pr-3">{i.linha}</td>
                  <td className="py-2 pr-3 text-xs">
                    {Object.entries(i.dados).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(" · ")}
                  </td>
                  <td className={`py-2 pr-3 ${ESTADO_ITEM[i.estado]?.tom ?? ""}`}>{ESTADO_ITEM[i.estado]?.texto ?? i.estado}</td>
                  <td className="py-2 text-xs text-critico">{i.erro ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Bloco>
    </div>
  );
}

async function Triagem({ dias }: { dias: number }) {
  let t;
  let regras;
  try {
    [t, regras] = await Promise.all([api.triagem(dias), api.regrasTriagem()]);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar a triagem."} />;
  }
  return (
    <>
      <Bloco titulo="As pilhas" descricao={`O que cada regra pegou nos andamentos não vistos dos últimos ${t.dias} dias. ${t.sobraram} ficaram de fora das regras.`}>
        {t.pilhas.length === 0
          ? <Vazio texto="Nenhuma regra pegou andamento nesta janela." />
          : (
            <ul className="flex flex-col gap-2">
              {t.pilhas.map((p) => (
                <li key={p.regra.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{p.regra.nome} <span className="text-texto-suave">({p.quantidade})</span></span>
                    <span className="text-xs text-texto-suave">ação: {p.regra.acao.replace(/_/g, " ")}</span>
                  </div>
                  <ul className="mt-1 flex flex-col gap-0.5 text-xs text-texto-suave">
                    {p.amostra.map((a) => <li key={a.id}>{a.texto.slice(0, 120)}</li>)}
                  </ul>
                  <div className="mt-2">
                    <FormAcao acao={aplicarRegraTriagem} rotulo={`Aplicar nos ${p.quantidade}`} pendente="Aplicando…" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={p.regra.id} />
                      <input type="hidden" name="dias" value={t.dias} />
                    </FormAcao>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      {t.sugestoes.length > 0 && (
        <Bloco titulo="O que mais repete" descricao="Candidatos a regra, tirados do que sobrou. Copie o texto para o campo da regra.">
          <ul className="flex flex-col gap-1 text-sm">
            {t.sugestoes.slice(0, 10).map((x) => (
              <li key={x.padrao}>
                <span className="font-medium">{x.quantidade}×</span> <span className="text-texto-suave">{x.padrao}</span>
              </li>
            ))}
          </ul>
        </Bloco>
      )}

      <Bloco titulo="Regras" descricao="A regra procura um texto dentro do andamento, sem acento e sem caixa. Não é expressão regular de propósito: uma expressão errada some com andamento que importa.">
        {regras.length === 0
          ? <Vazio texto="Nenhuma regra cadastrada." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {regras.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-borda/50 py-1">
                  <span>
                    <span className="font-medium">{r.nome}</span>
                    <span className="text-texto-suave"> — procura &quot;{r.padrao}&quot; · {r.acao.replace(/_/g, " ")}{r.etiqueta ? ` (${r.etiqueta})` : ""} · aplicada {r.aplicadas}×</span>
                  </span>
                  <FormAcao acao={apagarRegraTriagem} rotulo="Apagar" variante="perigo" pendente="Apagando…" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={r.id} />
                  </FormAcao>
                </li>
              ))}
            </ul>
          )}
        <div className="mt-3">
          <FormAcao acao={salvarRegraTriagem} rotulo="Guardar regra" limparAoSalvar>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="nomeRegra" className={rotuloCampo}>Nome *</label>
                <input id="nomeRegra" name="nome" className={campo} required maxLength={120} />
              </div>
              <div>
                <label htmlFor="padraoRegra" className={rotuloCampo}>Texto que a regra procura *</label>
                <input id="padraoRegra" name="padrao" className={campo} required minLength={3} maxLength={300} placeholder="juntada de certidão" />
              </div>
              <div>
                <label htmlFor="acaoRegra" className={rotuloCampo}>Ação *</label>
                <select id="acaoRegra" name="acao" className={campo} defaultValue="marcar_lido">
                  <option value="marcar_lido">Dar por visto</option>
                  <option value="ignorar">Ignorar</option>
                  <option value="etiquetar">Etiquetar e dar por visto</option>
                  <option value="abrir_tarefa">Abrir tarefa</option>
                </select>
              </div>
              <div>
                <label htmlFor="etiquetaRegra" className={rotuloCampo}>Etiqueta (quando a ação é etiquetar)</label>
                <input id="etiquetaRegra" name="etiqueta" className={campo} maxLength={40} />
              </div>
            </div>
          </FormAcao>
        </div>
      </Bloco>
    </>
  );
}
