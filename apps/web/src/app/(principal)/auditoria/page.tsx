import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { campo, rotuloCampo } from "@/components/formularios";
import { api, ErroApi, type PaginaAuditoria, type PessoaEquipe, type RegistroAuditoria } from "@/lib/api";
import { dataBr, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Auditoria" };

// O que cada tabela auditada é, em português (backlog 20).
const TIPOS: Record<string, string> = {
  acesso: "Acessos (login, 2FA, sessões)",
  "app.prazos": "Prazos",
  "app.prazo_marcos": "Marcos de prazo",
  "app.tarefas": "Tarefas",
  "app.processos": "Processos",
  "app.processo_acessos": "Acesso a processo sigiloso",
  "app.intimacoes": "Intimações",
  "app.usuarios": "Equipe",
  "auth.credenciais": "Senhas",
  "app.convites": "Convites",
  "app.permissoes_papel": "Permissões",
  "app.oabs": "OABs monitoradas",
  "app.lancamentos": "Lançamentos financeiros",
  "app.contratos_honorarios": "Contratos de honorários",
  "app.escritorios": "Configurações do escritório",
  "app.calendario_escritorio": "Calendário do escritório",
};
const SINGULAR: Record<string, string> = {
  "app.prazos": "o prazo", "app.prazo_marcos": "o marco do prazo", "app.tarefas": "a tarefa", "app.processos": "o processo",
  "app.processo_acessos": "o acesso a processo sigiloso", "app.intimacoes": "a intimação", "app.usuarios": "a pessoa",
  "auth.credenciais": "a senha de", "app.convites": "o convite de", "app.permissoes_papel": "a permissão", "app.oabs": "a OAB",
  "app.lancamentos": "o lançamento", "app.contratos_honorarios": "o contrato", "app.escritorios": "as configurações do escritório",
  "app.calendario_escritorio": "o dia do calendário",
};
const EVENTOS: Record<string, string> = {
  login: "Entrou no SciAdv",
  login_recusado: "Tentativa de entrar com senha errada",
  login_2fa_recusado: "Código de verificação errado no login",
  "2fa_ligado": "Ligou a verificação em duas etapas",
  "2fa_desligado": "Desligou a verificação em duas etapas",
  sessoes_encerradas: "Encerrou as sessões abertas",
};
const VERBO = { INSERT: "Criou", UPDATE: "Alterou", DELETE: "Excluiu", EVENTO: "" } as const;
const CAMPOS: Record<string, string> = {
  status: "situação", responsavel_id: "responsável", data_vencimento: "vencimento", descricao: "descrição", titulo: "título",
  papel: "papel", ativo: "ativo", permitido: "permitido", sigiloso_interno: "sigilo", processo_id: "processo", acao: "ação",
  justificativa_baixa: "justificativa", valor: "valor", senha_hash: "senha", nome: "nome", revisor_id: "revisor",
  data_publicacao: "data de publicação", data_inicio: "início da contagem", baixado_por: "baixado por", baixado_em: "baixado em",
  comprovante_id: "comprovante", conferido_por: "conferido por", data_interna: "data interna", concluida_em: "concluída em",
};

function valor(v: unknown): string {
  if (v === null || v === undefined || v === "") return "vazio";
  if (typeof v === "boolean") return v ? "sim" : "não";
  if (typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(v)) return "…" + v.slice(-4);
  const t = typeof v === "string" ? v : JSON.stringify(v);
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}

function descrever(r: RegistroAuditoria): string {
  if (r.operacao === "EVENTO") {
    const acao = String(r.detalhe?.acao ?? "");
    const alvo = r.rotulo && r.usuario !== r.rotulo ? ` (${r.rotulo})` : "";
    return (EVENTOS[acao] ?? acao) + alvo;
  }
  const oque = SINGULAR[r.tabela] ?? r.tabela;
  return `${VERBO[r.operacao]} ${oque}${r.rotulo ? ` "${r.rotulo}"` : ""}`;
}

export default function Auditoria({ searchParams }: PageProps<"/auditoria">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Auditoria</h1>
        <p className="text-sm text-texto-suave">Quem fez o quê e quando. Os registros não podem ser alterados nem apagados, nem pelo sócio.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/auditoria">["searchParams"] }) {
  const q = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const filtro = { pessoa: um(q.pessoa), tipo: um(q.tipo), de: um(q.de), ate: um(q.ate), pagina: um(q.pagina) };
  let pagina: PaginaAuditoria, equipe: PessoaEquipe[];
  try {
    [pagina, equipe] = await Promise.all([api.auditoria(filtro), api.equipe()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const link = (n: number) => `/auditoria?${new URLSearchParams(Object.entries({ ...filtro, pagina: String(n) }).filter((x): x is [string, string] => !!x[1]))}`;

  return (
    <>
      <form className="grid gap-3 rounded-lg border border-borda bg-superficie p-4 sm:grid-cols-5">
        <div>
          <label className={rotuloCampo} htmlFor="a-pessoa">Pessoa</label>
          <select id="a-pessoa" name="pessoa" defaultValue={filtro.pessoa ?? ""} className={campo}>
            <option value="">Todas</option>
            {equipe.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={rotuloCampo} htmlFor="a-tipo">O quê</label>
          <select id="a-tipo" name="tipo" defaultValue={filtro.tipo ?? ""} className={campo}>
            <option value="">Tudo</option>
            {Object.entries(TIPOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="a-de">De</label>
          <input id="a-de" name="de" type="date" defaultValue={filtro.de ?? ""} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="a-ate">Até</label>
          <input id="a-ate" name="ate" type="date" defaultValue={filtro.ate ?? ""} className={campo} />
        </div>
        <div className="flex gap-2 sm:col-span-5">
          <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Filtrar</button>
          <Link href="/auditoria" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Limpar</Link>
        </div>
      </form>

      <Secao titulo="Registros" contagem={pagina.registros.length}>
        {pagina.registros.length === 0 ? (
          <p className="px-4 py-6 text-sm text-texto-suave">Nada encontrado com esses filtros.</p>
        ) : (
          <ul className="divide-y divide-borda">
            {pagina.registros.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:gap-4">
                <div className="shrink-0 text-xs text-texto-suave sm:w-36">
                  <p>{dataBr(r.criado_em)} {hora(r.criado_em)}</p>
                  {r.ip && <p className="font-mono">{r.ip}</p>}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="font-medium">{r.usuario ?? "Sistema"}</span>{" "}
                    <span className={r.operacao === "EVENTO" && String(r.detalhe?.acao).includes("recusado") ? "text-critico" : ""}>
                      {descrever(r).replace(/^./, (c) => c.toLowerCase())}
                    </span>
                    {r.processo_id && <> · <Link href={`/processos/${r.processo_id}`} className="text-destaque hover:underline">ver processo</Link></>}
                  </p>
                  {r.operacao === "UPDATE" && r.detalhe && (
                    <ul className="mt-0.5 text-xs text-texto-suave">
                      {Object.entries(r.detalhe as Record<string, [unknown, unknown]>).map(([campoNome, [antes, depois]]) => (
                        <li key={campoNome}>{CAMPOS[campoNome] ?? campoNome.replace(/_/g, " ")}: {valor(antes)} → {valor(depois)}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {(pagina.pagina > 1 || pagina.temMais) && (
          <div className="flex justify-between border-t border-borda px-4 py-3 text-sm">
            {pagina.pagina > 1 ? <Link href={link(pagina.pagina - 1)} className="text-destaque hover:underline">← Mais recentes</Link> : <span />}
            {pagina.temMais && <Link href={link(pagina.pagina + 1)} className="text-destaque hover:underline">Mais antigos →</Link>}
          </div>
        )}
      </Secao>
    </>
  );
}
