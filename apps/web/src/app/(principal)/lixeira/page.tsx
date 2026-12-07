import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  conferirIntegridadeArquivosAcao, esvaziarLixeiraAcao, mesclarDuplicadoAcao,
  restaurarItemLixeira, reverterMesclagemAcao, salvarPrazoLixeira,
} from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Lixeira, duplicados e integridade" };

const ABAS = [
  { id: "lixeira", rotulo: "Lixeira" },
  { id: "duplicados", rotulo: "Duplicados" },
  { id: "integridade", rotulo: "Integridade dos arquivos" },
] as const;

const ROTULO_TIPO: Record<string, string> = {
  documento: "Documento",
  processo: "Processo",
  pessoa: "Cliente / pessoa",
  lancamento: "Lançamento financeiro",
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function PaginaLixeira({ searchParams }: Props) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <Link href="/documentos" className="text-sm text-destaque hover:underline">← Documentos</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Lixeira, duplicados e integridade</h1>
        <p className="text-sm text-texto-suave">
          Restaure itens apagados por engano, junte cadastros duplicados sem perder histórico e confira a integridade dos arquivos do acervo.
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
  const aba = sp.aba === "duplicados" ? "duplicados" : sp.aba === "integridade" ? "integridade" : "lixeira";
  return (
    <>
      <nav aria-label="Abas de manutenção do acervo" className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={a.id === "lixeira" ? "/lixeira" : `/lixeira?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      {aba === "lixeira" && <AbaLixeira />}
      {aba === "duplicados" && <AbaDuplicados />}
      {aba === "integridade" && <AbaIntegridade />}
    </>
  );
}

async function AbaLixeira() {
  let dados: Awaited<ReturnType<typeof api.lixeira>>;
  try {
    dados = await api.lixeira();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <Secao titulo="Itens na lixeira" contagem={dados.itens.length}>
        {dados.itens.length === 0 ? (
          <p className="px-4 py-4 text-sm text-texto-suave">A lixeira está vazia.</p>
        ) : (
          <ul className="divide-y divide-borda">
            {dados.itens.map((it) => (
              <li key={`${it.tipo}-${it.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {it.titulo} <span className="text-xs font-normal text-texto-suave">· {ROTULO_TIPO[it.tipo] ?? it.tipo}</span>
                  </p>
                  <p className="text-xs text-texto-suave">
                    {[it.detalhe, `excluído em ${dataBr(dataLocal(it.excluido_em))}`, it.excluido_por ? `por ${it.excluido_por}` : null, `guardado até ${dataBr(dataLocal(it.expira_em))}`].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <FormAcao acao={restaurarItemLixeira} rotulo="Restaurar" pendente="Restaurando…" variante="secundario">
                  <input type="hidden" name="tipo" value={it.tipo} />
                  <input type="hidden" name="id" value={it.id} />
                </FormAcao>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <Secao titulo="Prazo de guarda da lixeira">
        <div className="flex flex-wrap items-end justify-between gap-4 px-4 py-3">
          <FormAcao acao={salvarPrazoLixeira} rotulo="Salvar prazo" pendente="Salvando…" className="flex flex-wrap items-end gap-3">
            <div>
              <label className={rotuloCampo} htmlFor="lix-dias">Guardar itens na lixeira por (dias)</label>
              <input id="lix-dias" name="dias" type="number" min={7} max={365} defaultValue={dados.prazoDias} className={`${campo} w-32`} />
            </div>
          </FormAcao>
          <FormAcao acao={esvaziarLixeiraAcao} rotulo="Eliminar documentos vencidos" pendente="Eliminando…" variante="perigo">
            {null}
          </FormAcao>
        </div>
      </Secao>
    </>
  );
}

async function AbaDuplicados() {
  let dados: Awaited<ReturnType<typeof api.duplicados>>;
  try {
    dados = await api.duplicados();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <Secao titulo="Clientes e pessoas possivelmente duplicados" contagem={dados.pessoas.length}>
        {dados.pessoas.length === 0 ? (
          <p className="px-4 py-4 text-sm text-texto-suave">Nenhum cadastro duplicado encontrado entre pessoas e clientes.</p>
        ) : (
          <ul className="divide-y divide-borda">
            {dados.pessoas.map((p) => (
              <li key={`${p.a.id}-${p.b.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium">{p.a.rotulo} × {p.b.rotulo}</p>
                  <p className="text-xs text-texto-suave">{p.motivo}{p.a.detalhe ? ` · ${p.a.detalhe}` : ""}</p>
                </div>
                <FormAcao acao={mesclarDuplicadoAcao} rotulo="Juntar (manter o 1º)" pendente="Juntando…" variante="secundario">
                  <input type="hidden" name="tipo" value="pessoa" />
                  <input type="hidden" name="principalId" value={p.a.id} />
                  <input type="hidden" name="secundarioId" value={p.b.id} />
                </FormAcao>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <Secao titulo="Processos possivelmente duplicados" contagem={dados.processos.length}>
        {dados.processos.length === 0 ? (
          <p className="px-4 py-4 text-sm text-texto-suave">Nenhum processo duplicado encontrado.</p>
        ) : (
          <ul className="divide-y divide-borda">
            {dados.processos.map((p) => (
              <li key={`${p.a.id}-${p.b.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-mono font-medium">{p.a.rotulo} × {p.b.rotulo}</p>
                  <p className="text-xs text-texto-suave">{p.motivo}{p.a.detalhe ? ` · ${p.a.detalhe}` : ""}</p>
                </div>
                <FormAcao acao={mesclarDuplicadoAcao} rotulo="Juntar (manter o 1º)" pendente="Juntando…" variante="secundario">
                  <input type="hidden" name="tipo" value="processo" />
                  <input type="hidden" name="principalId" value={p.a.id} />
                  <input type="hidden" name="secundarioId" value={p.b.id} />
                </FormAcao>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      {dados.mesclagens.length > 0 && (
        <Secao titulo="Mesclagens recentes" contagem={dados.mesclagens.length}>
          <ul className="divide-y divide-borda">
            {dados.mesclagens.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{m.tipo === "pessoa" ? "Cliente / pessoa" : "Processo"}</p>
                  <p className="text-xs text-texto-suave">
                    Feita em {dataBr(dataLocal(m.criado_em))}{m.criado_por ? ` por ${m.criado_por}` : ""}
                    {m.revertida_em ? ` · revertida em ${dataBr(dataLocal(m.revertida_em))}` : ""}
                  </p>
                </div>
                {!m.revertida_em && (
                  <FormAcao acao={reverterMesclagemAcao} rotulo="Reverter" pendente="Revertendo…" variante="secundario">
                    <input type="hidden" name="id" value={m.id} />
                  </FormAcao>
                )}
              </li>
            ))}
          </ul>
        </Secao>
      )}
    </>
  );
}

async function AbaIntegridade() {
  let dados: Awaited<ReturnType<typeof api.integridadeArquivos>> = null;
  let erroMsg = "";
  try {
    dados = await api.integridadeArquivos();
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (erroMsg) return <ErroCarga mensagem={erroMsg} />;

  return (
    <Secao titulo="Conferência de integridade dos documentos">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Relê cada arquivo do acervo, confere a autenticação AES-GCM e compara o SHA-256 com o registrado no banco.
          A rotina também roda automaticamente toda semana e avisa os sócios se encontrar arquivo corrompido ou ausente.
        </p>
        <div>
          <FormAcao acao={conferirIntegridadeArquivosAcao} rotulo="Conferir arquivos agora" pendente="Conferindo arquivos…">
            {null}
          </FormAcao>
        </div>
        {dados && (
          <div className="rounded-md border border-borda bg-fundo p-3 text-xs">
            <p className={dados.ok ? "font-medium text-ok" : "font-medium text-critico"}>
              {dados.ok
                ? `Última conferência (${dataBr(dataLocal(dados.em))}): ${dados.verificados} arquivo(s) íntegro(s).`
                : `Última conferência (${dataBr(dataLocal(dados.em))}): ${dados.problemas.length} problema(s) em ${dados.verificados} arquivo(s).`}
            </p>
            {dados.problemas.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-critico">
                {dados.problemas.map((p) => (
                  <li key={p.id}>{p.nome}: {p.detalhe}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Secao>
  );
}
