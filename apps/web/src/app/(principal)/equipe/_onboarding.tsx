import Link from "next/link";
import { alternarAcessoOnboarding, concluirPrimeiroCaso, definirPrimeiroCaso } from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type OnboardingPessoa } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

/**
 * Chegada de quem é novo (backlog 356): a trilha (196), os acessos que a gestão libera e o primeiro
 * caso acompanhado. A gestão vê todos e escolhe a pessoa; cada um vê o próprio na aba Treinamento.
 */
export async function Chegada({ pessoaId, eu }: { pessoaId?: string; eu: string }) {
  let lista: OnboardingPessoa[];
  try {
    lista = await api.onboardingEquipe();
  } catch (e) {
    if (e instanceof ErroApi) return <ErroCarga mensagem={e.message} />;
    throw e;
  }
  const atual = lista.find((p) => p.id === pessoaId) ?? null;
  const [usuarios, processos] = atual ? await Promise.all([api.usuarios().catch(() => []), api.processos().catch(() => [])]) : [[], []];
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Chegada da equipe" contagem={lista.length}>
        {lista.length === 0 ? <Vazio texto="Ninguém na equipe ainda." /> : (
          <ul className="divide-y divide-borda">
            {lista.map((p) => (
              <li key={p.id}>
                <Link href={`/equipe?aba=chegada&pessoa=${p.id}`} aria-current={atual?.id === p.id ? "page" : undefined}
                  className={`flex flex-col gap-0.5 px-4 py-2.5 text-sm hover:bg-fundo sm:flex-row sm:items-center sm:justify-between ${atual?.id === p.id ? "bg-fundo" : ""}`}>
                  <span><span className="font-medium">{p.nome}</span> <span className="text-xs text-texto-suave">desde {dataBr(dataLocal(p.desde))}</span></span>
                  <span className="text-xs text-texto-suave">
                    {p.completo ? <span className="text-ok">✓ chegada completa</span> : <>
                      trilha {p.trilha.concluidos}/{p.trilha.total} · acessos {p.acessosLiberados}/{p.acessos.length} · primeiro caso {p.caso ? (p.caso.concluido_em ? "feito" : "em andamento") : "a escolher"}
                    </>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Secao>
      {atual && <FichaChegada p={atual} gestao eu={eu} usuarios={usuarios} processos={processos.map((x) => ({ id: x.id, rotulo: `${x.numero_cnj}${x.clientes ? ` · ${x.clientes}` : ""}` }))} />}
    </div>
  );
}

/** A ficha de uma pessoa: usada pela gestão (com os botões) e pela própria pessoa (só leitura). */
export function FichaChegada({ p, gestao, eu, usuarios = [], processos = [] }: {
  p: OnboardingPessoa; gestao: boolean; eu: string; usuarios?: { id: string; nome: string }[]; processos?: { id: string; rotulo: string }[];
}) {
  const mentor = p.caso?.mentor_id === eu;
  const titulo = gestao ? `Chegada de ${p.nome}` : p.id === eu ? "Sua chegada: acessos e primeiro caso" : `Você acompanha ${p.nome}`;
  return (
    <Secao titulo={titulo}>
      <div className="flex flex-col gap-4 px-4 py-3 text-sm">
        <div>
          <h3 className="font-medium">Acessos ({p.acessosLiberados} de {p.acessos.length})</h3>
          <ul className="mt-1 divide-y divide-borda rounded-md border border-borda">
            {p.acessos.map((a) => (
              <li key={a.item} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  <span className={a.liberado ? "text-ok" : "text-texto-suave"}>{a.liberado ? "✓" : "○"}</span> {a.titulo}
                  {a.automatico && <span className="ml-1 text-xs text-texto-suave">(o SciAdv confere sozinho)</span>}
                  {a.por && <span className="ml-1 text-xs text-texto-suave">· liberado por {a.por}</span>}
                </span>
                {gestao && !a.automatico && (
                  <FormAcao acao={alternarAcessoOnboarding} rotulo={a.liberado ? "Desfazer" : "Marcar como liberado"} variante="secundario" className="flex items-center">
                    <input type="hidden" name="usuarioId" value={p.id} />
                    <input type="hidden" name="item" value={a.item} />
                    <input type="hidden" name="liberar" value={a.liberado ? "nao" : "sim"} />
                  </FormAcao>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">Primeiro caso acompanhado</h3>
          {p.caso ? (
            <p>
              Processo <Link href={`/processos/${p.caso.processo_id}`} className="text-destaque hover:underline">{p.caso.numero_cnj ?? "—"}</Link>, acompanhado por {p.caso.mentor}.{" "}
              {p.caso.concluido_em
                ? <span className="text-ok">Confirmado por {p.caso.concluido_por} em {dataBr(dataLocal(p.caso.concluido_em))}{p.caso.nota ? `: “${p.caso.nota}”` : "."}</span>
                : <span className="text-texto-suave">Ainda em andamento.</span>}
            </p>
          ) : <p className="text-texto-suave">Ainda não foi escolhido.</p>}
          {p.caso && !p.caso.concluido_em && (gestao || mentor) && (
            <FormAcao acao={concluirPrimeiroCaso} rotulo="Confirmar que foi feito" variante="secundario" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="usuarioId" value={p.id} />
              <div className="min-w-64 flex-1">
                <label className={rotuloCampo} htmlFor={`nota-${p.id}`}>Como foi (opcional)</label>
                <input id={`nota-${p.id}`} name="nota" maxLength={1000} className={campo} />
              </div>
            </FormAcao>
          )}
          {gestao && (
            <FormAcao acao={definirPrimeiroCaso} rotulo={p.caso ? "Trocar o primeiro caso" : "Definir o primeiro caso"} variante="secundario" className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <input type="hidden" name="usuarioId" value={p.id} />
              <div>
                <label className={rotuloCampo} htmlFor={`proc-${p.id}`}>Processo</label>
                <select id={`proc-${p.id}`} name="processoId" defaultValue="" required className={campo}>
                  <option value="" disabled>Escolha</option>
                  {processos.map((x) => <option key={x.id} value={x.id}>{x.rotulo}</option>)}
                </select>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor={`mentor-${p.id}`}>Quem acompanha</label>
                <select id={`mentor-${p.id}`} name="mentorId" defaultValue="" required className={campo}>
                  <option value="" disabled>Escolha</option>
                  {usuarios.filter((u) => u.id !== p.id).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                </select>
              </div>
            </FormAcao>
          )}
        </div>
      </div>
    </Secao>
  );
}
