import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { enviarLogoDoTimbre, salvarCarimbo, salvarTimbre } from "@/app/acoes/timbre";
import { Carregando, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api } from "@/lib/api";
import type { PadraoCarimbo } from "@/lib/api/timbre";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Timbre e carimbo" };

// Timbre do escritório (backlog 423) e padrões de carimbo de páginas (431).
//
// Os dois são cadastro da gestão, e os dois decidem como o papel sai: um manda no cabeçalho, o
// outro na numeração das folhas. Por isso ficam na mesma tela, em abas.

const CANTOS = [
  { valor: "inferior_direito", rotulo: "Rodapé, à direita" },
  { valor: "inferior_esquerdo", rotulo: "Rodapé, à esquerda" },
  { valor: "inferior_centro", rotulo: "Rodapé, centralizado" },
  { valor: "superior_direito", rotulo: "Cabeçalho, à direita" },
  { valor: "superior_esquerdo", rotulo: "Cabeçalho, à esquerda" },
] as const;

const nomeCanto = (c: string) => CANTOS.find((x) => x.valor === c)?.rotulo ?? c;

const ABAS = [
  { id: "timbre", rotulo: "Timbre" },
  { id: "carimbo", rotulo: "Carimbo de páginas" },
] as const;

type Aba = (typeof ABAS)[number]["id"];
type Sp = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Sp> };

const s = (sp: Sp, nome: string) => (typeof sp[nome] === "string" ? (sp[nome] as string) : "");

export default function TimbrePage({ searchParams }: Props) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Timbre e carimbo</h1>
        <p className="text-sm text-texto-suave">
          O cabeçalho que sai no recibo, na fatura, na pauta e no relatório ao cliente, e como as folhas da peça são
          numeradas. Só a gestão altera os dois.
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
  const aba: Aba = sp.aba === "carimbo" ? "carimbo" : "timbre";
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={`/timbre?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      <Suspense fallback={<Carregando />}>
        {aba === "carimbo" ? <PainelCarimbo partir={s(sp, "partir")} /> : <PainelTimbre />}
      </Suspense>
    </div>
  );
}

async function PainelTimbre() {
  const t = await api.timbre();
  const marca = t.timbre;
  return (
    <>
      {t.aviso && (
        <div className="rounded-lg border border-aviso/50 bg-aviso-fundo px-4 py-3 text-sm">{t.aviso}</div>
      )}

      <Bloco
        titulo="O logo"
        descricao="Entra em toda folha impressa, por isso o limite é de 2 MB. PNG, JPEG ou SVG — o SVG imprime bem em qualquer tamanho."
      >
        {t.temLogo ? (
          <div className="flex flex-wrap items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- o logo é do escritório, de tamanho desconhecido, e next/image exigiria dimensão fixa */}
            <img src="/timbre-logo" alt="Logo do escritório" className="max-h-24 max-w-64 rounded border border-borda bg-white object-contain p-2" />
            <p className="text-xs text-texto-suave">
              {marca?.logo_largura && marca?.logo_altura
                ? `${marca.logo_largura} por ${marca.logo_altura} pontos`
                : "tamanho não lido (SVG não tem medida fixa)"}
              {marca?.logo_bytes ? ` · ${Math.round(marca.logo_bytes / 1024)} KB` : ""}
              {marca?.logo_mime ? ` · ${marca.logo_mime}` : ""}
            </p>
          </div>
        ) : (
          <Vazio texto="Nenhum logo enviado: as impressões saem só com o nome e o CNPJ." />
        )}
        <div className="mt-3">
          <FormAcao acao={enviarLogoDoTimbre} rotulo="Enviar o logo" pendente="Enviando…">
            <div>
              <label htmlFor="logo" className={rotuloCampo}>Imagem do logo</label>
              <input
                id="logo" name="logo" type="file" required accept="image/png,image/jpeg,image/svg+xml"
                className="block w-full text-sm text-texto-suave file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-borda file:bg-superficie file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-texto hover:file:bg-fundo"
              />
              <p className="mt-1 text-xs text-texto-suave">
                Abaixo de 300 pontos de largura o logo sai serrilhado no papel; o sistema avisa quando é o caso.
              </p>
            </div>
          </FormAcao>
        </div>
      </Bloco>

      <Bloco
        titulo="Cabeçalho, rodapé e cor"
        descricao="O nome e o CNPJ não se cadastram aqui: vêm do cadastro do escritório, para não existirem em dois lugares."
      >
        {t.escritorio && (
          <p className="mb-3 text-sm">
            {t.escritorio.nome}
            <span className="text-xs text-texto-suave">
              {t.escritorio.cnpj ? ` · CNPJ ${t.escritorio.cnpj}` : ""}
              {t.escritorio.cidade ? ` · ${t.escritorio.cidade}${t.escritorio.uf ? `/${t.escritorio.uf}` : ""}` : ""}
            </span>
          </p>
        )}
        <FormAcao acao={salvarTimbre} rotulo="Guardar o timbre">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="cabecalho" className={rotuloCampo}>Cabeçalho</label>
              <textarea id="cabecalho" name="cabecalho" rows={2} maxLength={500} className={campo}
                        defaultValue={marca?.cabecalho ?? ""} placeholder="Endereço, telefone, e-mail…" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="rodape" className={rotuloCampo}>Rodapé</label>
              <textarea id="rodape" name="rodape" rows={2} maxLength={500} className={campo}
                        defaultValue={marca?.rodape ?? ""} placeholder="Site, OAB, aviso de confidencialidade…" />
            </div>
            <div>
              <label htmlFor="cor" className={rotuloCampo}>Cor da marca (#RRGGBB)</label>
              <input id="cor" name="cor" className={campo} maxLength={7} pattern="#[0-9A-Fa-f]{6}"
                     defaultValue={marca?.cor ?? ""} placeholder="#1b4332" />
              <p className="mt-1 text-xs text-texto-suave">Pinta o nome e a linha do cabeçalho impresso.</p>
            </div>
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className={rotuloCampo}>Onde o timbre aparece</legend>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="nasImpressoes" value="sim" defaultChecked={marca?.nas_impressoes ?? true} />
                Impressões para o cliente (recibo, fatura, pauta)
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="nosRelatorios" value="sim" defaultChecked={marca?.nos_relatorios ?? true} />
                Relatórios
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="nasPecas" value="sim" defaultChecked={marca?.nas_pecas ?? false} />
                Peças processuais
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="noPortal" value="sim" defaultChecked={marca?.no_portal ?? true} />
                Portal do cliente
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="nosEmails" value="sim" defaultChecked={marca?.nos_emails ?? true} />
                E-mails enviados pelo sistema
              </label>
            </fieldset>
          </div>
        </FormAcao>
        {marca?.atualizado_em && (
          <p className="mt-3 text-xs text-texto-suave">
            Última alteração por {marca.atualizado_por ?? "alguém da gestão"} em{" "}
            {String(marca.atualizado_em).slice(0, 10).split("-").reverse().join("/")}.
          </p>
        )}
      </Bloco>
    </>
  );
}

async function PainelCarimbo({ partir }: { partir: string }) {
  const r = await api.carimbos();
  const base = r.deOndePartir.find((p) => p.chave === partir);
  return (
    <>
      <div className="rounded-lg border border-aviso/50 bg-aviso-fundo px-4 py-3 text-sm">{r.aviso}</div>

      <Bloco titulo="Os padrões do escritório" descricao="O preferido é o que o carimbo usa quando ninguém escolhe outro.">
        {r.padroes.length === 0 ? (
          <Vazio texto="Nenhum padrão cadastrado: duplique um dos de partida abaixo e ajuste." />
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {r.padroes.map((p) => (
              <li key={p.id} className="rounded-md border border-borda bg-superficie p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {p.nome}
                    {p.padrao && <span className="ml-2 rounded bg-ok/10 px-1.5 py-0.5 text-xs text-ok">preferido</span>}
                  </span>
                  <span className="text-xs text-texto-suave">{p.sistema ?? "qualquer sistema"}</span>
                </div>
                <p className="mt-1 font-mono text-xs">{p.formato}</p>
                <p className="text-xs text-texto-suave">
                  {nomeCanto(p.canto)} · margem {p.margem} · fonte {p.tamanhoFonte} · começa em {p.primeiroNumero}
                  {p.pularPaginas.length > 0 ? ` · pula a(s) página(s) ${p.pularPaginas.join(", ")}` : ""}
                  {p.prefixo ? ` · prefixo "${p.prefixo}"` : ""}
                </p>
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer">Alterar este padrão</summary>
                  <div className="mt-2">
                    <FormularioCarimbo campos={r.campos} valores={p} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Bloco>

      <Bloco titulo="De onde partir" descricao="Sugestões para duplicar e ajustar, não regra de tribunal.">
        <ul className="flex flex-col gap-1 text-sm">
          {r.deOndePartir.map((p) => (
            <li key={p.chave} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-borda/50 py-1">
              <span>
                <span className="font-mono text-xs">{p.formato}</span>
                <span className="text-xs text-texto-suave"> · {nomeCanto(p.canto)} · margem {p.margem} · fonte {p.tamanhoFonte}</span>
              </span>
              <Link href={`/timbre?aba=carimbo&partir=${p.chave}`} className="text-xs underline">Usar como ponto de partida</Link>
            </li>
          ))}
        </ul>
      </Bloco>

      <Bloco
        titulo={base ? `Novo padrão, partindo de "${base.formato}"` : "Novo padrão"}
        descricao={`No formato cabem os campos ${r.campos.map((c) => `{${c}}`).join(", ")}. Quem usa {prefixo} precisa preencher o prefixo.`}
      >
        <FormularioCarimbo campos={r.campos} valores={base ? { ...base, nome: "", sistema: null, padrao: false } : null} />
      </Bloco>
    </>
  );
}

/** O mesmo formulário serve para cadastrar e para alterar: com `id`, a API atualiza. */
function FormularioCarimbo({ campos, valores }: {
  campos: readonly string[];
  valores: (Partial<PadraoCarimbo> & { formato: string; canto: string; margem: number; tamanhoFonte: number; primeiroNumero: number; pularPaginas: number[]; prefixo: string | null }) | null;
}) {
  const sufixo = valores?.id ?? "novo";
  return (
    <FormAcao acao={salvarCarimbo} rotulo={valores?.id ? "Guardar alterações" : "Cadastrar padrão"} limparAoSalvar={!valores?.id}>
      {valores?.id && <input type="hidden" name="id" value={valores.id} />}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`nome-${sufixo}`} className={rotuloCampo}>Nome *</label>
          <input id={`nome-${sufixo}`} name="nome" className={campo} required maxLength={80} defaultValue={valores?.nome ?? ""} />
        </div>
        <div>
          <label htmlFor={`sistema-${sufixo}`} className={rotuloCampo}>Sistema do tribunal</label>
          <input id={`sistema-${sufixo}`} name="sistema" className={campo} maxLength={40} defaultValue={valores?.sistema ?? ""} placeholder="PJe, eproc, Projudi…" />
        </div>
        <div>
          <label htmlFor={`canto-${sufixo}`} className={rotuloCampo}>Canto *</label>
          <select id={`canto-${sufixo}`} name="canto" className={campo} defaultValue={valores?.canto ?? "inferior_direito"}>
            {CANTOS.map((c) => <option key={c.valor} value={c.valor}>{c.rotulo}</option>)}
          </select>
        </div>
        <div className="sm:col-span-3">
          <label htmlFor={`formato-${sufixo}`} className={rotuloCampo}>Formato *</label>
          <input id={`formato-${sufixo}`} name="formato" className={`${campo} font-mono`} required maxLength={120}
                 defaultValue={valores?.formato ?? "Página {n} de {total}"} />
          <p className="mt-1 text-xs text-texto-suave">Campos aceitos: {campos.map((c) => `{${c}}`).join(", ")}.</p>
        </div>
        <div>
          <label htmlFor={`margem-${sufixo}`} className={rotuloCampo}>Margem (pontos) *</label>
          <input id={`margem-${sufixo}`} name="margem" type="number" step="1" min="0" className={campo} required defaultValue={valores?.margem ?? 16} />
        </div>
        <div>
          <label htmlFor={`fonte-${sufixo}`} className={rotuloCampo}>Tamanho da fonte *</label>
          <input id={`fonte-${sufixo}`} name="tamanhoFonte" type="number" step="0.5" min="1" className={campo} required defaultValue={valores?.tamanhoFonte ?? 8} />
        </div>
        <div>
          <label htmlFor={`primeiro-${sufixo}`} className={rotuloCampo}>Primeiro número *</label>
          <input id={`primeiro-${sufixo}`} name="primeiroNumero" type="number" step="1" className={campo} required defaultValue={valores?.primeiroNumero ?? 1} />
        </div>
        <div>
          <label htmlFor={`pular-${sufixo}`} className={rotuloCampo}>Páginas a pular</label>
          <input id={`pular-${sufixo}`} name="pularPaginas" className={campo} defaultValue={(valores?.pularPaginas ?? []).join(", ")} placeholder="1, 2" />
          <p className="mt-1 text-xs text-texto-suave">Números de página separados por vírgula.</p>
        </div>
        <div>
          <label htmlFor={`prefixo-${sufixo}`} className={rotuloCampo}>Prefixo</label>
          <input id={`prefixo-${sufixo}`} name="prefixo" className={campo} maxLength={80} defaultValue={valores?.prefixo ?? ""} />
        </div>
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input type="checkbox" name="padrao" value="sim" defaultChecked={valores?.padrao ?? false} />
          É o preferido do escritório
        </label>
      </div>
    </FormAcao>
  );
}
