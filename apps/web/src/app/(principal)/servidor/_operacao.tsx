import { encerrarManutencao, enviarResumoSaude, marcarManutencao, verificarIntegridade } from "@/app/acoes";
import { Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, type HistoricoRotina } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora } from "@/lib/formato";

// Operação e confiabilidade (backlog 221 a 230) na tela Servidor e dados.

const quando = (iso: string) => `${dataBr(dataLocal(iso))} ${hora(iso)}`;
const duracao = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`);

/** 226: aviso de atualização para a equipe e bloqueio das gravações. */
export async function ManutencaoSecao() {
  const [m, eu] = await Promise.all([api.manutencao().catch(() => null), api.eu().catch(() => null)]);
  if (!m || eu?.papel !== "socio_admin") return null;
  return (
    <Secao titulo="Manutenção e atualização">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        {m.aviso || m.bloqueada ? (
          <div className={`rounded-md px-3 py-2 ${m.bloqueada ? "bg-atencao-fundo text-atencao" : "bg-fundo"}`}>
            {m.aviso && <p>Aviso para a equipe: {quando(m.aviso.em)}. {m.aviso.mensagem}</p>}
            {m.bloqueada && <p className="font-medium">Gravações bloqueadas{m.origem === "atualizacao" ? " pela atualização (liberam sozinhas quando a versão nova abrir)" : ""} desde {m.desde ? quando(m.desde) : "agora"}.</p>}
          </div>
        ) : <p className="text-texto-suave">Nenhuma manutenção marcada.</p>}
        <p className="text-xs text-texto-suave">
          Antes de atualizar ou mexer no servidor, avise a equipe. Com o bloqueio ligado, todos continuam consultando, mas ninguém grava nada
          (o que evita perder um prazo digitado no meio da atualização). A atualização automática bloqueia sozinha e libera ao terminar.
        </p>
        <FormAcao acao={marcarManutencao} rotulo="Avisar a equipe" className="grid gap-3 sm:grid-cols-[auto_1fr]">
          <div>
            <label className={rotuloCampo} htmlFor="mt-em">Quando</label>
            <input id="mt-em" name="em" type="datetime-local" required className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="mt-msg">Mensagem</label>
            <input id="mt-msg" name="mensagem" maxLength={300} placeholder="O SciAdv será atualizado. Salve o que estiver fazendo antes desse horário." className={campo} />
          </div>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" name="bloquear" /> Bloquear as gravações agora
          </label>
        </FormAcao>
        {(m.aviso || m.bloqueada) && (
          <FormAcao acao={encerrarManutencao} rotulo="Encerrar a manutenção" variante="secundario" className="flex items-center gap-2">{null}</FormAcao>
        )}
      </div>
    </Secao>
  );
}

/** Barras da duração das últimas execuções; vermelhas as que falharam. */
function Barras({ r }: { r: HistoricoRotina }) {
  const largura = 4;
  const altura = 28;
  const max = Math.max(r.maxMs, 1);
  return (
    <svg width={r.execucoes.length * (largura + 1)} height={altura} role="img"
         aria-label={`${r.execucoes.length} execuções, ${r.falhas} com falha, média de ${duracao(r.mediaMs)}`}>
      {r.execucoes.map((e, i) => {
        const h = Math.max(2, Math.round((e.ms / max) * altura));
        return <rect key={i} x={i * (largura + 1)} y={altura - h} width={largura} height={h} className={e.ok ? "fill-destaque" : "fill-critico"}><title>{`${quando(e.em)}: ${duracao(e.ms)}${e.erro ? ` · ${e.erro}` : ""}`}</title></rect>;
      })}
    </svg>
  );
}

/** 223: histórico das rotinas de fundo. */
export async function HistoricoRotinas() {
  const h = await api.historicoRotinas().catch(() => null);
  if (!h) return null;
  return (
    <Secao titulo="Rotinas: últimas 30 execuções" contagem={h.length}>
      {!h.length ? <Vazio texto="As rotinas ainda não rodaram desde a atualização." /> : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Histórico das rotinas">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="text-xs text-texto-suave">
              <th scope="col" className="px-4 py-2 text-left font-medium">Rotina</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Duração (verde: certo; vermelho: falhou)</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Média</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Falhas</th>
            </tr></thead>
            <tbody>
              {h.map((r) => (
                <tr key={r.nome} className="border-t border-borda">
                  <th scope="row" className="px-4 py-2 text-left font-normal">{r.rotulo}</th>
                  <td className="px-2 py-2"><Barras r={r} /></td>
                  <td className="px-2 py-2 text-right tabular-nums">{duracao(r.mediaMs)}</td>
                  <td className={`px-4 py-2 text-right tabular-nums ${r.falhas ? "font-semibold text-critico" : "text-texto-suave"}`}>{r.falhas} de {r.execucoes.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Secao>
  );
}

/** 224 e 222: integridade do banco e reinícios automáticos. */
export async function IntegridadeReinicios() {
  const [i, reinicios] = await Promise.all([api.integridade().catch(() => null), api.reinicios().catch(() => null)]);
  if (reinicios === null) return null;
  return (
    <Secao titulo="Integridade e reinícios">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <div>
          <p className="font-medium">Integridade do banco de dados</p>
          {i ? (
            <p className={i.ok ? "text-ok" : "text-critico"}>
              {i.ok ? `Sem problemas: ${i.tabelas} tabelas e ${i.linhas.toLocaleString("pt-BR")} registros lidos por inteiro` : `Problemas: ${i.erros.join("; ")}`}
              <span className="text-texto-suave"> · {quando(i.em)}, {duracao(i.duracaoMs)}</span>
            </p>
          ) : <p className="text-texto-suave">Ainda não verificada. A verificação roda uma vez por semana.</p>}
          <FormAcao acao={verificarIntegridade} rotulo="Verificar agora" pendente="Lendo todas as tabelas…" variante="secundario" className="mt-2 flex items-center gap-2">{null}</FormAcao>
        </div>
        <div>
          <p className="font-medium">Reinícios automáticos</p>
          <p className="text-xs text-texto-suave">Se o serviço de dados ou a interface travar ou parar, o SciAdv do servidor sobe de novo sozinho e avisa aqui.</p>
          {reinicios.length ? (
            <ul className="mt-1 text-xs">
              {reinicios.slice(0, 10).map((r) => (
                <li key={r.em}>{quando(r.em)} · {r.servico === "api" ? "serviço de dados" : r.servico === "web" ? "interface" : r.servico}: {r.motivo}</li>
              ))}
            </ul>
          ) : <p className="mt-1 text-xs text-ok">Nenhum reinício.</p>}
        </div>
      </div>
    </Secao>
  );
}

const NIVEIS: Record<string, string> = { erro: "Erros", aviso: "Erros e avisos", info: "Tudo menos depuração", depuracao: "Tudo" };
const COR: Record<string, string> = { erro: "text-critico", aviso: "text-atencao", info: "text-texto", depuracao: "text-texto-suave" };

/** 221: registro do servidor, com filtro. */
export async function RegistroServidor({ filtros }: { filtros: Promise<{ nivel?: string; busca?: string }> }) {
  const f = await filtros;
  const nivel = f.nivel && f.nivel in NIVEIS ? f.nivel : "aviso";
  const r = await api.registroServidor({ nivel, busca: f.busca?.slice(0, 200) }).catch(() => null);
  if (!r) return null;
  return (
    <Secao titulo="Registro do servidor">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <form method="get" className="flex flex-wrap items-end gap-2">
          <div>
            <label className={rotuloCampo} htmlFor="rg-nivel">Mostrar</label>
            <select id="rg-nivel" name="nivel" defaultValue={nivel} className={campo}>
              {Object.entries(NIVEIS).map(([v, rot]) => <option key={v} value={v}>{rot}</option>)}
            </select>
          </div>
          <div className="min-w-[min(12rem,100%)] flex-1">
            <label className={rotuloCampo} htmlFor="rg-busca">Procurar</label>
            <input id="rg-busca" name="busca" defaultValue={f.busca ?? ""} placeholder="Ex.: Captura, backup, timeout" className={campo} />
          </div>
          <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Filtrar</button>
        </form>
        {!r.disponivel ? <p className="text-texto-suave">O registro em arquivo fica no app de desktop (pasta logs).</p>
          : !r.linhas.length ? <p className="text-texto-suave">Nada no registro com esse filtro.</p> : (
            <ol className="max-h-96 overflow-y-auto rounded-md border border-borda font-mono text-xs" tabIndex={0} aria-label="Linhas do registro">
              {r.linhas.map((l, k) => (
                <li key={k} className="border-b border-borda px-2 py-1 last:border-0">
                  <span className="text-texto-suave">{quando(l.em)}</span>{" "}
                  <span className={`font-semibold ${COR[l.nivel]}`}>{l.nivel}</span>{" "}
                  {l.contexto && <span className="text-texto-suave">[{l.contexto}]</span>} {l.mensagem}
                  {l.detalhe && <details><summary className="cursor-pointer text-texto-suave">detalhe</summary><pre className="whitespace-pre-wrap">{l.detalhe}</pre></details>}
                </li>
              ))}
            </ol>
          )}
      </div>
    </Secao>
  );
}

/** 230: o resumo mensal chega por e-mail; aqui dá para mandar agora. */
export async function ResumoSaude() {
  const eu = await api.eu().catch(() => null);
  if (eu?.papel !== "socio_admin") return null;
  return (
    <Secao titulo="Relatório mensal da saúde">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          No começo de cada mês, cada sócio recebe por e-mail (e no sino) o resumo do servidor: backups, teste de restauração, cópia externa,
          disco, integridade do banco, rotinas com falha e reinícios.
        </p>
        <FormAcao acao={enviarResumoSaude} rotulo="Enviar o resumo agora" pendente="Montando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>
      </div>
    </Secao>
  );
}
