import Link from "next/link";
import {
  configurarLembreteCliente, criarPrescricao, importarArquivoCalendario, marcarRevisaoCalendario, registrarConsultaPortal, registrarIntimacaoPortal,
  registrarInterrupcao, resolverPrescricao,
} from "@/app/acoes";
import { Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, type Prescricao } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr } from "@/lib/formato";

// Prazos e intimações, terceira rodada (backlog 231 a 240): componentes das telas.

const prazoTexto = (p: Pick<Prescricao, "anos" | "meses" | "dias">) =>
  [p.anos && `${p.anos} ano(s)`, p.meses && `${p.meses} mes(es)`, p.dias && `${p.dias} dia(s)`].filter(Boolean).join(" e ");
const tom = (d: number) => (d < 0 ? "text-critico" : d <= 30 ? "text-critico" : d <= 90 ? "text-atencao" : "text-texto-suave");

/** 233: lista de prescrições e decadências, com interrupção, suspensão e resolução. */
export function ListaPrescricoes({ itens, mostrarProcesso = false }: { itens: Prescricao[]; mostrarProcesso?: boolean }) {
  if (!itens.length) return <Vazio texto="Nenhuma prescrição ou decadência em aberto." />;
  return (
    <ul className="divide-y divide-borda">
      {itens.map((x) => (
        <li key={x.id} className="flex flex-col gap-2 px-4 py-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium">{x.natureza === "decadencia" ? "Decadência" : "Prescrição"}: {x.descricao}</p>
            <span className={`text-xs font-semibold ${tom(x.dias_restantes)}`}>
              vence {dataBr(x.vencimento)} · {x.dias_restantes < 0 ? `venceu há ${-x.dias_restantes} dia(s)` : `${x.dias_restantes} dia(s)`}
            </span>
          </div>
          <p className="text-xs text-texto-suave">
            {prazoTexto(x)} a partir de {dataBr(x.marco_inicial)}{x.interrupcao ? ` · interrompida em ${dataBr(x.interrupcao)}` : ""}
            {x.suspensoes.length ? ` · ${x.memoria.diasSuspensos} dia(s) suspenso(s)` : ""}{x.fundamento ? ` · ${x.fundamento}` : ""}
            {mostrarProcesso && (x.numero_cnj ? <> · <Link href={`/processos/${x.processo_id}`} className="text-destaque underline">{x.numero_cnj}</Link></> : x.cliente ? ` · ${x.cliente}` : "")}
            {" · "}{x.responsavel}
          </p>
          {x.memoria.avisos.map((a) => <p key={a} className="rounded bg-atencao-fundo px-2 py-1 text-xs text-atencao">{a}</p>)}
          <details className="text-xs">
            <summary className="cursor-pointer text-destaque">Interrupção, suspensão ou resolver</summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <FormAcao acao={registrarInterrupcao} rotulo="Recalcular" variante="secundario" className="flex flex-col gap-2">
                <input type="hidden" name="id" value={x.id} />
                <input type="hidden" name="suspensoes" value={JSON.stringify(x.suspensoes)} />
                <div><label className={rotuloCampo} htmlFor={`int-${x.id}`}>Interrompida em (citação, protesto, reconhecimento)</label>
                  <input id={`int-${x.id}`} name="interrupcao" type="date" className={campo} /></div>
                <p className="text-texto-suave">ou um período suspenso:</p>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={rotuloCampo} htmlFor={`si-${x.id}`}>De</label><input id={`si-${x.id}`} name="suspensaoInicio" type="date" className={campo} /></div>
                  <div><label className={rotuloCampo} htmlFor={`sf-${x.id}`}>Até</label><input id={`sf-${x.id}`} name="suspensaoFim" type="date" className={campo} /></div>
                </div>
                <div><label className={rotuloCampo} htmlFor={`sm-${x.id}`}>Motivo da suspensão</label><input id={`sm-${x.id}`} name="suspensaoMotivo" maxLength={200} className={campo} /></div>
              </FormAcao>
              <FormAcao acao={resolverPrescricao} rotulo="Marcar como resolvida" variante="secundario" className="flex flex-col gap-2">
                <input type="hidden" name="id" value={x.id} />
                <div><label className={rotuloCampo} htmlFor={`res-${x.id}`}>O que aconteceu</label>
                  <input id={`res-${x.id}`} name="resolucao" required maxLength={500} placeholder="Ex.: ação ajuizada em 10/03" className={campo} /></div>
              </FormAcao>
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}

/** 233: cadastro na ficha do processo. */
export async function PrescricoesDoProcesso({ processoId }: { processoId: string }) {
  const [itens, usuarios] = await Promise.all([api.prescricoes({ processoId }).catch(() => []), api.usuarios().catch(() => [])]);
  return (
    <Secao titulo="Prescrição e decadência" contagem={itens.length}>
      <ListaPrescricoes itens={itens} />
      <details className="border-t border-borda px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium text-destaque">Cadastrar prescrição ou decadência</summary>
        <FormAcao acao={criarPrescricao} rotulo="Calcular e salvar" limparAoSalvar className="mt-3 grid gap-3 sm:grid-cols-6">
          <input type="hidden" name="processoId" value={processoId} />
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="pr-nat">Natureza</label>
            <select id="pr-nat" name="natureza" className={campo}><option value="prescricao">Prescrição</option><option value="decadencia">Decadência</option></select></div>
          <div className="sm:col-span-4"><label className={rotuloCampo} htmlFor="pr-desc">O que prescreve</label>
            <input id="pr-desc" name="descricao" required maxLength={300} placeholder="Ex.: cobrança dos aluguéis de 2024" className={campo} /></div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="pr-marco">Marco inicial</label><input id="pr-marco" name="marcoInicial" type="date" required className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="pr-anos">Anos</label><input id="pr-anos" name="anos" type="number" min={0} max={100} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="pr-meses">Meses</label><input id="pr-meses" name="meses" type="number" min={0} max={1200} className={campo} /></div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="pr-dias">Dias</label><input id="pr-dias" name="dias" type="number" min={0} className={campo} /></div>
          <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="pr-fund">Fundamento (opcional)</label>
            <input id="pr-fund" name="fundamento" maxLength={300} placeholder="Ex.: CC, art. 206, § 3º, I" className={campo} /></div>
          <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="pr-resp">Responsável</label>
            <select id="pr-resp" name="responsavelId" className={campo}>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select></div>
          <p className="text-xs text-texto-suave sm:col-span-6">
            Anos e meses vencem no dia de igual número do marco; em feriado ou fim de semana, no dia útil seguinte. O responsável é avisado
            180, 90, 30 e 7 dias antes. Confira sempre o prazo legal do caso.
          </p>
        </FormAcao>
      </details>
    </Secao>
  );
}

/** 237: intimação recebida no portal do tribunal, na ficha do processo. */
export function IntimacaoPortal({ processoId }: { processoId: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-destaque">Registrar intimação recebida no portal (PJe, eproc, e-SAJ)</summary>
      <FormAcao acao={registrarIntimacaoPortal} rotulo="Registrar" limparAoSalvar className="mt-3 grid gap-3 sm:grid-cols-3">
        <input type="hidden" name="processoId" value={processoId} />
        <div><label className={rotuloCampo} htmlFor="ip-sis">Sistema</label>
          <select id="ip-sis" name="sistema" className={campo}>{["PJe", "eproc", "e-SAJ", "Projudi", "outro"].map((s) => <option key={s}>{s}</option>)}</select></div>
        <div><label className={rotuloCampo} htmlFor="ip-env">Enviada ao portal em</label><input id="ip-env" name="envio" type="date" required className={campo} /></div>
        <div><label className={rotuloCampo} htmlFor="ip-con">Aberta em (se já abriu)</label><input id="ip-con" name="consulta" type="date" className={campo} /></div>
        <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="ip-teor">Texto da intimação</label>
          <textarea id="ip-teor" name="teor" required rows={4} maxLength={50000} className={campo} /></div>
        <p className="text-xs text-texto-suave sm:col-span-3">
          Sem abrir no portal, a intimação conta como feita no fim de 10 dias corridos do envio (Lei 11.419/2006, art. 5º, § 3º). O responsável é avisado 2 dias antes.
        </p>
      </FormAcao>
    </details>
  );
}

/** 237: no detalhe da intimação do portal, a data da ciência e o registro da consulta. */
export async function CienciaDoPortal({ id }: { id: string }) {
  const c = await api.cienciaPortal(id).catch(() => null);
  if (!c) return null;
  return (
    <div className="mb-3 rounded-md border border-borda bg-fundo px-3 py-2 text-sm">
      <p>
        Ciência {c.motivo === "consulta" ? "pela consulta no portal" : "automática"} em <strong>{dataBr(c.ciencia)}</strong>
        {c.motivo === "tacita" ? ` (sem abrir até ${dataBr(c.limiteConsulta)})` : ""}. Use essa data como a publicação no prazo.
      </p>
      {c.avisos.map((a) => <p key={a} className="mt-1 text-xs text-atencao">{a}</p>)}
      <FormAcao acao={registrarConsultaPortal} rotulo="Registrar a consulta" variante="secundario" className="mt-2 flex flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={id} />
        <div><label className={rotuloCampo} htmlFor="cons-data">Aberta no portal em</label><input id="cons-data" name="data" type="date" required className={campo} /></div>
      </FormAcao>
    </div>
  );
}

/** 231 e 240: revisão anual e transferência do calendário entre instalações. */
export async function RevisaoETransferencia({ ano }: { ano: number }) {
  const [r, eu] = await Promise.all([api.revisaoCalendario(ano).catch(() => null), api.eu().catch(() => null)]);
  const gestor = eu?.papel === "socio_admin" || eu?.papel === "coordenador";
  if (!r) return null;
  return (
    <Secao titulo={`Revisão do calendário de ${r.ano}`}>
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p>
          {r.nacionais} feriado(s) nacional(is){r.recesso ? ", o recesso de dezembro" : ""} e {r.locais} evento(s) do escritório
          {r.do_catalogo ? ` (${r.do_catalogo} do catálogo)` : ""}.
        </p>
        {r.revisao
          ? <p className="text-ok">Conferido por {r.revisao.por} em {dataBr(r.revisao.conferido_em.slice(0, 10))}{r.revisao.observacao ? `: ${r.revisao.observacao}` : ""}.</p>
          : <p className="text-atencao">Ainda não conferido. Confira os feriados do tribunal e da comarca e as portarias do ano.</p>}
        {gestor && (
          <FormAcao acao={marcarRevisaoCalendario} rotulo={r.revisao ? "Conferir de novo" : "Marcar como conferido"} variante="secundario" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="ano" value={r.ano} />
            <div className="min-w-60 flex-1"><label className={rotuloCampo} htmlFor="rev-obs">Observação (o que foi conferido)</label>
              <input id="rev-obs" name="observacao" maxLength={1000} className={campo} /></div>
          </FormAcao>
        )}
        <div className="border-t border-borda pt-3">
          <p className="font-medium">Levar para outra instalação</p>
          <p className="text-xs text-texto-suave">O arquivo leva os feriados e as suspensões cadastrados pelo escritório (não os nacionais, que já vêm no SciAdv).</p>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <a href={`/calendario-exportar?ano=${r.ano}`} className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Baixar o calendário de {r.ano}</a>
            <a href="/calendario-exportar" className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Baixar todos os anos</a>
          </div>
          {gestor && (
            <FormAcao acao={importarArquivoCalendario} rotulo="Importar" variante="secundario" className="mt-3 flex flex-wrap items-end gap-2">
              <div><label className={rotuloCampo} htmlFor="cal-arq">Arquivo de calendário (.json)</label>
                <input id="cal-arq" name="arquivo" type="file" accept=".json,application/json" required className="block text-sm" /></div>
            </FormAcao>
          )}
        </div>
      </div>
    </Secao>
  );
}

/** 235: taxa de acerto da leitura automática. */
export async function AcertoLeitura() {
  const a = await api.acertoLeitura().catch(() => null);
  if (!a || !a.geral.prazos) return null;
  const linha = (rotulo: string, x: typeof a.geral) => x.prazos ? <li>{rotulo}: <strong>{x.acerto}%</strong> <span className="text-texto-suave">({x.seguidas} de {x.prazos} seguidas)</span></li> : null;
  return (
    <Secao titulo="Acerto da leitura automática (12 meses)">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <p className="text-xs text-texto-suave">Dos prazos criados a partir de intimações com sugestão: quantos ficaram com o tipo e a quantidade sugeridos.</p>
        <ul>{linha("Geral", a.geral)}{linha("Assistente de IA", a.ia)}{linha("Regras pelo texto", a.regras)}</ul>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Acerto por tipo de intimação">
          <table className="w-full min-w-[28rem] text-xs">
            <thead><tr className="text-texto-suave"><th scope="col" className="py-1 text-left">Origem</th><th scope="col" className="py-1 text-left">Tipo de intimação</th>
              <th scope="col" className="py-1 text-right">Seguidas</th><th scope="col" className="py-1 text-right">Corrigidas</th><th scope="col" className="py-1 text-right">Tipo trocado</th><th scope="col" className="py-1 text-right">Dias trocados</th></tr></thead>
            <tbody>
              {a.porTipo.map((t) => (
                <tr key={`${t.origem}-${t.classificacao}`} className="border-t border-borda">
                  <td className="py-1">{t.origem === "ia" ? "IA" : "Regras"}</td><td className="py-1">{t.classificacao}</td>
                  <td className="py-1 text-right tabular-nums">{t.seguidas}</td><td className="py-1 text-right tabular-nums">{t.corrigidas}</td>
                  <td className="py-1 text-right tabular-nums">{t.tipo_trocado}</td><td className="py-1 text-right tabular-nums">{t.quantidade_trocada}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Secao>
  );
}

/** 239: lembrete de audiência e perícia ao cliente e às testemunhas. */
export async function LembreteCliente() {
  const l = await api.lembreteCliente().catch(() => null);
  if (!l) return null;
  return (
    <Secao titulo="Lembrete de audiência e perícia ao cliente">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          O cliente do processo e as testemunhas e peritos cadastrados recebem um e-mail antes da audiência ou da perícia, com data, hora e local.
          Usa o e-mail do escritório; só vai para quem tem e-mail no cadastro.
        </p>
        <FormAcao acao={configurarLembreteCliente} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-2">
          <div><label className={rotuloCampo} htmlFor="lc-dias">Enviar</label>
            <select id="lc-dias" name="dias" defaultValue={l.dias ?? ""} className={campo}>
              <option value="">Desligado</option>
              {[1, 2, 3, 5, 7, 10].map((d) => <option key={d} value={d}>{d} dia(s) antes</option>)}
            </select></div>
        </FormAcao>
        {l.enviados.length > 0 && (
          <ul className="text-xs text-texto-suave">
            {l.enviados.slice(0, 5).map((e, k) => <li key={k}>{dataBr(e.enviado_em.slice(0, 10))} · {e.pessoa} ({e.papel}) · {e.titulo}{e.erro ? ` · não enviado: ${e.erro}` : ""}</li>)}
          </ul>
        )}
      </div>
    </Secao>
  );
}
