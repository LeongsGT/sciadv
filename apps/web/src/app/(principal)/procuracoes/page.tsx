import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  alterarProcuracao, avisarVencimentosAgora, criarProcuracao, desvincularProcessoDaProcuracao,
  revogarProcuracao, salvarValidadeDoDocumento, substabelecerProcuracao, vincularProcessoAProcuracao,
} from "@/app/acoes/procuracoes";
import { Carregando, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, type Poder, type Procuracao } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Procurações e poderes" };

// Procurações, poderes e validade de documento (backlog 421 e 432).
//
// A aba inicial é "O que falta" de propósito: a pergunta que o escritório erra de cabeça é "temos
// poderes neste processo?", e a resposta só serve se vier como lista do que fazer hoje.

const dataBr = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");

const ESTADOS: Record<string, string> = {
  rascunho: "rascunho", aguardando_assinatura: "aguardando assinatura", vigente: "vigente",
  revogada: "revogada", vencida: "vencida", substituida: "substituída",
};

/** Como a procuração aparece numa linha: é o estado de fato, não só o da coluna. */
function situacao(p: Procuracao): { texto: string; classe: string } {
  if (p.estado === "revogada") return { texto: "revogada", classe: "text-critico" };
  if (p.vencida) return { texto: "vencida", classe: "text-critico" };
  if (p.vale_hoje && p.dias_para_vencer !== null && p.dias_para_vencer <= 30) {
    return { texto: `vence em ${p.dias_para_vencer} dia(s)`, classe: "text-aviso" };
  }
  if (p.vale_hoje) return { texto: "vigente", classe: "text-ok" };
  return { texto: ESTADOS[p.estado] ?? p.estado, classe: "text-texto-suave" };
}

const quemRecebe = (p: Procuracao) =>
  p.outorgados.map((o) => (o.oab ? `${o.nome} (OAB ${o.oab}${o.uf ? `/${o.uf}` : ""})` : o.nome)).join(", ") || "—";

const ABAS = [
  { id: "falta", rotulo: "O que falta" },
  { id: "procuracoes", rotulo: "Procurações" },
  { id: "poderes", rotulo: "Poderes" },
  { id: "documentos", rotulo: "Documentos vencendo" },
] as const;

type Aba = (typeof ABAS)[number]["id"];
type Sp = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Sp> };

const s = (sp: Sp, nome: string) => (typeof sp[nome] === "string" ? (sp[nome] as string) : "");
const dias = (v: string, padrao = 30) => Math.min(365, Math.max(1, Number(v) || padrao));

export default function ProcuracoesPage({ searchParams }: Props) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Procurações e poderes</h1>
        <p className="text-sm text-texto-suave">
          Em que processo o escritório tem poderes, quais poderes são esses, e o que vence antes de alguém precisar
          usar. Procuração vencida não se conserta depois do ato praticado.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: Props) {
  const sp = await searchParams;
  const aba: Aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as Aba) : "falta";
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={`/procuracoes?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      <Suspense fallback={<Carregando />}>
        <Painel aba={aba} sp={sp} />
      </Suspense>
    </div>
  );
}

async function Painel({ aba, sp }: { aba: Aba; sp: Sp }) {
  // Sem try/catch aqui: o erro de carga sobe para o limite de erro de (principal), que é quem
  // consegue pegar a falha de um componente de servidor.
  if (aba === "procuracoes") {
    const id = s(sp, "id");
    return id ? <PainelUmaProcuracao id={id} /> : <PainelProcuracoes estado={s(sp, "estado")} />;
  }
  if (aba === "poderes") return <PainelPoderes />;
  if (aba === "documentos") return <PainelDocumentos dias={dias(s(sp, "dias"))} />;
  return <PainelOQueFalta dias={dias(s(sp, "dias"))} />;
}

// --- 421: o que falta ---------------------------------------------------------------------------

async function PainelOQueFalta({ dias: prazo }: { dias: number }) {
  const r = await api.oQueFaltaProcuracao(prazo);
  return (
    <>
      <Bloco
        titulo="Processo sem procuração que o cubra"
        descricao="Processo da carteira em que o escritório atua e não há procuração vigente, nem vinculada a ele nem geral do cliente."
      >
        {r.semProcuracao.length === 0 ? (
          <Vazio texto="Todos os processos da carteira estão cobertos por uma procuração vigente." />
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {r.semProcuracao.map((p) => (
              <li key={p.id} className="rounded-md border border-critico/50 bg-critico-fundo p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/processos/${p.id}`} className="font-medium underline">{p.numero}</Link>
                  <span className="text-xs text-texto-suave">{p.classe ?? "sem classe"}</span>
                </div>
                <p className="text-xs">
                  {p.clientes ?? "sem cliente marcado nas partes"}
                  {!p.clientes && " — sem cliente marcado, nem uma procuração geral o cobriria"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Bloco>

      <Bloco titulo={`Cobertura que vence nos próximos ${r.dias} dias`} descricao="Peça a procuração nova antes do vencimento: depois dele, o ato praticado pode ser questionado.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="falta" />
          <div>
            <label htmlFor="dias" className={rotuloCampo}>Olhar quantos dias à frente</label>
            <input id="dias" name="dias" type="number" min="1" max="365" className={campo} defaultValue={r.dias} />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver</button>
        </form>
        {r.vencendo.length === 0 ? (
          <Vazio texto="Nenhuma cobertura vencendo neste prazo." />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {r.vencendo.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-borda/50 py-1">
                <Link href={`/processos/${p.id}`} className="underline">{p.numero}</Link>
                <span className="text-xs text-aviso">
                  cobertura {p.cobertura === "geral" ? "pela procuração geral do cliente" : "pela procuração juntada"} até {dataBr(p.vence_em)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Bloco>

      <Bloco titulo="A carteira inteira">
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          {([
            ["Processos da carteira", r.resumo.processos, ""],
            ["Cobertos", r.resumo.cobertos, "text-ok"],
            ["Sem procuração", r.resumo.semProcuracao, r.resumo.semProcuracao ? "text-critico" : "text-ok"],
            ["Pela procuração geral", r.resumo.cobertosPorProcuracaoGeral, ""],
          ] as const).map(([rotulo, v, classe]) => (
            <div key={rotulo} className="rounded-md border border-borda bg-superficie p-3">
              <dt className="text-xs text-texto-suave">{rotulo}</dt>
              <dd className={`text-lg font-semibold ${classe}`}>{v}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-3">
          <FormAcao acao={avisarVencimentosAgora} rotulo="Conferir as validades e avisar agora" variante="secundario" className="flex items-center gap-2">{null}</FormAcao>
          <p className="mt-1 text-xs text-texto-suave">
            O aviso cai na caixa da sócia ou do sócio. A varredura também roda sozinha; isto é para não esperar.
            Só a sócia, o sócio ou a coordenação dispara.
          </p>
        </div>
      </Bloco>
    </>
  );
}

// --- 421: a lista e o cadastro ------------------------------------------------------------------

async function PainelProcuracoes({ estado }: { estado: string }) {
  const [r, clientes, poderes] = await Promise.all([
    api.procuracoes(estado ? { estado } : {}),
    api.clientes(),
    api.poderes(),
  ]);
  const lista = Array.isArray(clientes) ? clientes : [];
  return (
    <>
      <Bloco titulo="Procurações e substabelecimentos" descricao="A procuração geral cobre todos os processos do cliente; a restrita só os processos vinculados a ela.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="procuracoes" />
          <div>
            <label htmlFor="estado" className={rotuloCampo}>Estado</label>
            <select id="estado" name="estado" className={campo} defaultValue={estado}>
              <option value="">todos</option>
              {Object.entries(ESTADOS).map(([v, rotulo]) => <option key={v} value={v}>{rotulo}</option>)}
            </select>
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Filtrar</button>
        </form>
        {r.procuracoes.length === 0 ? (
          <Vazio texto="Nenhuma procuração cadastrada com este filtro." />
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {r.procuracoes.map((p) => {
              const sit = situacao(p);
              return (
                <li key={p.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link href={`/procuracoes?aba=procuracoes&id=${p.id}`} className="font-medium underline">
                      {p.outorgante ?? "outorgante sem nome"}
                    </Link>
                    <span className={`text-xs ${sit.classe}`}>{sit.texto}</span>
                  </div>
                  <p className="text-xs text-texto-suave">
                    {p.especie === "substabelecimento"
                      ? `substabelecimento ${p.com_reserva ? "com" : "sem"} reserva`
                      : "procuração"}
                    {" · "}
                    {p.abrangencia === "geral" ? "vale para todos os processos do cliente" : `${p.processos_vinculados} processo(s) vinculado(s)`}
                    {" · assinada em "}{dataBr(p.assinada_em)}
                    {" · "}{p.valida_ate ? `válida até ${dataBr(p.valida_ate)}` : "sem prazo de validade"}
                  </p>
                  <p className="text-xs">Para: {quemRecebe(p)}</p>
                  <p className="text-xs text-texto-suave">{p.poderes.length} poder(es) marcado(s)</p>
                  {p.revogacao_motivo && <p className="text-xs text-critico">Revogada em {dataBr(p.revogada_em)}: {p.revogacao_motivo}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Bloco>

      <Bloco
        titulo="Cadastrar procuração"
        descricao="Marque os poderes que constam do instrumento assinado, não os que se gostaria de ter: é esta lista que o sistema consulta antes de deixar substabelecer."
      >
        <FormAcao acao={criarProcuracao} rotulo="Cadastrar" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="pessoaId" className={rotuloCampo}>Cliente que outorga</label>
              <select id="pessoaId" name="pessoaId" className={campo} defaultValue="">
                <option value="">— não cadastrado (escreva o nome ao lado) —</option>
                {lista.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="outorganteNome" className={rotuloCampo}>Nome de quem outorga</label>
              <input id="outorganteNome" name="outorganteNome" className={campo} maxLength={200} />
              <p className="mt-1 text-xs text-texto-suave">Um dos dois é obrigatório: o cliente da lista ou o nome.</p>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="outorgados" className={rotuloCampo}>Para quem vão os poderes *</label>
              <textarea
                id="outorgados" name="outorgados" rows={3} required className={`${campo} font-mono text-xs`}
                placeholder={"Maria Souza | 123456 | SP\nJoão Lima"}
              />
              <p className="mt-1 text-xs text-texto-suave">Um por linha, no formato: nome | OAB | UF. Só o nome é obrigatório.</p>
            </div>
            <div>
              <label htmlFor="abrangencia" className={rotuloCampo}>Abrangência *</label>
              <select id="abrangencia" name="abrangencia" className={campo} defaultValue="geral">
                <option value="geral">Geral: todos os processos do cliente</option>
                <option value="processos">Restrita aos processos vinculados</option>
              </select>
            </div>
            <div>
              <label htmlFor="estadoNova" className={rotuloCampo}>Estado</label>
              <select id="estadoNova" name="estado" className={campo} defaultValue="vigente">
                <option value="vigente">Vigente (assinada e em mãos)</option>
                <option value="aguardando_assinatura">Aguardando assinatura</option>
                <option value="rascunho">Rascunho</option>
              </select>
            </div>
            <div>
              <label htmlFor="assinadaEm" className={rotuloCampo}>Assinada em</label>
              <input id="assinadaEm" name="assinadaEm" type="date" className={campo} />
            </div>
            <div>
              <label htmlFor="validaAte" className={rotuloCampo}>Válida até</label>
              <input id="validaAte" name="validaAte" type="date" className={campo} />
              <p className="mt-1 text-xs text-texto-suave">Em branco: sem prazo. Com data, o sistema avisa antes de vencer.</p>
            </div>
          </div>
          <CaixasDePoderes poderes={poderes} />
          <div>
            <label htmlFor="poderesTexto" className={rotuloCampo}>Outros poderes, como estão escritos no instrumento</label>
            <textarea id="poderesTexto" name="poderesTexto" rows={3} maxLength={4000} className={campo} />
          </div>
          <div>
            <label htmlFor="observacao" className={rotuloCampo}>Observação</label>
            <input id="observacao" name="observacao" className={campo} maxLength={2000} />
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}

/** As caixas dos poderes, com os especiais do art. 105 do CPC separados dos gerais. */
function CaixasDePoderes({ poderes, marcados = [] }: {
  poderes: { gerais: Poder[]; especiais: Poder[]; observacao: string };
  marcados?: string[];
}) {
  const grupo = (titulo: string, itens: Poder[], aviso: string) => (
    <fieldset className="rounded-md border border-borda p-3">
      <legend className="px-1 text-xs font-medium">{titulo}</legend>
      <p className="mb-2 text-xs text-texto-suave">{aviso}</p>
      <ul className="flex flex-col gap-1.5 text-sm">
        {itens.map((p) => (
          <li key={p.codigo}>
            <label className="flex items-start gap-2">
              <input type="checkbox" name="poderes" value={p.codigo} className="mt-1" defaultChecked={marcados.includes(p.codigo)} />
              <span>
                {p.rotulo} <span className="text-xs text-texto-suave">({p.base})</span>
                <span className="block text-xs text-texto-suave">{p.explicacao}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
  return (
    <div className="flex flex-col gap-3">
      {grupo("Poderes gerais", poderes.gerais, "A cláusula geral e o que é praxe constar junto dela.")}
      {grupo("Poderes especiais do art. 105 do CPC", poderes.especiais, "Cada um precisa de cláusula específica: sem ela, o ato praticado pode ser desfeito.")}
      <p className="text-xs text-texto-suave">{poderes.observacao}</p>
    </div>
  );
}

// --- 421: uma procuração, com os processos e o substabelecimento ---------------------------------

async function PainelUmaProcuracao({ id }: { id: string }) {
  const [d, processos] = await Promise.all([api.procuracao(id), api.processos()]);
  const sit = situacao(d);
  const podeSubstabelecer = d.estado === "vigente" && !d.vencida;
  return (
    <>
      <Link href="/procuracoes?aba=procuracoes" className="text-sm underline">Voltar à lista</Link>

      <Bloco
        titulo={`${d.outorgante ?? "Outorgante sem nome"} — ${d.especie === "substabelecimento" ? `substabelecimento ${d.com_reserva ? "com" : "sem"} reserva` : "procuração"}`}
        descricao={d.abrangencia === "geral" ? "Abrangência geral: vale para todos os processos deste cliente." : "Restrita: vale só nos processos vinculados abaixo."}
      >
        <p className="text-sm">
          Estado: <strong className={sit.classe}>{sit.texto}</strong> · assinada em {dataBr(d.assinada_em)} ·{" "}
          {d.valida_ate ? `válida até ${dataBr(d.valida_ate)}` : "sem prazo de validade"}
        </p>
        <p className="mt-1 text-sm">Para: {quemRecebe(d)}</p>
        {d.revogacao_motivo && (
          <p className="mt-1 text-sm text-critico">Revogada em {dataBr(d.revogada_em)}: {d.revogacao_motivo}</p>
        )}
        <ul className="mt-2 flex flex-col gap-0.5 text-xs text-texto-suave">
          {d.poderes.map((p) => <li key={p}>{p.replace(/_/g, " ")}</li>)}
        </ul>
        {d.poderes_texto && <p className="mt-2 whitespace-pre-wrap text-xs">{d.poderes_texto}</p>}
        {d.observacao && <p className="mt-2 text-xs text-texto-suave">{d.observacao}</p>}
      </Bloco>

      <Bloco titulo="Processos em que esta procuração foi juntada">
        {d.processos.length === 0 ? (
          <Vazio texto={d.abrangencia === "geral" ? "Nenhum vínculo — e, sendo geral, ela não precisa de nenhum." : "Nenhum processo vinculado: assim ela não cobre nada."} />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {d.processos.map((p) => (
              <li key={p.processo_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-borda/50 py-1">
                <span>
                  <Link href={`/processos/${p.processo_id}`} className="underline">{p.numero}</Link>
                  <span className="text-xs text-texto-suave"> · {p.classe ?? "sem classe"} · juntada em {dataBr(p.juntada_em)}</span>
                </span>
                <FormAcao acao={desvincularProcessoDaProcuracao} rotulo="Desfazer o vínculo" variante="perigo" className="flex items-center gap-2">
                  <input type="hidden" name="id" value={d.id} />
                  <input type="hidden" name="processoId" value={p.processo_id} />
                </FormAcao>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3">
          <FormAcao acao={vincularProcessoAProcuracao} rotulo="Vincular" limparAoSalvar>
            <input type="hidden" name="id" value={d.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="processoId" className={rotuloCampo}>Processo *</label>
                <select id="processoId" name="processoId" className={campo} required defaultValue="">
                  <option value="" disabled>escolha</option>
                  {processos.map((pr) => (
                    <option key={pr.id} value={pr.id}>{pr.numero_cnj}{pr.clientes ? ` · ${pr.clientes}` : ""}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="juntadaEm" className={rotuloCampo}>Juntada em</label>
                <input id="juntadaEm" name="juntadaEm" type="date" className={campo} />
              </div>
            </div>
          </FormAcao>
        </div>
      </Bloco>

      {d.substabelecimentos.length > 0 && (
        <Bloco titulo="Substabelecimentos que saíram desta procuração" descricao="Revogar a procuração não derruba estes: cada um se revoga por si.">
          <ul className="flex flex-col gap-1 text-sm">
            {d.substabelecimentos.map((x) => (
              <li key={x.id} className="border-b border-borda/50 py-1">
                <Link href={`/procuracoes?aba=procuracoes&id=${x.id}`} className="underline">
                  {x.outorgados.map((o) => o.nome).join(", ") || "sem outorgado"}
                </Link>
                <span className="text-xs text-texto-suave">
                  {" "}· {x.com_reserva ? "com" : "sem"} reserva · {ESTADOS[x.estado] ?? x.estado}
                  {x.vencida ? " · vencido" : ""} · assinado em {dataBr(x.assinada_em)}
                </span>
              </li>
            ))}
          </ul>
        </Bloco>
      )}

      {podeSubstabelecer ? (
        <Bloco
          titulo="Substabelecer"
          descricao="Com reserva, quem substabeleceu continua no caso; sem reserva, sai dele. Deixando os poderes em branco, passam os mesmos da origem — nunca mais do que ela tem."
        >
          <FormAcao acao={substabelecerProcuracao} rotulo="Substabelecer">
            <input type="hidden" name="id" value={d.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="comReserva" className={rotuloCampo}>Reserva de poderes *</label>
                <select id="comReserva" name="comReserva" className={campo} required defaultValue="">
                  <option value="" disabled>escolha</option>
                  <option value="sim">Com reserva</option>
                  <option value="nao">Sem reserva</option>
                </select>
              </div>
              <div>
                <label htmlFor="validaAteSub" className={rotuloCampo}>Válido até</label>
                <input id="validaAteSub" name="validaAte" type="date" className={campo} max={d.valida_ate ?? undefined} />
                <p className="mt-1 text-xs text-texto-suave">
                  {d.valida_ate ? `Não pode passar de ${dataBr(d.valida_ate)}, a validade da origem.` : "Em branco: segue a validade da origem."}
                </p>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="outorgadosSub" className={rotuloCampo}>Para quem *</label>
                <textarea
                  id="outorgadosSub" name="outorgados" rows={2} required className={`${campo} font-mono text-xs`}
                  placeholder={"Ana Prado | 654321 | MG"}
                />
                <p className="mt-1 text-xs text-texto-suave">Um por linha: nome | OAB | UF.</p>
              </div>
              <div>
                <label htmlFor="assinadaEmSub" className={rotuloCampo}>Assinado em</label>
                <input id="assinadaEmSub" name="assinadaEm" type="date" className={campo} />
              </div>
              <div>
                <label htmlFor="observacaoSub" className={rotuloCampo}>Observação</label>
                <input id="observacaoSub" name="observacao" className={campo} maxLength={2000} />
              </div>
            </div>
            <fieldset className="rounded-md border border-borda p-3">
              <legend className="px-1 text-xs font-medium">Poderes a passar adiante</legend>
              <p className="mb-2 text-xs text-texto-suave">Em branco, vão todos os da origem. Marcado, vale o que foi marcado.</p>
              <ul className="flex flex-col gap-1 text-sm">
                {d.poderes.map((p) => (
                  <li key={p}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="poderes" value={p} />
                      {p.replace(/_/g, " ")}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          </FormAcao>
        </Bloco>
      ) : (
        <Bloco titulo="Substabelecer">
          <p className="text-sm text-texto-suave">
            {d.estado === "revogada"
              ? "Esta procuração foi revogada: não há poderes a substabelecer. Peça uma procuração nova ao cliente."
              : d.vencida
                ? "Esta procuração está vencida: não há poderes a substabelecer."
                : "Só se substabelece procuração vigente."}
          </p>
        </Bloco>
      )}

      {d.estado !== "revogada" && (
        <>
          <Bloco titulo="Corrigir o estado ou a validade" descricao="Procuração prorrogada muda de validade aqui; revogar tem formulário próprio, porque exige motivo.">
            <FormAcao acao={alterarProcuracao} rotulo="Guardar">
              <input type="hidden" name="id" value={d.id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="estadoAlt" className={rotuloCampo}>Estado</label>
                  <select id="estadoAlt" name="estado" className={campo} defaultValue={d.estado}>
                    {Object.entries(ESTADOS).filter(([v]) => v !== "revogada").map(([v, rotulo]) => (
                      <option key={v} value={v}>{rotulo}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="validaAteAlt" className={rotuloCampo}>Válida até</label>
                  <input id="validaAteAlt" name="validaAte" type="date" className={campo} defaultValue={d.valida_ate ?? ""} />
                  <p className="mt-1 text-xs text-texto-suave">Apagar o campo tira o prazo de validade.</p>
                </div>
              </div>
            </FormAcao>
          </Bloco>

          <Bloco titulo="Revogar" descricao="O motivo fica na trilha de auditoria. Os substabelecimentos que saíram daqui continuam de pé e precisam ser revogados um a um.">
            <FormAcao acao={revogarProcuracao} rotulo="Revogar" variante="perigo">
              <input type="hidden" name="id" value={d.id} />
              <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                <div>
                  <label htmlFor="motivo" className={rotuloCampo}>Motivo *</label>
                  <input id="motivo" name="motivo" className={campo} required minLength={3} maxLength={1000}
                         placeholder="Ex.: cliente encerrou o contrato" />
                </div>
                <div>
                  <label htmlFor="revogadaEm" className={rotuloCampo}>Revogada em</label>
                  <input id="revogadaEm" name="revogadaEm" type="date" className={campo} />
                </div>
              </div>
            </FormAcao>
          </Bloco>
        </>
      )}
    </>
  );
}

// --- 421: a lista de poderes --------------------------------------------------------------------

async function PainelPoderes() {
  const r = await api.poderes();
  const tabela = (titulo: string, descricao: string, itens: Poder[]) => (
    <Bloco titulo={titulo} descricao={descricao}>
      <ul className="flex flex-col gap-2 text-sm">
        {itens.map((p) => (
          <li key={p.codigo} className="border-b border-borda/50 pb-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">{p.rotulo}</span>
              <span className={`text-xs ${p.base === "praxe" ? "text-texto-suave" : "text-ok"}`}>{p.base}</span>
            </div>
            <p className="text-xs text-texto-suave">{p.explicacao}</p>
          </li>
        ))}
      </ul>
    </Bloco>
  );
  return (
    <>
      {!r.exaustiva && (
        <div className="rounded-lg border border-aviso/50 bg-aviso-fundo px-4 py-3 text-sm">
          Esta lista não é exaustiva: ela não cobre tudo que uma procuração pode conter. {r.observacao}
        </div>
      )}
      {tabela(
        "Poderes especiais do art. 105 do CPC",
        "É a falta de um deles que invalida o ato praticado, por isso ficam em lista própria e não misturados na cláusula geral.",
        r.especiais,
      )}
      {tabela(
        "Poderes gerais",
        "A cláusula ad judicia e as que são praxe constar junto dela. Veja a base de cada uma: lei não é a mesma coisa que praxe.",
        r.gerais,
      )}
    </>
  );
}

// --- 432: documentos com validade ---------------------------------------------------------------

async function PainelDocumentos({ dias: prazo }: { dias: number }) {
  const r = await api.documentosVencendo(prazo);
  const vencidos = r.documentos.filter((d) => d.vencido);
  const vencendo = r.documentos.filter((d) => !d.vencido);
  return (
    <>
      <Bloco titulo="Documento já vencido" descricao="Certidão e documento vencidos não servem para instruir o processo.">
        {vencidos.length === 0 ? (
          <Vazio texto="Nenhum documento vencido." />
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {vencidos.map((d) => (
              <li key={d.id} className="rounded-md border border-critico/50 bg-critico-fundo p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{d.descricao ?? d.nome_arquivo}</span>
                  <span className="text-xs text-critico">venceu em {dataBr(d.valido_ate)}</span>
                </div>
                <p className="text-xs">
                  {d.tipo}
                  {d.pessoa ? ` · ${d.pessoa}` : ""}
                  {d.numero ? ` · ${d.numero}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Bloco>

      <Bloco titulo={`Vence nos próximos ${r.dias} dias`} descricao="Peça a via nova antes de precisar dela.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="documentos" />
          <div>
            <label htmlFor="diasDoc" className={rotuloCampo}>Olhar quantos dias à frente</label>
            <input id="diasDoc" name="dias" type="number" min="1" max="365" className={campo} defaultValue={r.dias} />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver</button>
        </form>
        {vencendo.length === 0 ? (
          <Vazio texto="Nenhum documento vencendo neste prazo." />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {vencendo.map((d) => (
              <li key={d.id} className="border-b border-borda/50 py-1">
                <span className="font-medium">{d.descricao ?? d.nome_arquivo}</span>
                <span className="text-xs text-texto-suave">
                  {" "}· {d.tipo} · vence em {dataBr(d.valido_ate)} ({d.dias_para_vencer} dia(s))
                  {d.pessoa ? ` · ${d.pessoa}` : ""}
                  {d.numero ? ` · ${d.numero}` : ""}
                  {d.validade_avisada_em ? ` · avisado em ${dataBr(d.validade_avisada_em)}` : " · ainda não avisado"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Bloco>

      <Bloco
        titulo="Gravar a validade de um documento"
        descricao="Sem validade gravada, o documento não é vigiado. O identificador sai da tela de Documentos."
      >
        <FormAcao acao={salvarValidadeDoDocumento} rotulo="Gravar validade">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="documentoId" className={rotuloCampo}>Identificador do documento *</label>
              <input id="documentoId" name="documentoId" className={`${campo} font-mono`} required />
            </div>
            <div>
              <label htmlFor="validoAte" className={rotuloCampo}>Vale até</label>
              <input id="validoAte" name="validoAte" type="date" className={campo} />
              <p className="mt-1 text-xs text-texto-suave">Em branco: apaga a validade e o documento deixa de ser vigiado.</p>
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}
