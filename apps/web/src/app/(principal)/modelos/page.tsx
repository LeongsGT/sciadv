import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { duplicarModelo } from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type ModeloResumo } from "@/lib/api";
import { CATEGORIAS_MODELO as CATEGORIAS } from "@/lib/formato";

export const metadata: Metadata = { title: "Modelos" };

export default function Modelos() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/documentos" className="text-sm text-destaque hover:underline">← Documentos</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Modelos de documentos</h1>
          <p className="text-sm text-texto-suave">Peças e contratos com campos que se preenchem sozinhos com os dados do cliente, do processo e do contrato.</p>
        </div>
        <Link href="/modelos/novo" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">+ Novo modelo</Link>
      </div>
      <Suspense fallback={<Carregando />}>
        <Lista />
      </Suspense>
    </div>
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
