import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  alterarMalote, alterarPastaFisica, apagarLocalArquivo, criarItemMalote, criarLocalArquivo,
  criarMalote, criarPastaFisica, descartarPastaFisica, desativarLocalArquivo, devolverPastaFisica,
  emprestarPastaFisica, responderItemMalote,
} from "@/app/acoes";
import { Carregando, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, type LocalArquivo, type PastaFisica } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Bloco } from "../areas/_bloco";

export const metadata: Metadata = { title: "Arquivo físico e malote" };

// Arquivo físico (backlog 422) e malote de protocolo (backlog 425). As duas perguntas do escritório
// de papel: "onde está a pasta?" e "o que saiu no malote de hoje, e voltou protocolado?".

const dataBr = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const horaBr = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

const ESTADO_PASTA: Record<string, string> = {
  no_lugar: "no lugar", emprestada: "emprestada", em_transito: "em trânsito",
  arquivo_morto: "arquivo morto", devolvida_cliente: "devolvida ao cliente", descartada: "descartada",
};
/** Os estados que a tela troca à mão: emprestada sai do empréstimo, descartada sai do descarte. */
const ESTADO_A_MAO = ["no_lugar", "em_transito", "arquivo_morto", "devolvida_cliente"] as const;
const ESPECIE_MALOTE: Record<string, string> = {
  malote: "malote", protocolo_balcao: "protocolo de balcão", correio: "correio",
  transportadora: "transportadora", motoboy: "motoboy",
};
const ESTADO_MALOTE: Record<string, string> = {
  aberto: "aberto", em_transito: "em trânsito", entregue: "entregue", voltou: "voltou", extraviado: "extraviado",
};
const ESTADO_ITEM: Record<string, string> = {
  pendente: "esperando o balcão", protocolado: "protocolado", recusado: "recusado",
  voltou_sem_protocolo: "voltou sem protocolo",
};

const ondeFica = (p: { local: string | null; local_caminho: string[] | null }) =>
  [p.local, ...(p.local_caminho ?? [])].filter(Boolean).join(" › ") || "sem lugar definido";

const deQueE = (p: PastaFisica) => p.numero_cnj ?? p.cliente ?? p.descricao ?? "sem descrição";

const ABAS = [
  { id: "pastas", rotulo: "Pastas" },
  { id: "devolver", rotulo: "A devolver" },
  { id: "locais", rotulo: "Locais" },
  { id: "malotes", rotulo: "Malotes" },
] as const;

type Sp = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Sp> };
const s = (sp: Sp, nome: string) => (typeof sp[nome] === "string" ? (sp[nome] as string) : "");

export default function ArquivoFisico({ searchParams }: Props) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Arquivo físico e malote</h1>
        <p className="text-sm text-texto-suave">
          Onde está a pasta de papel, com quem ela está, e o que saiu no malote de hoje. O empréstimo fica no
          histórico: o que a auditoria pergunta depois é quem estava com ela em março.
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
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "pastas";
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={`/arquivo-fisico?aba=${a.id}`}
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

async function Painel({ aba, sp }: { aba: (typeof ABAS)[number]["id"]; sp: Sp }) {
  // Sem try/catch aqui: o erro de carga sobe para o limite de erro de (principal), que é quem
  // consegue pegar a falha de um componente de servidor.
  if (aba === "devolver") return <PainelADevolver dias={s(sp, "dias")} />;
  if (aba === "locais") return <PainelLocais />;
  if (aba === "malotes") return <PainelMalotes id={s(sp, "id")} />;
  return <PainelPastas busca={s(sp, "busca")} localId={s(sp, "localId")} estado={s(sp, "estado")} />;
}

// --- Pastas -------------------------------------------------------------------------------------

async function PainelPastas({ busca, localId, estado }: { busca: string; localId: string; estado: string }) {
  const [pastas, locais, usuarios, clientes, processos] = await Promise.all([
    api.pastasFisicas({ busca: busca || undefined, localId: localId || undefined, estado: estado || undefined }),
    api.locaisArquivo(),
    api.usuarios(),
    api.clientes(),
    api.processos(),
  ]);
  const listaClientes = Array.isArray(clientes) ? clientes : [];
  return (
    <>
      <Bloco
        titulo="Procurar a pasta"
        descricao="Procure pelo código da etiqueta, pelo número do processo (com ou sem pontuação) ou pelo nome do cliente — é o que a pessoa tem na mão."
      >
        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="pastas" />
          <div className="min-w-[14rem] grow">
            <label htmlFor="busca" className={rotuloCampo}>Código, processo ou cliente</label>
            <input id="busca" name="busca" className={campo} defaultValue={busca} placeholder="PF-K7M2Q, 0001234-…, Marcos" />
          </div>
          <div>
            <label htmlFor="localId" className={rotuloCampo}>Local</label>
            <select id="localId" name="localId" className={campo} defaultValue={localId}>
              <option value="">— todos os locais —</option>
              {locais.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="estado" className={rotuloCampo}>Estado</label>
            <select id="estado" name="estado" className={campo} defaultValue={estado}>
              <option value="">— qualquer —</option>
              {Object.entries(ESTADO_PASTA).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </select>
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Procurar</button>
        </form>
      </Bloco>

      <Bloco titulo="As pastas" descricao={`${pastas.length} pasta(s) nesta busca. A lista mostra no máximo 500.`}>
        {pastas.length === 0
          ? <Vazio texto="Nenhuma pasta com esses filtros." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {pastas.map((p) => (
                <li key={p.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-mono text-base font-semibold">{p.codigo}</span>
                    <span className="text-xs text-texto-suave">
                      {ondeFica(p)} · {ESTADO_PASTA[p.estado] ?? p.estado}
                      {p.volumes > 1 && ` · ${p.volumes} volumes`}
                    </span>
                  </div>
                  <p>{deQueE(p)}</p>
                  {p.numero_cnj && p.cliente && <p className="text-xs text-texto-suave">{p.cliente}</p>}
                  {p.com_quem && (
                    <p className="text-xs">
                      Está com <strong>{p.com_quem}</strong>
                      {p.devolver_ate ? `, para devolver até ${dataBr(p.devolver_ate)}` : ", sem data de devolução"}
                    </p>
                  )}
                  {p.estado === "descartada" && (
                    <p className="text-xs text-texto-suave">
                      Descartada em {dataBr(p.descartada_em)}{p.descarte_motivo ? `: ${p.descarte_motivo}` : ""}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <Link href={`/etiqueta/${p.id}`} className="text-xs underline" target="_blank" rel="noreferrer">
                      Imprimir a etiqueta
                    </Link>
                    {p.estado !== "descartada" && (p.com_quem
                      ? (
                        <details className="text-xs">
                          <summary className="cursor-pointer">Registrar a devolução</summary>
                          <div className="mt-2">
                            <FormAcao acao={devolverPastaFisica} rotulo="A pasta voltou">
                              <input type="hidden" name="id" value={p.id} />
                              <div>
                                <label htmlFor={`obsdev-${p.id}`} className={rotuloCampo}>Como ela voltou (opcional)</label>
                                <input id={`obsdev-${p.id}`} name="observacao" className={campo} maxLength={500} placeholder="faltava o volume 2, por exemplo" />
                              </div>
                            </FormAcao>
                          </div>
                        </details>
                      )
                      : (
                        <details className="text-xs">
                          <summary className="cursor-pointer">Emprestar</summary>
                          <div className="mt-2">
                            <FormAcao acao={emprestarPastaFisica} rotulo="A pasta saiu">
                              <input type="hidden" name="id" value={p.id} />
                              <div className="grid gap-2 sm:grid-cols-2">
                                <div>
                                  <label htmlFor={`quem-${p.id}`} className={rotuloCampo}>Alguém da equipe</label>
                                  <select id={`quem-${p.id}`} name="usuarioId" className={campo} defaultValue="">
                                    <option value="">— quem é de fora (nome ao lado) —</option>
                                    {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                                  </select>
                                </div>
                                <div>
                                  <label htmlFor={`fora-${p.id}`} className={rotuloCampo}>Ou o nome de quem é de fora</label>
                                  <input id={`fora-${p.id}`} name="quemExterno" className={campo} maxLength={200} placeholder="o cliente, o correspondente, o perito" />
                                </div>
                                <div>
                                  <label htmlFor={`ate-${p.id}`} className={rotuloCampo}>Devolver até</label>
                                  <input id={`ate-${p.id}`} name="devolverAte" type="date" className={campo} />
                                </div>
                                <div>
                                  <label htmlFor={`mot-${p.id}`} className={rotuloCampo}>Para quê</label>
                                  <input id={`mot-${p.id}`} name="motivo" className={campo} maxLength={500} />
                                </div>
                              </div>
                            </FormAcao>
                          </div>
                        </details>
                      ))}
                    {p.estado !== "descartada" && (
                      <details className="text-xs">
                        <summary className="cursor-pointer">Mudar de lugar ou de estado</summary>
                        <div className="mt-2">
                          <FormAcao acao={alterarPastaFisica} rotulo="Guardar">
                            <input type="hidden" name="id" value={p.id} />
                            <div className="grid gap-2 sm:grid-cols-3">
                              <div>
                                <label htmlFor={`loc-${p.id}`} className={rotuloCampo}>Local</label>
                                <select id={`loc-${p.id}`} name="localId" className={campo} defaultValue={p.local_id ?? ""}>
                                  <option value="">— sem lugar definido —</option>
                                  {locais.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
                                </select>
                              </div>
                              <div>
                                <label htmlFor={`est-${p.id}`} className={rotuloCampo}>Estado</label>
                                <select id={`est-${p.id}`} name="estado" className={campo} defaultValue={ESTADO_A_MAO.some((e) => e === p.estado) ? p.estado : ""}>
                                  <option value="">— não mudar —</option>
                                  {ESTADO_A_MAO.map((e) => <option key={e} value={e}>{ESTADO_PASTA[e]}</option>)}
                                </select>
                              </div>
                              <div>
                                <label htmlFor={`vol-${p.id}`} className={rotuloCampo}>Volumes</label>
                                <input id={`vol-${p.id}`} name="volumes" type="number" min="1" max="99" className={campo} defaultValue={p.volumes} />
                              </div>
                            </div>
                            <p className="text-xs text-texto-suave">
                              Pasta emprestada não muda de estado por aqui: registre a devolução primeiro.
                            </p>
                          </FormAcao>
                        </div>
                      </details>
                    )}
                    {p.estado !== "descartada" && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-critico">Descartar o papel</summary>
                        <div className="mt-2">
                          <FormAcao acao={descartarPastaFisica} rotulo="Registrar o descarte" variante="perigo">
                            <input type="hidden" name="id" value={p.id} />
                            <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
                              <div>
                                <label htmlFor={`dmot-${p.id}`} className={rotuloCampo}>Motivo do descarte *</label>
                                <input id={`dmot-${p.id}`} name="motivo" className={campo} required minLength={3} maxLength={500}
                                       placeholder="prazo de guarda vencido; digitalizada e conferida" />
                              </div>
                              <div>
                                <label htmlFor={`dem-${p.id}`} className={rotuloCampo}>Quando</label>
                                <input id={`dem-${p.id}`} name="descartadaEm" type="date" className={campo} />
                              </div>
                            </div>
                            <p className="text-xs text-texto-suave">O registro fica para sempre; o papel é que vai. Não dá para desfazer.</p>
                          </FormAcao>
                        </div>
                      </details>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Nova pasta" descricao="Diga de que é a pasta: um processo, um cliente, ou uma descrição (contratos do escritório, por exemplo). O código sai sorteado, para caber na lombada e ser ditado ao telefone.">
        <FormAcao acao={criarPastaFisica} rotulo="Criar a pasta" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="processoId" className={rotuloCampo}>Processo</label>
              <select id="processoId" name="processoId" className={campo} defaultValue="">
                <option value="">—</option>
                {processos.map((pr) => <option key={pr.id} value={pr.id}>{pr.numero_cnj}{pr.clientes ? ` · ${pr.clientes}` : ""}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="pessoaId" className={rotuloCampo}>Cliente</label>
              <select id="pessoaId" name="pessoaId" className={campo} defaultValue="">
                <option value="">—</option>
                {listaClientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="descricao" className={rotuloCampo}>Ou uma descrição</label>
              <input id="descricao" name="descricao" className={campo} maxLength={200} placeholder="Contratos do escritório, 2024" />
            </div>
            <div>
              <label htmlFor="localNova" className={rotuloCampo}>Onde vai ficar</label>
              <select id="localNova" name="localId" className={campo} defaultValue="">
                <option value="">— decidir depois —</option>
                {locais.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="volumesNova" className={rotuloCampo}>Volumes</label>
              <input id="volumesNova" name="volumes" type="number" min="1" max="99" className={campo} defaultValue={1} />
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}

// --- A devolver ---------------------------------------------------------------------------------

async function PainelADevolver({ dias }: { dias: string }) {
  const janela = Number(dias) > 0 ? Math.min(180, Number(dias)) : 7;
  const r = await api.pastasADevolver(janela);
  const atrasadas = r.itens.filter((i) => i.situacao === "atrasada");
  const aVencer = r.itens.filter((i) => i.situacao !== "atrasada");
  return (
    <>
      <Bloco titulo="O que precisa voltar" descricao="Só entra aqui a pasta que saiu com data de devolução: sem data combinada não há o que cobrar.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="devolver" />
          <div>
            <label htmlFor="dias" className={rotuloCampo}>Olhar quantos dias para a frente</label>
            <input id="dias" name="dias" type="number" min="0" max="180" className={campo} defaultValue={r.dias} />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver</button>
        </form>
        <p className="text-sm">
          <strong className={r.atrasadas ? "text-critico" : "text-ok"}>{r.atrasadas}</strong> atrasada(s) e{" "}
          <strong>{aVencer.length}</strong> vencendo nos próximos {r.dias} dia(s).
        </p>
      </Bloco>

      <Bloco titulo="Atrasadas" descricao="Passou da data combinada. Quem está com a pasta é quem responde por ela.">
        {atrasadas.length === 0
          ? <Vazio texto="Nenhuma pasta atrasada." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {atrasadas.map((i) => (
                <li key={i.id} className="rounded-md border border-critico/50 bg-critico-fundo p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-mono font-semibold">{i.codigo}</span>
                    <span className="text-xs font-medium text-critico">
                      {i.dias_de_atraso} dia(s) de atraso · era para voltar em {dataBr(i.devolver_ate)}
                    </span>
                  </div>
                  <p>{i.numero_cnj ?? i.cliente ?? i.descricao ?? "sem descrição"}</p>
                  <p className="text-xs text-texto-suave">
                    Com {i.com_quem ?? "não registrado"}, desde {horaBr(i.retirada_em)}
                    {i.local ? ` · lugar dela: ${i.local}` : ""}
                  </p>
                  <div className="mt-2">
                    <FormAcao acao={devolverPastaFisica} rotulo="A pasta voltou" variante="secundario" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={i.pasta_id} />
                    </FormAcao>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo={`Vencendo nos próximos ${r.dias} dia(s)`}>
        {aVencer.length === 0
          ? <Vazio texto="Nada a vencer nesta janela." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {aVencer.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-borda/50 py-1">
                  <span>
                    <span className="font-mono">{i.codigo}</span> · {i.numero_cnj ?? i.cliente ?? i.descricao ?? "sem descrição"}
                    <span className="text-xs text-texto-suave"> · com {i.com_quem ?? "não registrado"}</span>
                  </span>
                  <span className="text-xs text-texto-suave">volta em {dataBr(i.devolver_ate)}</span>
                </li>
              ))}
            </ul>
          )}
      </Bloco>
    </>
  );
}

// --- Locais -------------------------------------------------------------------------------------

async function PainelLocais() {
  const [locais, eu] = await Promise.all([api.locaisArquivo(true), api.eu()]);
  const gestor = eu.papel === "socio_admin" || eu.papel === "coordenador";
  return (
    <>
      <Bloco
        titulo="O mapa do arquivo"
        descricao="Do geral ao específico, no máximo seis níveis: prédio, sala, armário, prateleira. É esse caminho que a etiqueta mostra."
      >
        {locais.length === 0
          ? <Vazio texto="Nenhum local cadastrado: as pastas ficam sem lugar definido até alguém desenhar o arquivo aqui." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {locais.map((l) => <ItemLocal key={l.id} local={l} gestor={gestor} />)}
            </ul>
          )}
        {!gestor && (
          <p className="mt-3 text-xs text-texto-suave">
            Você vê o mapa do arquivo, mas mudar a estrutura é da gestão (sócio administrador ou coordenador).
            Peça a quem tem esse papel: mexer no mapa muda onde todo mundo procura o papel.
          </p>
        )}
      </Bloco>

      {gestor && (
        <Bloco titulo="Novo local" descricao="O caminho vai numa linha só, com › ou / entre os níveis: Prédio A / Sala 2 / Armário 3.">
          <FormAcao acao={criarLocalArquivo} rotulo="Criar o local" limparAoSalvar>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="nomeLocal" className={rotuloCampo}>Nome *</label>
                <input id="nomeLocal" name="nome" className={campo} required maxLength={80} placeholder="Arquivo morto do subsolo" />
              </div>
              <div>
                <label htmlFor="caminhoLocal" className={rotuloCampo}>Caminho em níveis</label>
                <input id="caminhoLocal" name="caminho" className={campo} maxLength={400} placeholder="Prédio A / Subsolo / Corredor 2" />
              </div>
              <div>
                <label htmlFor="endLocal" className={rotuloCampo}>Endereço (se for fora do escritório)</label>
                <input id="endLocal" name="endereco" className={campo} maxLength={300} />
              </div>
              <div>
                <label htmlFor="guardLocal" className={rotuloCampo}>Quem guarda</label>
                <input id="guardLocal" name="guardiao" className={campo} maxLength={200} placeholder="a empresa de guarda, ou quem tem a chave" />
              </div>
              <div>
                <label htmlFor="capLocal" className={rotuloCampo}>Capacidade (quantas pastas cabem)</label>
                <input id="capLocal" name="capacidade" type="number" min="1" max="100000" className={campo} />
              </div>
              <div>
                <label htmlFor="obsLocal" className={rotuloCampo}>Observação</label>
                <input id="obsLocal" name="observacao" className={campo} maxLength={1000} />
              </div>
            </div>
          </FormAcao>
        </Bloco>
      )}
    </>
  );
}

function ItemLocal({ local: l, gestor }: { local: LocalArquivo; gestor: boolean }) {
  const cheio = l.capacidade !== null && l.pastas >= l.capacidade;
  return (
    <li className={`rounded-md border p-3 ${l.ativo ? "border-borda bg-superficie" : "border-borda bg-fundo"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{l.nome}{!l.ativo && <span className="text-xs font-normal text-texto-suave"> · desativado</span>}</span>
        <span className="text-xs text-texto-suave">
          {l.pastas} pasta(s){l.emprestadas > 0 && `, ${l.emprestadas} fora`}
          {l.capacidade !== null && ` de ${l.capacidade}`}
        </span>
      </div>
      {l.caminho.length > 0 && <p className="text-xs text-texto-suave">{l.caminho.join(" › ")}</p>}
      {l.endereco && <p className="text-xs text-texto-suave">{l.endereco}</p>}
      {l.guardiao && <p className="text-xs text-texto-suave">Guarda: {l.guardiao}</p>}
      {l.observacao && <p className="text-xs text-texto-suave">{l.observacao}</p>}
      {cheio && <p className="text-xs text-aviso">Chegou à capacidade: a próxima pasta precisa de outro lugar.</p>}
      {gestor && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <FormAcao acao={desativarLocalArquivo} rotulo={l.ativo ? "Desativar" : "Reativar"} variante="secundario" className="flex items-center gap-2">
            <input type="hidden" name="id" value={l.id} />
            <input type="hidden" name="ativo" value={l.ativo ? "nao" : "sim"} />
          </FormAcao>
          <FormAcao acao={apagarLocalArquivo} rotulo="Apagar" variante="perigo" className="flex items-center gap-2">
            <input type="hidden" name="id" value={l.id} />
          </FormAcao>
        </div>
      )}
    </li>
  );
}

// --- Malotes ------------------------------------------------------------------------------------

async function PainelMalotes({ id }: { id: string }) {
  if (id) return <UmMalote id={id} />;
  const [malotes, usuarios] = await Promise.all([api.malotes(), api.usuarios()]);
  return (
    <>
      <Bloco titulo="As remessas" descricao="O malote é a remessa; o item é a peça. É o item que recebe o número do protocolo — “cumprido” sem número é afirmação que ninguém confere.">
        {malotes.length === 0
          ? <Vazio texto="Nenhum malote registrado." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {malotes.map((m) => (
                <li key={m.id} className="border-b border-borda/50 py-1">
                  <Link href={`/arquivo-fisico?aba=malotes&id=${m.id}`} className="underline">
                    Malote {m.numero} · {m.destino}
                  </Link>
                  <span className="text-xs text-texto-suave">
                    {" "}· {ESPECIE_MALOTE[m.especie] ?? m.especie} · {ESTADO_MALOTE[m.estado] ?? m.estado}
                    {" "}· saiu em {horaBr(m.saiu_em)}
                    {m.portador ? ` · com ${m.portador}` : ""}
                    {m.voltou_em ? ` · voltou em ${horaBr(m.voltou_em)}` : ""}
                  </span>
                  <div className="text-xs">
                    {m.itens} item(ns)
                    {m.protocolados > 0 && <span className="text-ok"> · {m.protocolados} protocolado(s)</span>}
                    {m.pendentes > 0 && <span className="text-aviso"> · {m.pendentes} ainda sem resposta do balcão</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Abrir malote" descricao="Um malote por saída: o que sai amanhã vai em outro.">
        <FormAcao acao={criarMalote} rotulo="Abrir" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="destino" className={rotuloCampo}>Destino *</label>
              <input id="destino" name="destino" className={campo} required maxLength={200} placeholder="Fórum da Capital, 3ª Vara Cível" />
            </div>
            <div>
              <label htmlFor="especie" className={rotuloCampo}>Como vai</label>
              <select id="especie" name="especie" className={campo} defaultValue="malote">
                {Object.entries(ESPECIE_MALOTE).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="portadorId" className={rotuloCampo}>Portador da equipe</label>
              <select id="portadorId" name="portadorId" className={campo} defaultValue="">
                <option value="">— é de fora (nome ao lado) —</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="portadorExterno" className={rotuloCampo}>Ou quem é de fora</label>
              <input id="portadorExterno" name="portadorExterno" className={campo} maxLength={200} placeholder="motoboy, transportadora" />
            </div>
            <div>
              <label htmlFor="rastreio" className={rotuloCampo}>Código de rastreio</label>
              <input id="rastreio" name="rastreio" className={campo} maxLength={60} />
            </div>
            <div>
              <label htmlFor="previstoPara" className={rotuloCampo}>Previsto para</label>
              <input id="previstoPara" name="previstoPara" type="date" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="obsMalote" className={rotuloCampo}>Observação</label>
              <input id="obsMalote" name="observacao" className={campo} maxLength={2000} />
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}

async function UmMalote({ id }: { id: string }) {
  const [m, usuarios, processos, pastas] = await Promise.all([
    api.malote(id),
    api.usuarios(),
    api.processos(),
    api.pastasFisicas({}),
  ]);
  const voltou = m.voltou_em !== null;
  return (
    <>
      <Link href="/arquivo-fisico?aba=malotes" className="text-sm underline">Voltar aos malotes</Link>
      <Bloco
        titulo={`Malote ${m.numero} · ${m.destino}`}
        descricao={`${ESPECIE_MALOTE[m.especie] ?? m.especie} · ${ESTADO_MALOTE[m.estado] ?? m.estado} · saiu em ${horaBr(m.saiu_em)}${m.portador ? ` com ${m.portador}` : ""}`}
      >
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-md border border-borda bg-superficie p-3">
            <dt className="text-xs text-texto-suave">Previsto para</dt>
            <dd className="font-medium">{dataBr(m.previsto_para)}</dd>
          </div>
          <div className="rounded-md border border-borda bg-superficie p-3">
            <dt className="text-xs text-texto-suave">Voltou em</dt>
            <dd className="font-medium">{m.voltou_em ? horaBr(m.voltou_em) : "ainda não voltou"}</dd>
          </div>
          <div className="rounded-md border border-borda bg-superficie p-3">
            <dt className="text-xs text-texto-suave">Recebido de volta por</dt>
            <dd className="font-medium">{m.recebido_por ?? "—"}</dd>
          </div>
        </dl>
        {m.rastreio && <p className="mt-2 text-sm">Rastreio: <span className="font-mono">{m.rastreio}</span></p>}
        {m.observacao && <p className="mt-2 text-sm text-texto-suave">{m.observacao}</p>}
      </Bloco>

      <Bloco titulo="O que foi no malote" descricao="Cada peça recebe sua resposta do balcão: protocolada com número e data, ou recusada com o motivo.">
        {m.itens.length === 0
          ? <Vazio texto="Nada acrescentado ainda." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {m.itens.map((i) => (
                <li key={i.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{i.descricao}</span>
                    <span className={`text-xs ${i.estado === "protocolado" ? "text-ok" : i.estado === "pendente" ? "text-aviso" : "text-critico"}`}>
                      {ESTADO_ITEM[i.estado] ?? i.estado}
                    </span>
                  </div>
                  <p className="text-xs text-texto-suave">
                    {i.numero_cnj ? `processo ${i.numero_cnj}` : "sem processo ligado"}
                    {i.pasta ? ` · pasta ${i.pasta}` : ""}
                    {i.prazo ? ` · prazo: ${i.prazo}` : ""}
                  </p>
                  {i.estado === "protocolado" && (
                    <p className="text-xs">Protocolo nº <span className="font-mono">{i.numero_protocolo}</span> em {dataBr(i.protocolado_em)}</p>
                  )}
                  {i.motivo_recusa && <p className="text-xs text-critico">Recusado: {i.motivo_recusa}</p>}
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer">Registrar a volta do balcão</summary>
                    <div className="mt-2">
                      <FormAcao acao={responderItemMalote} rotulo="Guardar a resposta do balcão">
                        <input type="hidden" name="id" value={m.id} />
                        <input type="hidden" name="itemId" value={i.id} />
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`estit-${i.id}`} className={rotuloCampo}>O que aconteceu *</label>
                            <select id={`estit-${i.id}`} name="estado" className={campo} defaultValue="protocolado">
                              <option value="protocolado">Protocolado</option>
                              <option value="recusado">Recusado no balcão</option>
                              <option value="voltou_sem_protocolo">Voltou sem protocolo</option>
                              <option value="pendente">Ainda esperando</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`numit-${i.id}`} className={rotuloCampo}>Número do protocolo (obrigatório se protocolado)</label>
                            <input id={`numit-${i.id}`} name="numeroProtocolo" className={campo} maxLength={80} defaultValue={i.numero_protocolo ?? ""} />
                          </div>
                          <div>
                            <label htmlFor={`datit-${i.id}`} className={rotuloCampo}>Data do protocolo (vazio = hoje)</label>
                            <input id={`datit-${i.id}`} name="protocoladoEm" type="date" className={campo} defaultValue={i.protocolado_em ?? ""} />
                          </div>
                          <div>
                            <label htmlFor={`recit-${i.id}`} className={rotuloCampo}>Motivo da recusa (obrigatório se recusado)</label>
                            <input id={`recit-${i.id}`} name="motivoRecusa" className={campo} maxLength={1000} placeholder="faltava a procuração assinada" />
                          </div>
                        </div>
                      </FormAcao>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      {voltou
        ? (
          <Bloco titulo="Malote fechado" descricao="Este malote já voltou: ele não recebe peça nova. O que sair agora vai num malote novo.">
            <Link href="/arquivo-fisico?aba=malotes" className="text-sm underline">Abrir um malote novo</Link>
          </Bloco>
        )
        : (
          <Bloco titulo="Acrescentar uma peça" descricao="Escreva o que está indo: a petição, a pasta, o documento. Ligar ao processo e à pasta é o que faz a busca achar depois.">
            <FormAcao acao={criarItemMalote} rotulo="Acrescentar" limparAoSalvar>
              <input type="hidden" name="id" value={m.id} />
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <label htmlFor="descItem" className={rotuloCampo}>O que está indo *</label>
                  <input id="descItem" name="descricao" className={campo} required minLength={3} maxLength={300}
                         placeholder="Contestação com documentos, em 2 vias" />
                </div>
                <div>
                  <label htmlFor="procItem" className={rotuloCampo}>Processo</label>
                  <select id="procItem" name="processoId" className={campo} defaultValue="">
                    <option value="">—</option>
                    {processos.map((pr) => <option key={pr.id} value={pr.id}>{pr.numero_cnj}{pr.clientes ? ` · ${pr.clientes}` : ""}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="pastaItem" className={rotuloCampo}>Pasta física</label>
                  <select id="pastaItem" name="pastaId" className={campo} defaultValue="">
                    <option value="">—</option>
                    {pastas.map((p) => <option key={p.id} value={p.id}>{p.codigo} · {deQueE(p)}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="docItemMalote" className={rotuloCampo}>Documento (identificador)</label>
                  <input id="docItemMalote" name="documentoId" className={campo} />
                </div>
              </div>
            </FormAcao>
          </Bloco>
        )}

      <Bloco titulo="A volta do malote" descricao="Extraviado exige explicação: é esse texto que sustenta a cobrança depois.">
        <FormAcao acao={alterarMalote} rotulo="Guardar">
          <input type="hidden" name="id" value={m.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="estMalote" className={rotuloCampo}>Estado</label>
              <select id="estMalote" name="estado" className={campo} defaultValue={m.estado}>
                {Object.entries(ESTADO_MALOTE).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="recMalote" className={rotuloCampo}>Quem recebeu de volta (vazio = você)</label>
              <select id="recMalote" name="recebidoPor" className={campo} defaultValue="">
                <option value="">—</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="rastMalote" className={rotuloCampo}>Rastreio</label>
              <input id="rastMalote" name="rastreio" className={campo} maxLength={60} defaultValue={m.rastreio ?? ""} />
            </div>
            <div>
              <label htmlFor="prevMalote" className={rotuloCampo}>Previsto para</label>
              <input id="prevMalote" name="previstoPara" type="date" className={campo} defaultValue={m.previsto_para ?? ""} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="obsM" className={rotuloCampo}>Observação (obrigatória no extravio)</label>
              <textarea id="obsM" name="observacao" rows={2} maxLength={2000} className={campo} defaultValue={m.observacao ?? ""} />
            </div>
            {!voltou && (
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="voltou" value="sim" />
                O malote voltou (fecha a remessa: ela não recebe mais peça)
              </label>
            )}
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}
