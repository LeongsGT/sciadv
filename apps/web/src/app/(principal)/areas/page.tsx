import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "./_bloco";
import { CadastroArea } from "./_registro";

export const metadata: Metadata = { title: "Áreas do direito" };

// Áreas do direito (backlog 373 a 385): os cadastros que cada área precisa, num só lugar, e o que
// está vencendo em todos eles. Os cálculos de cada área têm tela própria (links no topo).

const CALCULOS = [
  { href: "/previdenciario", titulo: "Previdenciário", texto: "CNIS, tempo, carência, regras da EC 103 e a RMI." },
  { href: "/trabalhista", titulo: "Trabalhista", texto: "Rescisão, horas extras, adicionais e FGTS." },
  { href: "/acordos", titulo: "Acordos", texto: "Parcelas, garantia, descumprimento e cumprimento de sentença." },
  { href: "/lotes", titulo: "Ação em lote", texto: "Peça por linha de planilha e triagem dos andamentos repetidos." },
] as const;

export default function Areas({ searchParams }: PageProps<"/areas">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Áreas do direito</h1>
        <p className="text-sm text-texto-suave">
          O que cada área precisa e um sistema genérico não dá: o cálculo próprio, o controle próprio e a data que não pode passar.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/areas">["searchParams"] }) {
  const sp = await searchParams;
  let registros;
  try {
    registros = await api.registros();
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar as áreas."} />;
  }
  // O que não é cálculo nem tem tela própria aparece aqui como cadastro.
  const cadastros = registros.filter((r) => !r.pai);
  const atual = cadastros.find((r) => r.chave === sp.registro) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <Bloco titulo="Os cálculos de cada área" descricao="Cada um abre com a lei que usa escrita na memória de cálculo.">
        <div className="grid gap-3 sm:grid-cols-2">
          {CALCULOS.map((c) => (
            <Link key={c.href} href={c.href} className="rounded-md border border-borda bg-superficie p-3 hover:bg-fundo">
              <div className="text-sm font-medium">{c.titulo}</div>
              <div className="text-xs text-texto-suave">{c.texto}</div>
            </Link>
          ))}
        </div>
      </Bloco>

      <Suspense fallback={<Carregando texto="Conferindo o que vence…" />}>
        <Vencendo />
      </Suspense>

      <Bloco titulo="Cadastros das áreas" descricao="Escolha o cadastro para ver o que já está lá e incluir.">
        <div className="flex flex-wrap gap-2">
          {cadastros.map((r) => (
            <Link
              key={r.chave}
              href={`/areas?registro=${r.chave}`}
              className={`rounded-md border px-3 py-1.5 text-sm ${
                atual?.chave === r.chave ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
              }`}
            >
              {r.titulo}
            </Link>
          ))}
        </div>
      </Bloco>

      {atual && (
        <Bloco titulo={atual.titulo}>
          <Suspense fallback={<Carregando />}>
            <Lista chave={atual.chave} />
          </Suspense>
        </Bloco>
      )}
    </div>
  );
}

async function Lista({ chave }: { chave: string }) {
  const [registros, linhas] = await Promise.all([api.registros(), api.registroLinhas(chave)]);
  const registro = registros.find((r) => r.chave === chave);
  if (!registro) return <ErroCarga mensagem="Cadastro desconhecido." />;
  return <CadastroArea registro={registro} linhas={linhas} />;
}

async function Vencendo() {
  let dados;
  try {
    dados = await api.registrosVencendo(30);
  } catch {
    return null;
  }
  return (
    <Bloco titulo="Vencendo nos próximos 30 dias" descricao="Certidão, contrato do cliente e prazo de laudo: o que caduca sem avisar.">
      {dados.grupos.length === 0
        ? <Vazio texto="Nada vencendo nos próximos 30 dias." />
        : (
          <div className="flex flex-col gap-3">
            {dados.grupos.map((g) => (
              <div key={g.registro}>
                <div className="text-sm font-medium">{g.aviso} <span className="text-texto-suave">({g.itens.length})</span></div>
                <ul className="mt-1 flex flex-col gap-1 text-sm">
                  {g.itens.slice(0, 8).map((i) => (
                    <li key={i.id} className="flex flex-wrap items-baseline gap-x-2">
                      <span>{String(i.tipo ?? i.objeto ?? i.nome ?? g.titulo)}</span>
                      <span className="text-xs text-texto-suave">
                        {String(i.valida_ate ?? i.fim ?? i.prazo_laudo ?? "").slice(0, 10).split("-").reverse().join("/")}
                      </span>
                    </li>
                  ))}
                </ul>
                <Link href={`/areas?registro=${g.registro}`} className="mt-1 inline-block text-xs underline">Ver {g.titulo.toLowerCase()}</Link>
              </div>
            ))}
          </div>
        )}
    </Bloco>
  );
}
