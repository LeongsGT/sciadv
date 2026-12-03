import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { eliminarTitular, registrarSolicitacao } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type Eu, type RelatorioTitular } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, hojeLocal, statusProcesso } from "@/lib/formato";
import { TIPOS_PEDIDO } from "../../../lgpd/_tipos";

export const metadata: Metadata = { title: "Dados pessoais (LGPD)" };

const QUANTIDADES: Record<string, string> = {
  documentos: "Documentos", atendimentos: "Atendimentos registrados", oportunidades: "Oportunidades (funil)", lancamentos: "Lançamentos financeiros",
  contratos: "Contratos de honorários", linksPortal: "Links do portal do cliente", acessosPortal: "Acessos ao portal",
};

export default function Titular({ params }: PageProps<"/clientes/[id]/titular">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/clientes/[id]/titular">["params"] }) {
  const { id } = await params;
  let r: RelatorioTitular, eu: Eu;
  try {
    [r, eu] = await Promise.all([api.relatorioTitular(id), api.eu()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const abertos = r.solicitacoes.filter((s) => s.status === "aberta");
  return (
    <>
      <div>
        <Link href={`/clientes/${id}`} className="text-sm text-destaque hover:underline">← {r.pessoa.nome}</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Dados pessoais (LGPD)</h1>
        <p className="mt-1 text-sm text-texto-suave">
          O que o escritório guarda sobre esta pessoa: para responder a um pedido de acesso, conferir a correção ou eliminar. O arquivo
          completo (com os documentos) sai em &quot;Exportar dados do cliente&quot;, na ficha.
        </p>
      </div>

      <Secao titulo="Cadastro">
        {r.campos.length === 0 ? <Vazio texto="Nenhum dado pessoal no cadastro." /> : (
          <dl className="grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 px-4 py-3 text-sm">
            {r.campos.map((c) => <div key={c.campo} className="contents"><dt className="text-texto-suave">{c.rotulo}</dt><dd className="break-words">{c.valor}</dd></div>)}
          </dl>
        )}
        <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">Para corrigir, edite o cadastro na ficha do cliente.</p>
      </Secao>

      <Secao titulo="Onde mais aparece">
        <ul className="divide-y divide-borda text-sm">
          {r.processos.map((p) => (
            <li key={p.id} className="flex justify-between gap-3 px-4 py-2">
              <Link href={`/processos/${p.id}`} className="font-mono text-xs text-destaque hover:underline">{p.numero}</Link>
              <span className="text-xs text-texto-suave">{p.papel} · {statusProcesso(p.status)}{p.encerrado_em ? ` em ${dataBr(p.encerrado_em)}` : ""}</span>
            </li>
          ))}
          {Object.entries(r.quantidades).filter(([, n]) => n > 0).map(([k, n]) => (
            <li key={k} className="flex justify-between gap-3 px-4 py-2"><span>{QUANTIDADES[k] ?? k}</span><span className="tabular-nums">{n}</span></li>
          ))}
          {r.processos.length === 0 && Object.values(r.quantidades).every((n) => n === 0) && <li className="px-4 py-2 text-texto-suave">Em nenhum outro lugar.</li>}
        </ul>
      </Secao>

      <Secao titulo="Pedido do titular" contagem={abertos.length}>
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          {r.solicitacoes.map((s) => (
            <p key={s.id} className={s.status === "aberta" ? "text-atencao" : "text-texto-suave"}>
              {TIPOS_PEDIDO[s.tipo] ?? s.tipo}: recebido em {dataBr(s.recebida_em)}, {s.status === "aberta" ? `responder até ${dataBr(s.prazo)}` : s.status}.
            </p>
          ))}
          <details>
            <summary className="cursor-pointer font-medium text-destaque">Registrar pedido desta pessoa</summary>
            <FormAcao acao={registrarSolicitacao} rotulo="Registrar" className="mt-2 grid gap-3 sm:grid-cols-3">
              <input type="hidden" name="pessoaId" value={id} />
              <div>
                <label className={rotuloCampo} htmlFor="tipo">O que pediu</label>
                <select id="tipo" name="tipo" className={campo}>{Object.entries(TIPOS_PEDIDO).map(([v, rt]) => <option key={v} value={v}>{rt}</option>)}</select>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="recebidaEm">Recebido em</label>
                <input id="recebidaEm" name="recebidaEm" type="date" defaultValue={hojeLocal()} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="canal">Por onde</label>
                <input id="canal" name="canal" maxLength={60} className={campo} />
              </div>
            </FormAcao>
          </details>
        </div>
      </Secao>

      <Secao titulo="Eliminação">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          {r.pessoa.eliminada ? <p className="text-texto-suave">Os dados desta pessoa já foram eliminados.</p> : r.guarda.length > 0 ? (
            <>
              <p>Os dados <strong>precisam continuar guardados</strong> por enquanto (LGPD, art. 16: obrigação legal e exercício regular de direitos):</p>
              <ul className="list-disc pl-5">{r.guarda.map((g, i) => <li key={i}>{g.motivo}</li>)}</ul>
              <p className="text-texto-suave">Responda ao titular explicando o motivo e até quando os dados ficam. Correção e acesso continuam valendo.</p>
            </>
          ) : eu.papel !== "socio_admin" ? (
            <p>Nada obriga a guardar estes dados. Só o sócio administrador pode eliminar.</p>
          ) : (
            <FormAcao acao={eliminarTitular} rotulo="Eliminar os dados desta pessoa" variante="perigo" pendente="Eliminando…" className="flex max-w-md flex-col gap-2">
              <input type="hidden" name="id" value={id} />
              {abertos.find((s) => s.tipo === "eliminacao") && <input type="hidden" name="solicitacaoId" value={abertos.find((s) => s.tipo === "eliminacao")!.id} />}
              <p>
                Nada obriga a guardar estes dados. Eliminar apaga o cadastro (fica &quot;Titular eliminado&quot;), os atendimentos, as oportunidades,
                os links do portal e os documentos da pessoa, inclusive das cópias (backup local, S3 e cópia externa). Não dá para desfazer.
                Os backups completos do banco saem sozinhos pela rotação (até 14 dias no computador e o limite de cópias da cópia externa).
              </p>
              <label className={rotuloCampo} htmlFor="confirmacao">Digite ELIMINAR para confirmar</label>
              <input id="confirmacao" name="confirmacao" autoComplete="off" className={campo} />
            </FormAcao>
          )}
        </div>
      </Secao>
    </>
  );
}
