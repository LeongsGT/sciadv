import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { consentimentoBoletim, editarCliente, registrarAtendimento } from "@/app/acoes";
import { PortalCliente } from "@/components/portal";
import { ConversaCliente, RelacionamentoCliente } from "@/components/relacionamento";
import { EnviarDocumento, FormCliente, ListaDocumentos } from "@/components/clientes";
import { FinanceiroCliente } from "@/components/financeiro-ficha";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { api, type ClienteFicha, ErroApi } from "@/lib/api";
import { AvisoConflito } from "@/components/processo-extras";
import {
  canalAtendimento, cepBr, dataBr, dataCurta, dataLocal, diasAte, documentoBr, hojeLocal, hora, linkWhatsapp, rotuloDias,
  statusProcesso, telefoneBr, tomDias,
} from "@/lib/formato";

export const metadata: Metadata = { title: "Cliente" };

function BoletimCliente({ id, consentido, desde, origem, temEmail }: { id: string; consentido: boolean; desde: string | null; origem: string | null; temEmail: boolean }) {
  return (
    <FormAcao acao={consentimentoBoletim} rotulo={consentido ? "Tirar do boletim" : "Registrar consentimento"} variante="secundario" className="mt-1 flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="pessoaId" value={id} /><input type="hidden" name="consentido" value={consentido ? "nao" : "sim"} />
      <span className="text-texto-suave">Boletim por e-mail: {consentido ? `autorizou em ${dataBr(dataLocal(desde!))}${origem === "portal" ? " pelo portal" : ""}` : "não autorizou"}{!temEmail ? " (sem e-mail cadastrado)" : ""}.</span>
    </FormAcao>
  );
}

export default function FichaCliente({ params }: PageProps<"/clientes/[id]">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <Link href="/clientes" className="text-sm text-texto-suave hover:underline">← Clientes</Link>
      <Suspense fallback={<Carregando texto="Abrindo o cliente…" />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return <><dt className="text-texto-suave">{rotulo}</dt><dd className="min-w-0 break-words">{children}</dd></>;
}

async function Conteudo({ params }: { params: PageProps<"/clientes/[id]">["params"] }) {
  // Assinatura eletrônica ligada? (botão "Enviar para assinatura" nos PDFs)
  const zapsign = (await api.configAssinatura().catch(() => null))?.ligada ?? false;
  const { id } = await params;
  let c: ClienteFicha;
  try {
    c = await api.cliente(id);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) notFound();
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  // Risco de inadimplência (backlog 257): só para quem vê o financeiro.
  const risco = await api.riscoCliente(id).catch(() => null);
  const hoje = hojeLocal();
  const fisica = c.tipo === "fisica";
  const endereco = [c.logradouro && `${c.logradouro}${c.numero ? `, ${c.numero}` : ""}${c.complemento ? ` – ${c.complemento}` : ""}`,
    c.bairro, c.cidade && `${c.cidade}${c.uf ? `/${c.uf}` : ""}`, c.cep && `CEP ${cepBr(c.cep)}`].filter(Boolean).join(" · ");
  const qualificacao = fisica
    ? [c.nacionalidade, c.estado_civil, c.profissao, c.rg && `RG ${c.rg}`, c.nascimento && `nascido(a) em ${dataBr(c.nascimento)}`].filter(Boolean).join(", ")
    : c.representante ? `representada por ${c.representante}` : "";

  return (
    <>
      <AvisoConflito itens={c.conflito.map((x) => ({
        chave: x.processo_id,
        texto: <>Aparece como parte contrária ({x.nome}) no processo <Link href={`/processos/${x.processo_id}`} className="font-mono underline">{x.numero_cnj}</Link>{x.status === "arquivado" ? " (encerrado)" : ""}.</>,
      }))} />
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">
            {c.nome}
            {!c.ativo && <span className="ml-2 align-middle rounded bg-fundo px-1.5 py-0.5 text-xs font-normal text-texto-suave">inativo</span>}
          </h1>
          <p className="text-sm text-texto-suave">
            {[fisica ? "Pessoa física" : "Pessoa jurídica", c.documento && `${fisica ? "CPF" : "CNPJ"} ${documentoBr(c.documento)}`].filter(Boolean).join(" · ")}
          </p>
          <BoletimCliente id={c.id} consentido={!!c.boletim_consentido_em && !c.boletim_saiu_em} desde={c.boletim_consentido_em ?? null} origem={c.boletim_origem ?? null} temEmail={!!c.email} />
          {risco && risco.nivel !== "sem_historico" && (
            <p className="text-sm">
              <span className={risco.nivel === "alto" ? "font-medium text-critico" : risco.nivel === "medio" ? "font-medium text-atencao" : "text-ok"}>
                Risco de inadimplência {risco.nivel === "medio" ? "médio" : risco.nivel}
              </span>
              <span className="text-xs text-texto-suave"> · {risco.motivo}</span>
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {c.whatsapp && (
            <a href={linkWhatsapp(c.whatsapp)} target="_blank" rel="noreferrer" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">WhatsApp</a>
          )}
          {c.email && <a href={`mailto:${c.email}`} className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">E-mail</a>}
          <a href={`/exportar/cliente/${c.id}`} title="Dados do cliente para atender pedido do titular (LGPD)" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Exportar dados</a>
          <Link href={`/clientes/${c.id}/relatorio`} title="Contingências e relatório periódico ao cliente" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Relatórios</Link>
          <Link href={`/clientes/${c.id}/pedidos-documentos`} title="Pedir documentos ao cliente pelo portal" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Pedir documentos</Link>
          <Link href={`/clientes/${c.id}/titular`} title="O que guardamos, pedidos do titular e eliminação (LGPD)" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Dados pessoais</Link>
          <Link href={`/modelos/gerar?pessoaId=${c.id}`} className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Gerar documento</Link>
          <Link href={`/processos/novo?cliente=${c.id}`} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Novo processo</Link>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Secao titulo="Cadastro">
          <div className="px-4 py-3 text-sm">
            <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1">
              {qualificacao && <Linha rotulo="Qualificação">{qualificacao}</Linha>}
              <Linha rotulo="Telefone">{telefoneBr(c.telefone)}</Linha>
              <Linha rotulo="WhatsApp">{telefoneBr(c.whatsapp)}</Linha>
              <Linha rotulo="E-mail">{c.email ?? "—"}</Linha>
              <Linha rotulo="Endereço">{endereco || "—"}</Linha>
              {c.observacoes && <Linha rotulo="Observações"><span className="whitespace-pre-wrap">{c.observacoes}</span></Linha>}
              <Linha rotulo="Cadastro">{dataBr(dataLocal(c.criado_em))}{c.criado_por_nome ? ` · ${c.criado_por_nome}` : ""}</Linha>
            </dl>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-destaque">Editar cadastro</summary>
              <div className="mt-3"><FormCliente acao={editarCliente} cliente={c} rotulo="Salvar" /></div>
            </details>
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-texto-suave">{c.ativo ? "Inativar cliente" : "Reativar cliente"}</summary>
              <div className="mt-2">
                <FormAcao acao={editarCliente} rotulo={c.ativo ? "Inativar" : "Reativar"} variante="secundario">
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="ativo" value={c.ativo ? "false" : "true"} />
                  <p className="text-xs text-texto-suave">Cliente inativo sai da lista e da busca, mas o histórico fica guardado.</p>
                </FormAcao>
              </div>
            </details>
          </div>
        </Secao>

        <Secao titulo="Prazos em aberto" contagem={c.prazos.length}>
          {c.prazos.length === 0 ? <Vazio texto="Nenhum prazo em aberto nos processos deste cliente." /> : (
            <ul className="divide-y divide-borda">
              {c.prazos.map((p) => {
                const dias = diasAte(hoje, p.data_vencimento);
                return (
                  <li key={p.id}>
                    <Link href={`/processos/${p.processo_id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-fundo">
                      <div className="min-w-0">
                        <p className="truncate text-sm">{p.descricao}</p>
                        <p className="truncate text-xs text-texto-suave"><span className="font-mono">{p.numero_cnj}</span> · {p.responsavel}</p>
                      </div>
                      <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ${tomDias(dias)}`}>{rotuloDias(dias)} · {dataCurta(p.data_vencimento)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Secao>
      </div>

      <Secao titulo="Processos" contagem={c.processos.length}>
        {c.processos.length === 0 ? <Vazio texto="Nenhum processo ainda. Use &quot;Novo processo&quot; acima." /> : (
          <ul className="divide-y divide-borda">
            {c.processos.map((p) => (
              <li key={p.id}>
                <Link href={`/processos/${p.id}`} className="flex flex-col gap-0.5 px-4 py-2.5 hover:bg-fundo">
                  <p className="font-mono text-sm">{p.numero_cnj}</p>
                  <p className="truncate text-xs text-texto-suave">
                    {[p.polo === "ativo" ? "cliente é autor" : p.polo === "passivo" ? "cliente é réu" : null,
                      p.parte_contraria && `contra ${p.parte_contraria}`, p.tribunal, p.classe, p.responsavel,
                      p.status !== "ativo" ? statusProcesso(p.status) : null].filter(Boolean).join(" · ")}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <Suspense fallback={null}>
        <FinanceiroCliente pessoaId={c.id} processos={c.processos.map((p) => ({ id: p.id, nome: p.numero_cnj }))} />
      </Suspense>

      {c.ativo && (
        <Secao titulo="Portal do cliente">
          <PortalCliente pessoaId={c.id} links={await api.linksPortal(c.id).catch(() => [])} telefone={c.whatsapp ?? c.telefone} />
        </Secao>
      )}

      <Suspense fallback={null}>
        <ConversaCliente pessoaId={c.id} processos={c.processos.map((p) => ({ id: p.id, numero: p.numero_cnj }))} />
      </Suspense>

      <Secao titulo="Documentos" contagem={c.documentos.length}>
        <ListaDocumentos documentos={c.documentos} mostrarProcesso zapsign={zapsign} />
        <details className="border-t border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Enviar documento do cliente</summary>
          <div className="mt-3"><EnviarDocumento pessoaId={c.id} tipoPadrao="documento_pessoal" /></div>
        </details>
      </Secao>

      <Suspense fallback={null}>
        <RelacionamentoCliente pessoaId={c.id} processos={c.processos.map((p) => ({ id: p.id, numero: p.numero_cnj }))} />
      </Suspense>

      <Secao titulo="Atendimentos" contagem={c.atendimentos.length}>
        <div className="border-b border-borda px-4 py-3">
          <FormAcao acao={registrarAtendimento} rotulo="Registrar atendimento" limparAoSalvar className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="id" value={c.id} />
            <div>
              <label className={rotuloCampo} htmlFor="at-canal">Canal</label>
              <select id="at-canal" name="canal" defaultValue="whatsapp" className={campo}>
                {["whatsapp", "telefone", "presencial", "videochamada", "email", "outro"].map((k) => <option key={k} value={k}>{canalAtendimento(k)}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="at-processo">Processo (opcional)</label>
              <select id="at-processo" name="processoId" defaultValue="" className={campo}>
                <option value="">Nenhum</option>
                {c.processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}</option>)}
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className={rotuloCampo} htmlFor="at-resumo">O que foi tratado *</label>
              <textarea id="at-resumo" name="resumo" required rows={2} className={campo} placeholder="Ex.: cliente enviou a carta de citação; explicado o prazo de contestação." />
            </div>
          </FormAcao>
        </div>
        {c.atendimentos.length === 0 ? <Vazio texto="Nenhum atendimento registrado." /> : (
          <ul className="divide-y divide-borda">
            {c.atendimentos.map((a) => (
              <li key={a.id} className="px-4 py-2.5 text-sm">
                <p className="text-xs text-texto-suave">
                  {dataBr(dataLocal(a.data_hora))} {hora(a.data_hora)} · {canalAtendimento(a.canal)} · {a.atendido_por}
                  {a.numero_cnj && a.processo_id && <> · <Link href={`/processos/${a.processo_id}`} className="font-mono hover:underline">{a.numero_cnj}</Link></>}
                </p>
                <p className="whitespace-pre-wrap">{a.resumo}</p>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}
