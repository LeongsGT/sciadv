import Link from "next/link";
import {
  definirSigilo, desligarContato, desrelacionarProcesso, editarPoloParte, encerrarProcesso, ligarContato, notaProcesso, novaParte, reativarProcesso,
  relacionarProcesso, removerParte,
} from "@/app/acoes";
import { Secao, Vazio } from "@/components/estado";
import { FormAcao, SelectSalva } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import type { ContatoResumo, ProcessoFicha, Usuario } from "@/lib/api";
import { dataBr, dataLocal, dinheiro, hora, statusPrazo, tipoDocumento } from "@/lib/formato";

const RESULTADO: Record<string, string> = {
  procedente: "Procedente", parcialmente_procedente: "Parcialmente procedente", improcedente: "Improcedente", acordo: "Acordo",
  extinto_sem_merito: "Extinto sem resolução do mérito", desistencia: "Desistência", outro: "Outro",
};
const RELACAO: Record<string, string> = { recurso: "Recurso", incidente: "Incidente", cumprimento_sentenca: "Cumprimento de sentença", apenso: "Apenso", outro: "Outro" };
const POLO: Record<string, string> = { ativo: "Autor / requerente", passivo: "Réu / requerido", terceiro: "Terceiro" };
export const RISCO: Record<string, string> = { provavel: "Provável", possivel: "Possível", remoto: "Remoto" };

type Item = { quando: string; tipo: string; cor: string; texto: React.ReactNode; detalhe?: string };

/** Linha do tempo unificada (backlog 34): andamentos, intimações, prazos, compromissos, documentos e notas. */
export function LinhaDoTempo({ p }: { p: ProcessoFicha }) {
  const itens: Item[] = [
    ...p.andamentos.map((a) => ({ quando: a.data_hora, tipo: a.eh_decisao ? "decisão" : "andamento", cor: a.eh_decisao ? "bg-atencao" : "bg-texto-suave",
      texto: a.descricao, detalhe: a.complemento ?? undefined })),
    ...p.intimacoes.map((i) => ({ quando: `${i.data_disponibilizacao.slice(0, 10)}T12:00:00Z`, tipo: "intimação", cor: "bg-destaque",
      texto: <Link href={`/intimacoes/${i.id}`} className="hover:underline">{i.resumo}</Link> })),
    ...p.prazos.map((z) => ({ quando: z.baixado_em ?? `${z.data_vencimento.slice(0, 10)}T12:00:00Z`, tipo: z.baixado_em ? "prazo cumprido" : "prazo",
      cor: z.baixado_em ? "bg-ok" : "bg-critico", texto: `${z.descricao} (${statusPrazo(z.status)}, fatal ${dataBr(z.data_vencimento)})` })),
    ...p.eventos.map((e) => ({ quando: e.inicio, tipo: e.cancelado_em ? "compromisso cancelado" : "compromisso", cor: "bg-violet-500", texto: e.titulo })),
    ...p.documentos.map((d) => ({ quando: d.criado_em, tipo: "documento", cor: "bg-sky-500",
      texto: <a href={`/documentos/${d.id}`} target="_blank" rel="noreferrer" className="hover:underline">{d.nome_arquivo}</a>, detalhe: `${tipoDocumento(d.tipo)} · ${d.enviado_por}` })),
    ...p.notas.map((n) => ({ quando: n.criado_em, tipo: "nota", cor: "bg-amber-500", texto: n.corpo, detalhe: n.autor })),
  ].sort((a, b) => b.quando.localeCompare(a.quando));
  return (
    <Secao titulo="Linha do tempo" contagem={itens.length}>
      {itens.length === 0 ? <Vazio texto="Nada registrado ainda." /> : (
        <ol className="relative mx-4 my-3 border-l border-borda">
          {itens.slice(0, 60).map((it, i) => (
            <li key={i} className="mb-3 ml-4">
              <span className={`absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-superficie ${it.cor}`} />
              <p className="text-xs text-texto-suave">{dataBr(dataLocal(it.quando))}{it.quando.endsWith("T12:00:00Z") ? "" : ` ${hora(it.quando)}`} · {it.tipo}</p>
              <div className="whitespace-pre-wrap text-sm">{it.texto}</div>
              {it.detalhe && <p className="text-xs text-texto-suave">{it.detalhe}</p>}
            </li>
          ))}
        </ol>
      )}
      <div className="border-t border-borda px-4 py-3">
        <FormAcao acao={notaProcesso} rotulo="Registrar nota" pendente="Salvando…" limparAoSalvar>
          <input type="hidden" name="id" value={p.id} />
          <label className="sr-only" htmlFor="nota-corpo">Nota interna</label>
          <textarea id="nota-corpo" name="corpo" required rows={2} placeholder="Nota interna (o cliente não vê). Use @Nome para avisar alguém da equipe." className={campo} />
        </FormAcao>
      </div>
    </Secao>
  );
}

export function Partes({ p, contatos = [] }: { p: ProcessoFicha; contatos?: ContatoResumo[] }) {
  return (
    <Secao titulo="Partes" contagem={p.partes.length}>
      <ul className="divide-y divide-borda">
        {p.partes.map((x) => (
          <li key={x.id} className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm">
              {x.pessoa_id ? <Link href={`/clientes/${x.pessoa_id}`} className="font-medium hover:underline">{x.nome}</Link> : <span className="font-medium">{x.nome}</span>}
              {x.eh_cliente && <span className="ml-2 rounded bg-destaque/15 px-1.5 py-0.5 text-[11px] text-destaque">cliente</span>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <SelectSalva acao={editarPoloParte} id={`${p.id}|${x.id}`} nome="polo" rotulo="Polo" valor={x.polo}
                           opcoes={Object.entries(POLO).map(([v, r]) => ({ valor: v, rotulo: r }))} />
              <details className="text-xs">
                <summary className="cursor-pointer text-texto-suave hover:text-critico">Remover</summary>
                <div className="mt-1">
                  <FormAcao acao={removerParte} rotulo="Confirmar" variante="perigo">
                    <input type="hidden" name="id" value={p.id} /><input type="hidden" name="parteId" value={x.id} />
                  </FormAcao>
                </div>
              </details>
            </div>
          </li>
        ))}
      </ul>
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Parte</summary>
        <div className="mt-3">
          <FormAcao acao={novaParte} rotulo="Incluir" limparAoSalvar className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="id" value={p.id} />
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="np-nome">Nome</label>
              <input id="np-nome" name="nome" className={campo} placeholder={contatos.length ? "Ou escolha abaixo dos contatos" : ""} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="np-polo">Polo</label>
              <select id="np-polo" name="polo" defaultValue="passivo" className={campo}>
                {Object.entries(POLO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            {contatos.length > 0 && (
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="np-contato">Parte já cadastrada nos contatos</label>
                <select id="np-contato" name="contatoId" defaultValue="" className={campo}>
                  <option value="">—</option>
                  {contatos.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.processos ? ` (${c.processos} processo(s))` : ""}</option>)}
                </select>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="ehCliente" /> É cliente do escritório (litisconsorte)</label>
          </FormAcao>
        </div>
      </details>
    </Secao>
  );
}

export function Relacionados({ p }: { p: ProcessoFicha }) {
  return (
    <Secao titulo="Processos relacionados" contagem={p.relacionados.length}>
      {p.relacionados.length === 0 ? <Vazio texto="Nenhum processo relacionado." /> : (
        <ul className="divide-y divide-borda">
          {p.relacionados.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <Link href={`/processos/${r.id}`} className="font-mono hover:underline">{r.numero_cnj}</Link>
                <p className="text-xs text-texto-suave">{RELACAO[r.tipo] ?? r.tipo}{r.direto ? "" : " (deste processo)"}{r.classe ? ` · ${r.classe}` : ""}</p>
              </div>
              <FormAcao acao={desrelacionarProcesso} rotulo="Desfazer" variante="secundario" className="flex items-center gap-2">
                <input type="hidden" name="id" value={p.id} /><input type="hidden" name="outroId" value={r.id} />
              </FormAcao>
            </li>
          ))}
        </ul>
      )}
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Relacionar processo</summary>
        <div className="mt-3">
          <FormAcao acao={relacionarProcesso} rotulo="Relacionar" limparAoSalvar className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="id" value={p.id} />
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="rel-num">Número CNJ (já cadastrado)</label>
              <input id="rel-num" name="numeroCnj" required className={`${campo} font-mono`} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="rel-tipo">O outro é</label>
              <select id="rel-tipo" name="tipo" defaultValue="recurso" className={campo}>
                {Object.entries(RELACAO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
          </FormAcao>
        </div>
      </details>
    </Secao>
  );
}

/** Sigilo e encerramento (só sócio e coordenação). */
export function Gestao({ p, usuarios }: { p: ProcessoFicha; usuarios: Usuario[] }) {
  const comAcesso = new Set(p.acessos.map((a) => a.id));
  return (
    <Secao titulo="Sigilo e encerramento">
      <div className="grid gap-4 px-4 py-3 lg:grid-cols-2">
        <FormAcao acao={definirSigilo} rotulo="Salvar sigilo" pendente="Salvando…" variante="secundario">
          <input type="hidden" name="id" value={p.id} />
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" name="sigiloso" defaultChecked={p.sigiloso_interno} /> Processo sigiloso dentro do escritório
          </label>
          <p className="text-xs text-texto-suave">Só as pessoas marcadas (e você) enxergam o processo, seus prazos, tarefas e documentos.</p>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <legend className="sr-only">Quem pode ver</legend>
            {usuarios.map((u) => (
              <label key={u.id} className="flex items-center gap-1.5">
                <input type="checkbox" name="acessos" value={u.id} defaultChecked={comAcesso.has(u.id) || u.eu} disabled={u.eu} /> {u.nome}
              </label>
            ))}
          </fieldset>
        </FormAcao>
        {p.status === "arquivado" ? (
          <div className="flex flex-col gap-2 text-sm">
            <p><strong>Encerrado</strong>{p.encerrado_em ? ` em ${dataBr(p.encerrado_em)}` : ""}{p.resultado ? ` · ${RESULTADO[p.resultado]}` : ""}</p>
            {p.motivo_encerramento && <p className="text-texto-suave">{p.motivo_encerramento}</p>}
            <FormAcao acao={reativarProcesso} rotulo="Reativar processo" variante="secundario"><input type="hidden" name="id" value={p.id} /></FormAcao>
          </div>
        ) : (
          <FormAcao acao={encerrarProcesso} rotulo="Encerrar processo" pendente="Encerrando…" variante="perigo" className="grid gap-2">
            <input type="hidden" name="id" value={p.id} />
            <div>
              <label className={rotuloCampo} htmlFor="enc-res">Resultado *</label>
              <select id="enc-res" name="resultado" required defaultValue="" className={campo}>
                <option value="" disabled>Escolha…</option>
                {Object.entries(RESULTADO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="enc-data">Encerrado em</label>
              <input id="enc-data" name="encerradoEm" type="date" className={campo} />
            </div>
            <textarea name="motivo" rows={2} placeholder="Observações (ex.: acordo homologado, trânsito em julgado em…)" aria-label="Observações" className={campo} />
            <label className="flex items-center gap-2 text-xs text-texto-suave"><input type="checkbox" name="mesmoComPrazos" /> Encerrar mesmo com prazos em aberto</label>
          </FormAcao>
        )}
      </div>
      {(p.risco || p.valor_provisionado) && (
        <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">
          Risco: {p.risco ? RISCO[p.risco] : "não avaliado"}{p.valor_provisionado ? ` · provisão ${dinheiro(p.valor_provisionado)}` : ""}
        </p>
      )}
    </Secao>
  );
}

const PAPEL_ENVOLVIDO: Record<string, string> = {
  advogado_adverso: "Advogado(a) da outra parte", perito: "Perito(a)", testemunha: "Testemunha", correspondente: "Correspondente", outro: "Outro",
};

/** Envolvidos além das partes (backlog 25): advogado da outra parte, perito, testemunhas, correspondente. */
export function Envolvidos({ p, contatos }: { p: ProcessoFicha; contatos: ContatoResumo[] }) {
  return (
    <Secao titulo="Envolvidos" contagem={p.envolvidos.length}>
      {p.envolvidos.length === 0 ? <Vazio texto="Advogado da outra parte, perito, testemunhas e correspondentes aparecem aqui." /> : (
        <ul className="divide-y divide-borda">
          {p.envolvidos.map((e) => (
            <li key={`${e.id}${e.papel}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <Link href={`/contatos/${e.id}`} className="font-medium hover:underline">{e.nome}</Link>
                <p className="text-xs text-texto-suave">
                  {[PAPEL_ENVOLVIDO[e.papel] ?? e.papel, e.oab ? `OAB ${e.oab}` : null, e.telefone, e.email, e.observacao].filter(Boolean).join(" · ")}
                </p>
              </div>
              <FormAcao acao={desligarContato} rotulo="Tirar" pendente="…" variante="secundario" className="flex items-center gap-2">
                <input type="hidden" name="processoId" value={p.id} /><input type="hidden" name="pessoaId" value={e.id} /><input type="hidden" name="papel" value={e.papel} />
              </FormAcao>
            </li>
          ))}
        </ul>
      )}
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Envolvido</summary>
        <div className="mt-3">
          <FormAcao acao={ligarContato} rotulo="Incluir" limparAoSalvar className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="processoId" value={p.id} />
            <div>
              <label className={rotuloCampo} htmlFor="en-papel">Papel</label>
              <select id="en-papel" name="papel" defaultValue="advogado_adverso" className={campo}>
                {Object.entries(PAPEL_ENVOLVIDO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="en-contato">Contato cadastrado</label>
              <select id="en-contato" name="pessoaId" defaultValue="" className={campo}>
                <option value="">— novo (preencha abaixo)</option>
                {contatos.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.oab ? ` · OAB ${c.oab}` : ""}</option>)}
              </select>
            </div>
            <div><label className={rotuloCampo} htmlFor="en-nome">Nome (novo)</label><input id="en-nome" name="nome" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="en-oab">OAB (advogado)</label><input id="en-oab" name="oab" placeholder="123456/MG" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="en-tel">Telefone</label><input id="en-tel" name="telefone" className={campo} /></div>
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="en-obs">Observação</label><input id="en-obs" name="observacao" maxLength={300} placeholder="Ex.: laudo previsto para março" className={campo} /></div>
          </FormAcao>
        </div>
      </details>
    </Secao>
  );
}

/** Aviso de conflito de interesses (backlog 30). */
export function AvisoConflito({ itens }: { itens: { texto: React.ReactNode; chave: string }[] }) {
  if (!itens.length) return null;
  return (
    <div role="alert" className="rounded-lg border border-atencao bg-atencao-fundo px-4 py-3 text-sm text-atencao">
      <p className="font-medium">⚠ Possível conflito de interesses</p>
      <ul className="mt-1 list-disc pl-5">{itens.map((i) => <li key={i.chave}>{i.texto}</li>)}</ul>
      <p className="mt-1 text-xs">Confira se é a mesma pessoa antes de seguir. O aviso compara CPF/CNPJ e o nome sem acentos e sem LTDA, S/A etc.</p>
    </div>
  );
}
