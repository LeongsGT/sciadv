import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { criarOrcamentoCaso, enviarContratoParaAssinar, enviarSatisfacaoAgora, fecharReuniaoCarteira, marcarReuniaoCarteira, moverOrcamentoCaso, pedirAprovacaoCliente, registrarDecisaoCliente } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";
import { termo as termoTela } from "@/lib/vocabulario";
import { CadastroArea } from "../areas/_registro";

export const metadata: Metadata = { title: "Cliente empresa" };

// Cliente empresa e departamento jurídico (backlog 386 a 400): as diretrizes dele, o orçamento
// aprovado, o prazo combinado medido, o que espera autorização, a contingência no padrão do balanço
// dele, a reunião de carteira e a satisfação por caso.

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const horas = (v: number) => `${String(Math.round(v * 100) / 100).replace(".", ",")}h`;

const ABAS = [
  { id: "orcamentos", rotulo: "Orçamentos" },
  { id: "aprovacoes", rotulo: "Aprovações" },
  { id: "prazo", rotulo: "Prazo combinado" },
  { id: "contingencia", rotulo: "Contingência" },
  { id: "reunioes", rotulo: "Reunião de carteira" },
  { id: "satisfacao", rotulo: "Satisfação" },
  { id: "contratos", rotulo: "Contratos" },
  { id: "diretrizes", rotulo: "Diretrizes" },
] as const;

const TIPO_APROVACAO = [
  ["recurso", "Recorrer"], ["acordo", "Fazer acordo"], ["despesa", "Gastar"], ["peca", "Enviar peça"], ["outro", "Outro"],
] as const;

/** No modo jurídico interno (397) a mesma tela é a das áreas da empresa: aprovações, custos e externos. */
async function TituloEmpresa() {
  const eu = await api.eu().catch(() => null);
  return <h1 className="text-2xl font-semibold tracking-tight">{termoTela("clienteEmpresa", eu?.juridicoInterno)}</h1>;
}

export default function Empresa({ searchParams }: PageProps<"/empresa">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <Suspense fallback={<h1 className="text-2xl font-semibold tracking-tight">Cliente empresa</h1>}><TituloEmpresa /></Suspense>
        <p className="text-sm text-texto-suave">
          O cliente empresa quer dizer o que paga, aprovar antes, autorizar o que importa e cobrar prazo. É isto que fica aqui.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/empresa">["searchParams"] }) {
  const sp = await searchParams;
  const cliente = typeof sp.cliente === "string" ? sp.cliente : undefined;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "orcamentos";
  let clientes;
  try {
    clientes = await api.clientesEmpresa();
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar os clientes empresa."} />;
  }
  const atual = clientes.find((c) => c.id === cliente);

  return (
    <div className="flex flex-col gap-4">
      <Bloco titulo="Clientes empresa" descricao="Pessoa jurídica cadastrada como cliente. O que está pendente em cada um aparece na linha.">
        {clientes.length === 0
          ? <Vazio texto="Nenhum cliente pessoa jurídica cadastrado ainda." />
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                    <th className="py-2 pr-3 font-medium">Cliente</th>
                    <th className="py-2 pr-3 font-medium">Processos</th>
                    <th className="py-2 pr-3 font-medium">Demandas abertas</th>
                    <th className="py-2 pr-3 font-medium">Esperando autorização</th>
                    <th className="py-2 font-medium">Diretrizes</th>
                  </tr>
                </thead>
                <tbody>
                  {clientes.map((c) => (
                    <tr key={c.id} className={`border-b border-borda/50 ${atual?.id === c.id ? "bg-destaque/5" : ""}`}>
                      <td className="py-2 pr-3">
                        <Link href={`/empresa?cliente=${c.id}&aba=${aba}`} className="underline">{c.nome}</Link>
                      </td>
                      <td className="py-2 pr-3">{c.processos}</td>
                      <td className="py-2 pr-3">{c.demandas_abertas}</td>
                      <td className={`py-2 pr-3 ${c.aprovacoes_pendentes > 0 ? "font-medium text-aviso" : ""}`}>{c.aprovacoes_pendentes}</td>
                      <td className="py-2">{c.diretrizes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Bloco>

      {!atual
        ? <Vazio texto="Escolha um cliente acima para ver o orçamento, o prazo combinado e o resto." />
        : (
          <>
            <nav className="flex flex-wrap gap-2">
              {ABAS.map((a) => (
                <Link
                  key={a.id}
                  href={`/empresa?cliente=${atual.id}&aba=${a.id}`}
                  className={`rounded-md border px-3 py-1.5 text-sm ${
                    aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
                  }`}
                >
                  {a.rotulo}
                </Link>
              ))}
            </nav>
            <Suspense fallback={<Carregando />}>
              <Painel id={atual.id} nome={atual.nome} aba={aba} />
            </Suspense>
          </>
        )}
    </div>
  );
}

async function Painel({ id, nome, aba }: { id: string; nome: string; aba: (typeof ABAS)[number]["id"] }) {
  if (aba === "orcamentos") return <Orcamentos id={id} nome={nome} />;
  if (aba === "aprovacoes") return <Aprovacoes id={id} nome={nome} />;
  if (aba === "prazo") return <Prazo id={id} />;
  if (aba === "contingencia") return <Contingencia id={id} />;
  if (aba === "reunioes") return <Reunioes id={id} />;
  if (aba === "satisfacao") return <Satisfacao id={id} />;
  if (aba === "contratos") return <Contratos id={id} />;
  return <Diretrizes id={id} />;
}

async function Orcamentos({ id, nome }: { id: string; nome: string }) {
  let lista;
  try {
    lista = await api.orcamentosCaso(id);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "O orçamento é financeiro: precisa da permissão."} />;
  }
  return (
    <>
      <Bloco titulo="Orçamentos do caso" descricao="O aprovado contra o realizado. O aviso sai quando o trabalho chega no percentual combinado.">
        {lista.length === 0
          ? <Vazio texto={`Nenhum orçamento para ${nome}.`} />
          : (
            <ul className="flex flex-col gap-2">
              {lista.map((o) => (
                <li key={o.id} className="rounded-md border border-borda bg-superficie p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{o.titulo}</span>
                    <span className="text-xs text-texto-suave">{o.estado}{o.numero_cnj ? ` · ${o.numero_cnj}` : ""}</span>
                  </div>
                  <p className={`mt-1 text-xs ${o.situacao.passou ? "text-critico" : o.situacao.avisar ? "text-aviso" : "text-texto-suave"}`}>
                    {o.situacao.recado}
                  </p>
                  {o.aprovado_em && (
                    <p className="text-xs text-ok">
                      Aprovado por {o.aprovado_por ?? "—"} em {dataBr(o.aprovado_em)}.
                    </p>
                  )}
                  {o.estado === "rascunho" && (
                    <div className="mt-2">
                      <FormAcao acao={moverOrcamentoCaso} rotulo="Mandar ao cliente" variante="secundario" className="flex items-center gap-2">
                        <input type="hidden" name="id" value={o.id} />
                        <input type="hidden" name="estado" value="enviado" />
                      </FormAcao>
                    </div>
                  )}
                  {o.estado === "enviado" && (
                    <div className="mt-2">
                      <FormAcao acao={moverOrcamentoCaso} rotulo="Registrar aprovação" className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="id" value={o.id} />
                        <input type="hidden" name="estado" value="aprovado" />
                        <div>
                          <label htmlFor={`ap-${o.id}`} className={rotuloCampo}>Quem aprovou, do lado do cliente *</label>
                          <input id={`ap-${o.id}`} name="aprovadoPor" className={campo} required maxLength={160} />
                        </div>
                      </FormAcao>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Novo orçamento" descricao="Informe as horas previstas, o valor, ou os dois. É o que o cliente aprova antes de o trabalho começar.">
        <FormAcao acao={criarOrcamentoCaso} rotulo="Guardar orçamento" limparAoSalvar>
          <input type="hidden" name="pessoaId" value={id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="titulo" className={rotuloCampo}>Título *</label>
              <input id="titulo" name="titulo" className={campo} required maxLength={200} />
            </div>
            <div>
              <label htmlFor="horasPrevistas" className={rotuloCampo}>Horas previstas</label>
              <input id="horasPrevistas" name="horasPrevistas" type="number" step="0.25" min="0.25" className={campo} />
            </div>
            <div>
              <label htmlFor="valorPrevisto" className={rotuloCampo}>Valor previsto</label>
              <input id="valorPrevisto" name="valorPrevisto" type="number" step="0.01" min="0.01" className={campo} />
            </div>
            <div>
              <label htmlFor="avisoPct" className={rotuloCampo}>Avisar em (% do aprovado)</label>
              <input id="avisoPct" name="avisoPct" type="number" min="10" max="200" className={campo} defaultValue={80} />
            </div>
            <div>
              <label htmlFor="processoId" className={rotuloCampo}>Processo (opcional)</label>
              <input id="processoId" name="processoId" className={campo} placeholder="identificador do processo" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="escopo" className={rotuloCampo}>Escopo</label>
              <textarea id="escopo" name="escopo" rows={2} maxLength={4000} className={campo} />
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}

async function Aprovacoes({ id, nome }: { id: string; nome: string }) {
  const lista = await api.aprovacoesCliente({ pessoaId: id });
  const pendentes = lista.filter((a) => a.estado === "pendente");
  return (
    <>
      <Bloco titulo="Esperando a palavra do cliente" descricao="O cliente responde pelo portal dele; a resposta por telefone é registrada aqui.">
        {pendentes.length === 0
          ? <Vazio texto="Nada esperando autorização." />
          : (
            <ul className="flex flex-col gap-2">
              {pendentes.map((a) => (
                <li key={a.id} className="rounded-md border border-aviso/50 bg-aviso-fundo p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{a.titulo}</span>
                    <span className="text-xs">{a.tipo}{a.valor !== null ? ` · ${reais(a.valor)}` : ""}</span>
                  </div>
                  {a.justificativa && <p className="mt-1 text-xs">{a.justificativa}</p>}
                  <p className="text-xs text-texto-suave">pedida em {dataBr(a.pedida_em)} por {a.pedida_por}{a.prazo ? ` · serve até ${dataBr(a.prazo)}` : ""}</p>
                  <div className="mt-2">
                    <FormAcao acao={registrarDecisaoCliente} rotulo="Registrar resposta" className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      <div>
                        <label htmlFor={`est-${a.id}`} className={rotuloCampo}>Resposta</label>
                        <select id={`est-${a.id}`} name="estado" className={campo} defaultValue="aprovada">
                          <option value="aprovada">Aprovou</option>
                          <option value="recusada">Recusou</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`qui-${a.id}`} className={rotuloCampo}>Quem decidiu *</label>
                        <input id={`qui-${a.id}`} name="decididaPor" className={campo} required maxLength={160} />
                      </div>
                    </FormAcao>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Pedir autorização" descricao="O SciAdv diz se a diretriz do cliente realmente exige — pedir o que ele não pediu atrasa o caso de graça.">
        <FormAcao acao={pedirAprovacaoCliente} rotulo="Pedir" limparAoSalvar>
          <input type="hidden" name="pessoaId" value={id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tipoAprov" className={rotuloCampo}>O que vai fazer *</label>
              <select id="tipoAprov" name="tipo" className={campo} defaultValue="recurso">
                {TIPO_APROVACAO.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="valorAprov" className={rotuloCampo}>Valor (quando houver)</label>
              <input id="valorAprov" name="valor" type="number" step="0.01" min="0" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="tituloAprov" className={rotuloCampo}>Título *</label>
              <input id="tituloAprov" name="titulo" className={campo} required maxLength={200} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="justAprov" className={rotuloCampo}>Justificativa</label>
              <textarea id="justAprov" name="justificativa" rows={2} maxLength={4000} className={campo} />
            </div>
            <div>
              <label htmlFor="prazoAprov" className={rotuloCampo}>A resposta serve até</label>
              <input id="prazoAprov" name="prazo" type="date" className={campo} />
            </div>
            <div>
              <label htmlFor="procAprov" className={rotuloCampo}>Processo (opcional)</label>
              <input id="procAprov" name="processoId" className={campo} placeholder="identificador do processo" />
            </div>
          </div>
        </FormAcao>
      </Bloco>

      <Bloco titulo="Já decididas" descricao={`Histórico das autorizações de ${nome}.`}>
        {lista.filter((a) => a.estado !== "pendente").length === 0
          ? <Vazio texto="Nenhuma decisão registrada ainda." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {lista.filter((a) => a.estado !== "pendente").map((a) => (
                <li key={a.id} className="border-b border-borda/50 py-1">
                  <span className={a.estado === "aprovada" ? "text-ok" : "text-critico"}>{a.estado}</span>
                  {" "}· {a.titulo}
                  <span className="text-xs text-texto-suave"> · {a.decidida_por ?? "—"} em {dataBr(a.decidida_em)}</span>
                  {a.resposta && <div className="text-xs text-texto-suave">{a.resposta}</div>}
                </li>
              ))}
            </ul>
          )}
      </Bloco>
    </>
  );
}

async function Prazo({ id }: { id: string }) {
  const r = await api.prazoCombinado(id, 90);
  return (
    <Bloco titulo="Prazo de resposta combinado" descricao="Medido no relógio do expediente, se foi assim que vocês combinaram. É o mesmo número que o cliente vê no portal dele.">
      {r.aviso
        ? <Vazio texto={r.aviso} />
        : (
          <div className="flex flex-col gap-3">
            {r.apuracao.map((a) => (
              <div key={a.tipo} className="rounded-md border border-borda bg-superficie p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{a.tipo}</span>
                  <span className="text-xs text-texto-suave">
                    resposta em {a.horasResposta}h{a.horasEntrega !== null ? ` · entrega em ${a.horasEntrega}h` : ""}
                  </span>
                </div>
                <p className="mt-1">
                  Resposta: {a.respondidasNoPrazo} de {a.respondidas} no prazo
                  {a.acertoResposta !== null && <strong className={a.acertoResposta >= 90 ? " text-ok" : a.acertoResposta >= 70 ? " text-aviso" : " text-critico"}> ({a.acertoResposta}%)</strong>}
                  {a.semResposta > 0 && <span className="text-critico"> · {a.semResposta} sem resposta nenhuma</span>}
                </p>
                {a.horasEntrega !== null && (
                  <p>Entrega: {a.entreguesNoPrazo} de {a.entregues} no prazo{a.acertoEntrega !== null ? ` (${a.acertoEntrega}%)` : ""}</p>
                )}
                {a.fora.length > 0 && (
                  <>
                    <div className="mt-2 text-xs font-medium">Os que estouraram</div>
                    <ul className="flex flex-col gap-0.5 text-xs text-texto-suave">
                      {a.fora.map((f) => (
                        <li key={`${f.id}-${f.o_que}`}>{f.titulo} — {f.o_que} em {horas(f.horasGastas)}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
    </Bloco>
  );
}

async function Contingencia({ id }: { id: string }) {
  let r;
  try {
    r = await api.contingenciaCliente(id);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "A contingência é financeiro: precisa da permissão."} />;
  }
  return (
    <Bloco titulo="Contingência no padrão do cliente" descricao={`Data de corte: ${dataBr(r.dataCorte)}. Os rótulos e a regra de provisão são os que o balanço dele usa.`}>
      {r.observacao && <p className="mb-3 text-sm">{r.observacao}</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
            <th className="py-2 pr-3 font-medium">Classificação do cliente</th>
            <th className="py-2 pr-3 font-medium">Processos</th>
            <th className="py-2 pr-3 font-medium">Valor</th>
            <th className="py-2 font-medium">Provisiona</th>
          </tr>
        </thead>
        <tbody>
          {r.linhas.map((l) => (
            <tr key={l.risco} className="border-b border-borda/50">
              <td className="py-2 pr-3">{l.rotulo} <span className="text-xs text-texto-suave">({l.risco})</span></td>
              <td className="py-2 pr-3">{l.processos}</td>
              <td className="py-2 pr-3">{reais(l.valor)}</td>
              <td className="py-2">{l.provisiona ? "sim" : "só informa"}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="py-2 pr-3">Provisionado</td>
            <td />
            <td className="py-2 pr-3">{reais(r.totalProvisionado)}</td>
            <td />
          </tr>
          <tr>
            <td className="py-2 pr-3">Apenas informado em nota</td>
            <td />
            <td className="py-2 pr-3">{reais(r.totalInformado)}</td>
            <td />
          </tr>
        </tbody>
      </table>
      {!r.padraoDoCliente && (
        <p className="mt-3 text-xs text-texto-suave">
          Este cliente ainda não tem o mapa dele cadastrado: estão valendo os rótulos padrão. Cadastre em Áreas → Contingência no padrão do cliente.
        </p>
      )}
    </Bloco>
  );
}

async function Reunioes({ id }: { id: string }) {
  const [lista, pauta] = await Promise.all([api.reunioesCarteira(id), api.pautaCarteira(id)]);
  const aberta = lista.find((r) => !r.realizada_em);
  return (
    <>
      <Bloco titulo="A pauta de hoje" descricao="Tirada do sistema: o que foi decidido, o que vem, o que espera o cliente e o que ficou da última conversa.">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {[
            ["Decididos nos últimos 90 dias", pauta.decididos.length],
            ["Audiências marcadas", pauta.audiencias.length],
            ["Esperando autorização", pauta.aprovacoesPendentes.length],
            ["Demandas abertas", pauta.demandasAbertas.length],
            ["Orçamentos aprovados em curso", pauta.orcamentosNoLimite.length],
            ["Compromissos da última reunião em aberto", pauta.compromissosAnteriores.length],
          ].map(([rotulo, n]) => (
            <div key={String(rotulo)} className="rounded-md border border-borda bg-superficie p-3">
              <dt className="text-xs text-texto-suave">{rotulo}</dt>
              <dd className="text-lg font-semibold">{n}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-3">
          <FormAcao acao={marcarReuniaoCarteira} rotulo="Marcar reunião com esta pauta">
            <input type="hidden" name="pessoaId" value={id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="dataHora" className={rotuloCampo}>Data e hora *</label>
                <input id="dataHora" name="dataHora" type="datetime-local" className={campo} required />
              </div>
              <div>
                <label htmlFor="participantes" className={rotuloCampo}>Participantes</label>
                <input id="participantes" name="participantes" className={campo} maxLength={2000} />
              </div>
            </div>
          </FormAcao>
        </div>
      </Bloco>

      {aberta && (
        <Bloco titulo="Fechar a reunião" descricao="Cada compromisso nosso vira tarefa com responsável e prazo. É isso que faz a reunião valer a pena.">
          <FormAcao acao={fecharReuniaoCarteira} rotulo="Guardar ata e gerar as tarefas">
            <input type="hidden" name="id" value={aberta.id} />
            <div>
              <label htmlFor="ata" className={rotuloCampo}>Ata</label>
              <textarea id="ata" name="ata" rows={4} maxLength={20_000} className={campo} />
            </div>
            <div>
              <label htmlFor="compromissos" className={rotuloCampo}>
                Compromissos — um por linha, no formato: o que | nosso ou cliente | AAAA-MM-DD
              </label>
              <textarea id="compromissos" name="compromissos" rows={4} className={campo}
                placeholder={"Mandar a minuta revisada | nosso | 2026-04-20\nEnviar o organograma | cliente | 2026-04-15"} />
            </div>
            <div>
              <label htmlFor="responsavelId" className={rotuloCampo}>Responsável pelas tarefas nossas (vazio = você)</label>
              <input id="responsavelId" name="responsavelId" className={campo} placeholder="identificador da pessoa" />
            </div>
          </FormAcao>
        </Bloco>
      )}

      <Bloco titulo="Reuniões anteriores">
        {lista.length === 0
          ? <Vazio texto="Nenhuma reunião de carteira marcada." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {lista.map((r) => (
                <li key={r.id} className="border-b border-borda/50 py-1">
                  {new Date(r.data_hora).toLocaleString("pt-BR")}
                  <span className="text-xs text-texto-suave">
                    {" "}· {r.compromissos} compromisso(s){r.abertos > 0 ? `, ${r.abertos} em aberto` : ""}
                    {r.realizada_em ? " · realizada" : " · a realizar"}
                  </span>
                  {r.ata && <div className="text-xs text-texto-suave">{r.ata.slice(0, 200)}</div>}
                </li>
              ))}
            </ul>
          )}
      </Bloco>
    </>
  );
}

async function Satisfacao({ id }: { id: string }) {
  const r = await api.satisfacaoEmpresa(id, 12);
  return (
    <Bloco titulo="Satisfação por caso e por período" descricao="Sai das pesquisas enviadas ao cliente. Por caso, para saber onde doeu; por período, para saber se está melhorando.">
      {r.aviso
        ? <Vazio texto={r.aviso} />
        : (
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-xs text-texto-suave">{r.respondidas} de {r.enviadas} pesquisa(s) respondida(s) nos últimos {r.meses} meses.</p>
            {r.porPeriodo.length > 0 && (
              <table className="w-full">
                <thead>
                  <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                    <th className="py-2 pr-3 font-medium">Mês</th>
                    <th className="py-2 pr-3 font-medium">Respostas</th>
                    <th className="py-2 pr-3 font-medium">Média</th>
                    <th className="py-2 font-medium">NPS</th>
                  </tr>
                </thead>
                <tbody>
                  {r.porPeriodo.map((p) => (
                    <tr key={String(p.mes)} className="border-b border-borda/50">
                      <td className="py-1.5 pr-3">{String(p.mes)}</td>
                      <td className="py-1.5 pr-3">{String(p.respostas)}</td>
                      <td className="py-1.5 pr-3">{String(p.media)}</td>
                      <td className="py-1.5">{String(p.nps)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {r.porCaso.length > 0 && (
              <>
                <div className="text-xs font-medium uppercase tracking-wide text-texto-suave">Por caso, do pior para o melhor</div>
                <ul className="flex flex-col gap-1">
                  {r.porCaso.map((c, i) => (
                    <li key={`${String(c.numero)}-${i}`} className="border-b border-borda/50 py-1">
                      <span className="font-medium">{String(c.media ?? "—")}</span> · {String(c.numero ?? "sem processo")}
                      <span className="text-xs text-texto-suave"> · {String(c.respostas)} resposta(s) · {String(c.responsavel ?? "sem responsável")}</span>
                      {c.ultimo_comentario ? <div className="text-xs text-texto-suave">&ldquo;{String(c.ultimo_comentario)}&rdquo;</div> : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      <div className="mt-3 flex flex-col gap-2 border-t border-borda pt-3 text-sm">
        <p className="text-xs text-texto-suave">
          Todo começo de mês, o resumo do mês anterior vai sozinho ao sócio responsável pelos processos deste cliente, no SciAdv e por e-mail
          (sem sócio responsável, a todos os sócios). Só sai se o cliente respondeu alguma pesquisa no mês.
        </p>
        <FormAcao acao={enviarSatisfacaoAgora} rotulo="Mandar o resumo agora" pendente="Enviando…" variante="secundario" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="id" value={id} />
          <div>
            <label className={rotuloCampo} htmlFor="sat-mes">Mês (vazio: o anterior)</label>
            <input id="sat-mes" name="mes" type="month" className={campo} />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" name="reenviar" value="sim" />
            Mandar de novo, mesmo se o resumo deste mês já tiver saído
          </label>
        </FormAcao>
      </div>
    </Bloco>
  );
}

/** Contratos do cliente (378 e 392), com o envio do PDF para assinar pelo próprio SciAdv. */
async function Contratos({ id }: { id: string }) {
  const [registros, linhas, ficha] = await Promise.all([
    api.registros(), api.registroLinhas("contratos-cliente", { pessoaId: id }), api.cliente(id).catch(() => null),
  ]);
  const registro = registros.find((r) => r.chave === "contratos-cliente");
  if (!registro) return <ErroCarga mensagem="Cadastro de contratos não encontrado." />;
  const abertos = linhas.filter((l) => ["minuta", "negociacao"].includes(String(l.estado ?? "")));
  const pdfs = (ficha?.documentos ?? []).filter((d) => d.mime_type === "application/pdf");
  return (
    <Bloco titulo="Contratos deste cliente" descricao="Vigência, reajuste e renovação, e o caminho da minuta até a assinatura.">
      <CadastroArea registro={registro} linhas={linhas} filtros={{ pessoa_id: id }} />
      <div className="mt-4 flex flex-col gap-2 border-t border-borda pt-3 text-sm">
        <h3 className="font-medium">Mandar para assinar pelo SciAdv</h3>
        {abertos.length === 0 || pdfs.length === 0 ? (
          <p className="text-xs text-texto-suave">
            Precisa de um contrato em minuta ou negociação e do PDF dele guardado nos documentos deste cliente.
          </p>
        ) : (
          <FormAcao acao={enviarContratoParaAssinar} rotulo="Mandar para assinar" pendente="Enviando…" className="grid gap-2 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="ct-contrato">Contrato</label>
              <select id="ct-contrato" name="contratoId" required defaultValue="" className={campo}>
                <option value="" disabled>Escolha</option>
                {abertos.map((l) => <option key={String(l.id)} value={String(l.id)}>{String(l.objeto ?? "Contrato")}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="ct-pdf">PDF do contrato</label>
              <select id="ct-pdf" name="documentoId" required defaultValue="" className={campo}>
                <option value="" disabled>Escolha</option>
                {pdfs.map((d) => <option key={d.id} value={d.id}>{d.descricao ?? d.nome_arquivo}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="ct-nome">Quem assina (vazio: o cliente do cadastro)</label>
              <input id="ct-nome" name="nome" maxLength={200} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="ct-email">E-mail de quem assina</label>
              <input id="ct-email" name="email" type="email" className={campo} />
            </div>
            <p className="text-xs text-texto-suave sm:col-span-2">
              Quem tem e-mail recebe o link na hora. Quando todos assinam, o contrato passa a vigente com a data, e o PDF assinado fica nos documentos.
            </p>
          </FormAcao>
        )}
      </div>
    </Bloco>
  );
}

async function Diretrizes({ id }: { id: string }) {
  const [registros, linhas] = await Promise.all([api.registros(), api.registroLinhas("diretrizes-cliente", { pessoaId: id })]);
  const registro = registros.find((r) => r.chave === "diretrizes-cliente");
  if (!registro) return <ErroCarga mensagem="Cadastro de diretrizes não encontrado." />;
  return (
    <Bloco titulo="Diretrizes deste cliente" descricao="Lidas na hora de apontar hora, de conferir a peça e de pedir autorização — não num PDF guardado.">
      <CadastroArea registro={registro} linhas={linhas} filtros={{ pessoa_id: id }} />
    </Bloco>
  );
}
