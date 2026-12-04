import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { agendarAtendimento, contatoEscritorio } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Página pública do escritório (backlog 187 e 188): contato que vira lead no funil e agendamento
// nos horários livres de cada advogado que abriu a agenda.
export const metadata: Metadata = { title: "Fale com o escritório" };

const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const AREAS: [string, string][] = [["civel", "Cível"], ["trabalhista", "Trabalhista"], ["previdenciario", "Previdenciário"], ["tributario", "Tributário"],
  ["criminal", "Criminal"], ["familia", "Família"], ["consumidor", "Consumidor"], ["administrativo", "Administrativo"], ["empresarial", "Empresarial"], ["outra", "Outra"]];

export default function PaginaEscritorio({ params, searchParams }: PageProps<"/e/[slug]">) {
  return (
    <main className="min-h-screen bg-fundo px-4 py-8 text-texto">
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

function Contato({ slug }: { slug: string }) {
  return (
    <FormAcao acao={contatoEscritorio} rotulo="Enviar mensagem" pendente="Enviando…" limparAoSalvar className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="slug" value={slug} />
      {/* Campo escondido: só robôs preenchem. */}
      <div className="hidden" aria-hidden="true"><label htmlFor="ct-site">Site</label><input id="ct-site" name="site" tabIndex={-1} autoComplete="off" /></div>
      <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ct-nome">Seu nome *</label><input id="ct-nome" name="nome" required maxLength={120} autoComplete="name" className={campo} /></div>
      <div><label className={rotuloCampo} htmlFor="ct-email">E-mail</label><input id="ct-email" name="email" type="email" autoComplete="email" className={campo} /></div>
      <div><label className={rotuloCampo} htmlFor="ct-tel">Telefone ou WhatsApp</label><input id="ct-tel" name="telefone" inputMode="tel" autoComplete="tel" className={campo} /></div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="ct-area">Assunto</label>
        <select id="ct-area" name="area" defaultValue="" className={campo}><option value="">Não sei dizer</option>{AREAS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
      </div>
      <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ct-msg">Conte brevemente o que aconteceu *</label><textarea id="ct-msg" name="mensagem" required rows={4} maxLength={3000} className={campo} /></div>
      <label className="flex items-start gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="aceite" required className="mt-1" />
        <span>Autorizo o escritório a usar estes dados para responder ao meu contato (LGPD).</span>
      </label>
    </FormAcao>
  );
}

async function Agendar({ slug, usuario }: { slug: string; usuario: string }) {
  let h: { advogado: string; titulo: string; duracao: number; modalidade: string; horarios: string[] };
  try {
    h = await apiPublica.horariosEscritorio(slug, usuario);
  } catch (erro) {
    return <p className="text-sm text-critico">{erro instanceof ErroApi ? erro.message : "Agenda indisponível."}</p>;
  }
  const porDia = new Map<string, string[]>();
  for (const x of h.horarios.slice(0, 120)) porDia.set(x.slice(0, 10), [...(porDia.get(x.slice(0, 10)) ?? []), x]);
  if (!porDia.size) return <p className="text-sm text-texto-suave">Sem horários livres nos próximos dias. Use o formulário de contato.</p>;
  return (
    <FormAcao acao={agendarAtendimento} rotulo="Confirmar horário" pendente="Marcando…" className="flex flex-col gap-3">
      <input type="hidden" name="slug" value={slug} /><input type="hidden" name="usuarioId" value={usuario} />
      <div className="hidden" aria-hidden="true"><label htmlFor="ag-site">Site</label><input id="ag-site" name="site" tabIndex={-1} autoComplete="off" /></div>
      <p className="text-sm">{h.titulo} com <strong>{h.advogado}</strong> · {h.duracao} min · {h.modalidade === "virtual" ? "por vídeo" : h.modalidade === "presencial" ? "no escritório" : "no escritório ou por vídeo"}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Escolha o horário</legend>
        {[...porDia.entries()].map(([dia, horas]) => (
          <div key={dia} className="flex flex-wrap items-center gap-1.5">
            <span className="w-24 text-xs text-texto-suave">{SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]} {dia.slice(8, 10)}/{dia.slice(5, 7)}</span>
            {horas.map((x) => (
              <label key={x} className="cursor-pointer rounded-md border border-borda px-2 py-1 text-sm has-[:checked]:border-destaque has-[:checked]:bg-destaque has-[:checked]:text-superficie">
                <input type="radio" name="horario" value={x} required className="sr-only" />{x.slice(11)}
              </label>
            ))}
          </div>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ag-nome">Seu nome *</label><input id="ag-nome" name="nome" required maxLength={120} autoComplete="name" className={campo} /></div>
        <div><label className={rotuloCampo} htmlFor="ag-email">E-mail</label><input id="ag-email" name="email" type="email" autoComplete="email" className={campo} /></div>
        <div><label className={rotuloCampo} htmlFor="ag-tel">Telefone ou WhatsApp</label><input id="ag-tel" name="telefone" inputMode="tel" autoComplete="tel" className={campo} /></div>
        <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ag-assunto">Assunto *</label><textarea id="ag-assunto" name="assunto" required rows={2} maxLength={1000} className={campo} /></div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="aceite" required className="mt-1" />
        <span>Autorizo o escritório a usar estes dados para o agendamento (LGPD).</span>
      </label>
    </FormAcao>
  );
}

async function Conteudo({ params, searchParams }: { params: PageProps<"/e/[slug]">["params"]; searchParams: PageProps<"/e/[slug]">["searchParams"] }) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  let p: Awaited<ReturnType<typeof apiPublica.paginaEscritorio>>;
  try {
    p = await apiPublica.paginaEscritorio(slug);
  } catch (erro) {
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{erro instanceof ErroApi ? erro.message : "Página indisponível."}</p>;
  }
  const advogado = typeof sp.advogado === "string" && p.advogados.some((a) => a.id === sp.advogado) ? sp.advogado : null;
  return (
    <>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{p.nome}</h1>
        {p.cidade && <p className="text-sm text-texto-suave">{p.cidade}{p.uf ? `/${p.uf}` : ""}</p>}
        {p.apresentacao && <p className="mt-3 whitespace-pre-wrap">{p.apresentacao}</p>}
        {p.areas && <p className="mt-2 text-sm text-texto-suave">Áreas: {p.areas}</p>}
      </header>
      {p.advogados.length > 0 && (
        <section className="flex flex-col gap-3 rounded-lg border border-borda bg-superficie p-4" aria-labelledby="agendar">
          <h2 id="agendar" className="font-medium">Marcar um atendimento</h2>
          <nav aria-label="Advogados" className="flex flex-wrap gap-2">
            {p.advogados.map((a) => (
              <Link key={a.id} href={`/e/${slug}?advogado=${a.id}#agendar`} aria-current={advogado === a.id ? "true" : undefined}
                    className={`rounded-full border px-3 py-1 text-sm ${advogado === a.id ? "border-destaque bg-destaque text-superficie" : "border-borda hover:bg-fundo"}`}>{a.nome}</Link>
            ))}
          </nav>
          {advogado ? <Agendar slug={slug} usuario={advogado} /> : <p className="text-sm text-texto-suave">Escolha com quem quer falar para ver os horários livres.</p>}
        </section>
      )}
      <section className="flex flex-col gap-3 rounded-lg border border-borda bg-superficie p-4" aria-labelledby="contato">
        <h2 id="contato" className="font-medium">Fale com o escritório</h2>
        <Contato slug={slug} />
      </section>
    </>
  );
}
