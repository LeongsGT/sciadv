import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { criarCanalDenuncia, mexerCanalDenuncia, mexerDenuncia, registrarPassoDenuncia } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Compliance" };

// Compliance: canal de denúncia e apuração (backlog 398). A denúncia é o dado mais sensível do
// sistema: só o sócio administrador e quem está apurando leem, e isso é garantido no banco.

const quando = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");

const CATEGORIAS = [
  ["assedio", "Assédio"], ["fraude", "Fraude"], ["corrupcao", "Corrupção"], ["discriminacao", "Discriminação"],
  ["seguranca", "Segurança"], ["ambiental", "Ambiental"], ["outro", "Outro"],
] as const;
const ESTADOS = [
  ["recebida", "Recebida"], ["em_apuracao", "Em apuração"], ["procedente", "Procedente"],
  ["improcedente", "Improcedente"], ["arquivada", "Arquivada"],
] as const;

export default function Compliance({ searchParams }: PageProps<"/compliance">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Compliance</h1>
        <p className="text-sm text-texto-suave">
          Canal de denúncia e apuração, para o escritório que presta esse serviço e para o jurídico que precisa do canal da própria empresa.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/compliance">["searchParams"] }) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : undefined;
  if (id) return <Detalhe id={id} />;

  let canais;
  let denuncias;
  let clientes;
  try {
    [canais, denuncias, clientes] = await Promise.all([api.canaisDenuncia(), api.denuncias(), api.clientesEmpresa()]);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar o compliance."} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <Bloco titulo="Denúncias" descricao="Você vê as que está apurando; o sócio administrador vê todas. Isso é garantido pelo banco, não pela tela.">
        {denuncias.length === 0
          ? <Vazio texto="Nenhuma denúncia recebida (ou nenhuma que você esteja apurando)." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {denuncias.map((d) => (
                <li key={d.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-borda/50 py-1">
                  <span>
                    <Link href={`/compliance?id=${d.id}`} className="font-mono underline">{d.protocolo}</Link>
                    <span className="text-texto-suave">
                      {" "}· {CATEGORIAS.find(([v]) => v === d.categoria)?.[1] ?? d.categoria} · {d.canal}
                      {d.anonima ? " · anônima" : ""}
                      {d.apurador ? ` · apura: ${d.apurador}` : " · sem apurador"}
                    </span>
                  </span>
                  <span className={d.estado === "recebida" ? "text-aviso" : d.estado === "em_apuracao" ? "" : "text-texto-suave"}>
                    {ESTADOS.find(([v]) => v === d.estado)?.[1] ?? d.estado}
                  </span>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Canais" descricao="Cada canal tem um endereço próprio, que a empresa divulga. O endereço aparece uma única vez, quando o canal é aberto.">
        {canais.length === 0
          ? <Vazio texto="Nenhum canal aberto." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {canais.map((c) => (
                <li key={c.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{c.nome}</span>
                    <span className="text-xs text-texto-suave">
                      {c.cliente ?? "do próprio escritório"} · {c.denuncias} denúncia(s), {c.abertas} em aberto
                      {c.ativo ? "" : " · desligado"}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3">
                    <FormAcao acao={mexerCanalDenuncia} rotulo={c.ativo ? "Desligar" : "Religar"} variante="secundario" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="ativo" value={c.ativo ? "nao" : "sim"} />
                    </FormAcao>
                    <Link href={`/compliance?relatorio=${c.id}`} className="self-center text-xs underline">Relatório agregado</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      {typeof sp.relatorio === "string" && (
        <Suspense fallback={<Carregando />}>
          <Relatorio canalId={sp.relatorio} />
        </Suspense>
      )}

      <Bloco titulo="Abrir um canal" descricao="Somente o sócio administrador abre. Guarde o endereço na hora: ele não aparece de novo.">
        <FormAcao acao={criarCanalDenuncia} rotulo="Abrir canal" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="nome" className={rotuloCampo}>Nome do canal *</label>
              <input id="nome" name="nome" className={campo} required maxLength={160} />
            </div>
            <div>
              <label htmlFor="pessoaId" className={rotuloCampo}>Cliente (vazio = do próprio escritório)</label>
              <select id="pessoaId" name="pessoaId" className={campo} defaultValue="">
                <option value="">— do próprio escritório —</option>
                {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="textoAbertura" className={rotuloCampo}>Texto que o denunciante lê antes de escrever</label>
              <textarea id="textoAbertura" name="textoAbertura" rows={3} maxLength={4000} className={campo} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="aceitaAnonima" value="sim" defaultChecked />
              Aceita denúncia anônima
            </label>
          </div>
        </FormAcao>
      </Bloco>
    </div>
  );
}

async function Relatorio({ canalId }: { canalId: string }) {
  let r;
  try {
    r = await api.relatorioDenuncias(canalId);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para montar o relatório."} />;
  }
  return (
    <Bloco titulo="Relatório do canal" descricao={r.aviso}>
      {r.porCategoria.length === 0
        ? <Vazio texto="Nenhuma denúncia neste canal." />
        : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                <th className="py-2 pr-3 font-medium">Categoria</th>
                <th className="py-2 pr-3 font-medium">Total</th>
                <th className="py-2 pr-3 font-medium">Procedentes</th>
                <th className="py-2 pr-3 font-medium">Improcedentes</th>
                <th className="py-2 font-medium">Em aberto</th>
              </tr>
            </thead>
            <tbody>
              {r.porCategoria.map((c) => (
                <tr key={c.categoria} className="border-b border-borda/50">
                  <td className="py-1.5 pr-3">{CATEGORIAS.find(([v]) => v === c.categoria)?.[1] ?? c.categoria}</td>
                  <td className="py-1.5 pr-3">{c.total}</td>
                  <td className="py-1.5 pr-3">{c.procedentes}</td>
                  <td className="py-1.5 pr-3">{c.improcedentes}</td>
                  <td className="py-1.5">{c.em_aberto}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      {r.diasMediosParaConcluir !== null && (
        <p className="mt-3 text-sm">Tempo médio até concluir: {String(r.diasMediosParaConcluir).replace(".", ",")} dia(s).</p>
      )}
    </Bloco>
  );
}

async function Detalhe({ id }: { id: string }) {
  let d;
  try {
    d = await api.denuncia(id);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Denúncia não encontrada (ou você não está apurando esta)."} />;
  }
  const den = d.denuncia as Record<string, unknown> & { protocolo: string; relato: string; estado: string };
  return (
    <div className="flex flex-col gap-4">
      <Link href="/compliance" className="text-sm underline">Voltar ao compliance</Link>

      <Bloco titulo={`Protocolo ${den.protocolo}`} descricao={`${String(den.canal)} · recebida em ${quando(den.recebida_em as string)}${den.anonima ? " · anônima" : ""}`}>
        <p className="text-sm whitespace-pre-wrap">{den.relato}</p>
        {!den.anonima && (
          <p className="mt-2 text-xs text-texto-suave">
            {String(den.nome ?? "sem nome")}{den.contato ? ` · ${String(den.contato)}` : ""}
          </p>
        )}
      </Bloco>

      <Bloco titulo="Apuração" descricao="Cada passo fica registrado: é o que sustenta a conclusão depois.">
        {d.passos.length === 0
          ? <Vazio texto="Nenhum passo registrado ainda." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {d.passos.map((p) => (
                <li key={p.id} className="border-b border-borda/50 py-1">
                  {p.o_que}
                  <span className="text-xs text-texto-suave"> · {p.por} em {quando(p.quando)}</span>
                </li>
              ))}
            </ul>
          )}
        <div className="mt-3">
          <FormAcao acao={registrarPassoDenuncia} rotulo="Registrar passo" limparAoSalvar>
            <input type="hidden" name="id" value={id} />
            <div>
              <label htmlFor="oQue" className={rotuloCampo}>O que foi feito *</label>
              <textarea id="oQue" name="oQue" rows={2} maxLength={2000} className={campo} required />
            </div>
          </FormAcao>
        </div>
      </Bloco>

      <Bloco titulo="Concluir" descricao="O retorno é o único texto que o denunciante vê quando consulta pelo protocolo.">
        <FormAcao acao={mexerDenuncia} rotulo="Guardar">
          <input type="hidden" name="id" value={id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="estado" className={rotuloCampo}>Estado</label>
              <select id="estado" name="estado" className={campo} defaultValue={String(den.estado)}>
                {ESTADOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="categoria" className={rotuloCampo}>Categoria</label>
              <select id="categoria" name="categoria" className={campo} defaultValue={String(den.categoria)}>
                {CATEGORIAS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="apuradorId" className={rotuloCampo}>Quem apura</label>
              <input id="apuradorId" name="apuradorId" className={campo} defaultValue={String(den.apurador_id ?? "")} placeholder="identificador da pessoa" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="conclusao" className={rotuloCampo}>Conclusão (interna)</label>
              <textarea id="conclusao" name="conclusao" rows={3} maxLength={10_000} className={campo} defaultValue={String(den.conclusao ?? "")} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="retorno" className={rotuloCampo}>Retorno ao denunciante</label>
              <textarea id="retorno" name="retorno" rows={2} maxLength={2000} className={campo} defaultValue={String(den.retorno ?? "")} />
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </div>
  );
}
