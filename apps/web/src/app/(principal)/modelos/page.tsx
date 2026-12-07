import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { duplicarModelo, excluirBlocoModelo, salvarBlocoModelo } from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type BlocoModelo, type ModeloResumo } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { CATEGORIAS_MODELO as CATEGORIAS } from "@/lib/formato";

export const metadata: Metadata = { title: "Modelos" };

const ABAS = [
  { id: "modelos", rotulo: "Modelos" },
  { id: "blocos", rotulo: "Blocos reutilizáveis" },
] as const;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Modelos({ searchParams }: Props) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/documentos" className="text-sm text-destaque hover:underline">← Documentos</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Modelos de documentos</h1>
          <p className="text-sm text-texto-suave">Peças e contratos com campos que se preenchem sozinhos e blocos reutilizáveis em vários modelos.</p>
        </div>
        <Link href="/modelos/novo" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">+ Novo modelo</Link>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: Props) {
  const sp = await searchParams;
  const aba = sp.aba === "blocos" ? "blocos" : "modelos";
  return (
    <>
      <nav aria-label="Abas de modelos" className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={a.id === "modelos" ? "/modelos" : `/modelos?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      {aba === "blocos" ? <Blocos /> : <Lista />}
    </>
  );
}

async function Lista() {
  let modelos: ModeloResumo[];
  try {
    modelos = await api.modelos();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const meus = modelos.filter((m) => !m.padrao);
  const padrao = modelos.filter((m) => m.padrao);
  return (
    <>
      <Secao titulo="Do escritório" contagem={meus.length}>
        {meus.length === 0 ? (
          <p className="px-4 py-4 text-sm text-texto-suave">Nenhum ainda. Crie um novo ou duplique um modelo padrão abaixo para adaptar ao seu jeito.</p>
        ) : <Itens modelos={meus} />}
      </Secao>
      <Secao titulo="Padrão do SciAdv" contagem={padrao.length}>
        <Itens modelos={padrao} />
        <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">Os modelos padrão não se alteram; duplique para editar.</p>
      </Secao>
    </>
  );
}

function Itens({ modelos }: { modelos: ModeloResumo[] }) {
  return (
    <ul className="divide-y divide-borda">
      {modelos.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{m.nome} <span className="text-xs font-normal text-texto-suave">· {CATEGORIAS[m.categoria] ?? m.categoria}</span></p>
            {m.descricao && <p className="text-xs text-texto-suave">{m.descricao}</p>}
          </div>
          <Link href={`/modelos/gerar?modeloId=${m.id}`} className="rounded-md bg-destaque px-3 py-1.5 text-xs font-medium text-superficie">Usar</Link>
          {m.padrao ? (
            <FormAcao acao={duplicarModelo} rotulo="Duplicar para editar" pendente="Duplicando…" variante="secundario" className="flex items-center gap-2">
              <input type="hidden" name="id" value={m.id} />
            </FormAcao>
          ) : (
            <Link href={`/modelos/${m.id}`} className="rounded-md border border-borda px-3 py-1.5 text-xs hover:bg-fundo">Editar</Link>
          )}
        </li>
      ))}
    </ul>
  );
}

async function Blocos() {
  let blocos: BlocoModelo[];
  try {
    blocos = await api.blocosModelo();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <Secao titulo="Blocos cadastrados" contagem={blocos.length}>
        <p className="border-b border-borda px-4 py-3 text-sm text-texto-suave">
          Textos que se repetem em vários modelos (endereço do escritório, rodapé, fecho, dados bancários). Cite no modelo com{" "}
          <code className="font-mono text-xs text-destaque">{"{{bloco.nome}}"}</code>: quando você alterar aqui, vale em todos os modelos que o usam.
          Um bloco também pode conter campos como <code className="font-mono text-xs">{"{{escritorio.endereco}}"}</code> ou condições <code className="font-mono text-xs">{"{{#se ...}}"}</code>.
        </p>
        {blocos.length === 0 ? (
          <p className="px-4 py-4 text-sm text-texto-suave">Nenhum bloco cadastrado ainda. Crie o primeiro abaixo (por exemplo, <code className="font-mono text-xs">rodape_escritorio</code>).</p>
        ) : (
          <ul className="divide-y divide-borda">
            {blocos.map((b) => (
              <li key={b.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      <code className="font-mono text-destaque">{`{{bloco.${b.nome}}}`}</code>
                      {b.descricao && <span className="ml-2 text-xs font-normal text-texto-suave">· {b.descricao}</span>}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-xs text-texto-suave line-clamp-3">{b.conteudo}</p>
                    <p className="mt-1 text-xs text-texto-suave">
                      {b.usado_em.length === 0 ? (
                        "Não usado em nenhum modelo."
                      ) : (
                        <>
                          Usado em {b.usado_em.length} {b.usado_em.length === 1 ? "modelo" : "modelos"}:{" "}
                          {b.usado_em.map((m, idx) => (
                            <span key={m.id}>
                              {idx > 0 && ", "}
                              <Link href={`/modelos/${m.id}`} className="text-destaque hover:underline">{m.nome}</Link>
                            </span>
                          ))}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-start gap-2">
                    {b.usado_em.length === 0 && (
                      <FormAcao acao={excluirBlocoModelo} rotulo="Excluir" pendente="Excluindo…" variante="perigo">
                        <input type="hidden" name="id" value={b.id} />
                      </FormAcao>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-4">
                  <details className="w-full">
                    <summary className="cursor-pointer text-xs font-medium text-destaque">Editar bloco</summary>
                    <div className="mt-2 rounded-md border border-borda bg-fundo p-3">
                      <FormAcao acao={salvarBlocoModelo} rotulo="Salvar alterações" pendente="Salvando…" className="grid gap-3 sm:grid-cols-2">
                        <input type="hidden" name="id" value={b.id} />
                        <div>
                          <label className={rotuloCampo} htmlFor={`bn-${b.id}`}>Nome (minúsculas, números e _)</label>
                          <input id={`bn-${b.id}`} name="nome" required maxLength={80} defaultValue={b.nome} className={`${campo} font-mono`} />
                        </div>
                        <div>
                          <label className={rotuloCampo} htmlFor={`bd-${b.id}`}>Para que serve (opcional)</label>
                          <input id={`bd-${b.id}`} name="descricao" maxLength={300} defaultValue={b.descricao ?? ""} className={campo} />
                        </div>
                        <div className="sm:col-span-2">
                          <label className={rotuloCampo} htmlFor={`bc-${b.id}`}>Texto do bloco *</label>
                          <textarea id={`bc-${b.id}`} name="conteudo" required rows={4} defaultValue={b.conteudo} className={`${campo} font-mono text-[13px]`} />
                        </div>
                      </FormAcao>
                    </div>
                  </details>
                  {b.usado_em.length > 0 && (
                    <details className="w-full">
                      <summary className="cursor-pointer text-xs font-medium text-critico">Excluir bloco em uso</summary>
                      <div className="mt-2 flex flex-col gap-2 rounded-md border border-atencao bg-atencao-fundo p-3 text-xs text-atencao">
                        <p>
                          Atenção: este bloco é usado em{" "}
                          <strong>{b.usado_em.map((m) => m.nome).join(", ")}</strong>. Se você apagar agora, esses modelos vão mostrar uma marca
                          visível <code className="font-mono">{`[[bloco não encontrado: ${b.nome}]]`}</code> até você trocar a citação ou recriar o bloco.
                        </p>
                        <FormAcao acao={excluirBlocoModelo} rotulo="Apagar mesmo assim" pendente="Excluindo…" variante="perigo">
                          <input type="hidden" name="id" value={b.id} />
                          <input type="hidden" name="forcar" value="sim" />
                        </FormAcao>
                      </div>
                    </details>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <Secao titulo="Novo bloco">
        <div className="p-4">
          <FormAcao acao={salvarBlocoModelo} rotulo="Criar bloco" pendente="Criando…" limparAoSalvar className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="novo-bloco-nome">Nome *</label>
              <input id="novo-bloco-nome" name="nome" required maxLength={80} placeholder="rodape_escritorio" className={`${campo} font-mono`} />
              <p className="mt-1 text-xs text-texto-suave">Só letras minúsculas sem acento, números e _, começando por letra.</p>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="novo-bloco-desc">Para que serve (opcional)</label>
              <input id="novo-bloco-desc" name="descricao" maxLength={300} placeholder="Endereço e dados de contato do escritório" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="novo-bloco-conteudo">Texto do bloco *</label>
              <textarea id="novo-bloco-conteudo" name="conteudo" required rows={5}
                        placeholder={"{{escritorio.nome}} — {{escritorio.endereco}}"}
                        className={`${campo} font-mono text-[13px]`} />
            </div>
          </FormAcao>
        </div>
      </Secao>
    </>
  );
}
