import { hostname } from "node:os";
import { agendarBackup, cancelarRestauracao, pedirBackup, restaurarBackup } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Secao } from "@/components/estado";
import { api, ErroApi, type SituacaoBackups } from "@/lib/api";
import { dataBr, dataLocal, hora, tamanhoArquivo } from "@/lib/formato";

/** Modo do app de desktop e endereço que os outros computadores usam (vem do processo principal). */
export function RedeDoEscritorio() {
  const modo = process.env.SCIADV_MODO;
  if (!modo) return null; // modo de desenvolvimento ou navegador
  const enderecos = (process.env.SCIADV_ENDERECOS_REDE ?? "").split(",").filter(Boolean);
  return (
    <Secao titulo="Rede do escritório">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        {modo === "servidor" ? (
          <>
            <p>Os dados do escritório ficam no computador <strong>{hostname()}</strong>, o servidor do escritório. Para conectar outro
              computador, abra o SciAdv nele, escolha &quot;Conectar ao servidor do escritório&quot; e use <em>Procurar na rede</em> ou digite:</p>
            <ul className="flex flex-col gap-1">
              {enderecos.map((e) => <li key={e} className="font-mono text-base">{e.replace("http://", "")}</li>)}
            </ul>
            <p className="text-xs text-texto-suave">O servidor precisa ficar ligado com o SciAdv aberto (ao fechar a janela, ele continua perto do relógio).</p>
          </>
        ) : modo === "local" ? (
          <p>Este computador usa o SciAdv <strong>sozinho</strong>. Para a equipe compartilhar os dados, escolha um computador para ser o
            servidor: no ícone do SciAdv perto do relógio, use &quot;Mudar o modo de conexão&quot;.</p>
        ) : null}
        <p className="text-xs text-texto-suave">Versão {process.env.SCIADV_VERSAO ?? "—"}</p>
      </div>
    </Secao>
  );
}

export async function Backups({ socio }: { socio: boolean }) {
  let b: SituacaoBackups;
  try {
    b = await api.backups();
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
  if (!b.disponivel) return null;
  const quando = (iso: string) => `${dataBr(dataLocal(iso))} às ${hora(iso)}`;
  return (
    <Secao titulo="Backup" contagem={b.backups.length}>
      <div className="flex flex-col gap-2 border-b border-borda px-4 py-3 text-sm">
        {b.banco === "postgres" && (
          <p className="rounded-md bg-fundo px-3 py-2">
            O banco é um <strong>PostgreSQL</strong> separado: o backup do banco é feito pelo próprio PostgreSQL (pg_dump). Aqui ficam só os documentos.
          </p>
        )}
        <p>
          Cópia automática {b.intervaloHoras && b.intervaloHoras < 24 ? `a cada ${b.intervaloHoras} hora(s)` : "diária"} do banco e dos documentos; ficam todas as das
          últimas 48 horas e a última de cada dia por 14 dias, além das feitas à mão.
          {b.situacao && (b.situacao.erro
            ? <span className="text-critico"> Última tentativa falhou em {quando(b.situacao.em)}: {b.situacao.erro}</span>
            : <> Último backup: <strong>{quando(b.situacao.em)}</strong>.</>)}
        </p>
        <p className="text-xs text-texto-suave">Pasta: <span className="font-mono">{b.pasta}</span>. Para proteger contra perda do computador, ligue a cópia externa logo abaixo.</p>
        {socio && b.banco !== "postgres" && (
          <FormAcao acao={agendarBackup} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-3">
            <div>
              <label className={rotuloCampo} htmlFor="horas-backup">Backup automático</label>
              <select id="horas-backup" name="horas" defaultValue={String(b.intervaloHoras ?? 24)} className={campo}>
                <option value="24">uma vez por dia</option>
                {[12, 6, 4, 2, 1].map((h) => <option key={h} value={h}>a cada {h} hora{h > 1 ? "s" : ""}</option>)}
              </select>
            </div>
          </FormAcao>
        )}
        {b.restauracaoPendente && (
          <div className="rounded-md bg-atencao-fundo px-3 py-2 text-atencao">
            Restauração do backup de {b.restauracaoPendente.arquivo} agendada: feche o SciAdv (ícone perto do relógio → Sair) e abra de novo.
            {socio && <FormAcao acao={cancelarRestauracao} rotulo="Cancelar restauração" variante="secundario" className="mt-2">{null}</FormAcao>}
          </div>
        )}
        {b.ultimaRestauracao && <p className="text-xs text-texto-suave">Última restauração: {b.ultimaRestauracao.arquivo} em {quando(b.ultimaRestauracao.em)}.</p>}
        <FormAcao acao={pedirBackup} rotulo={b.pedidoPendente ? "Backup em andamento…" : "Fazer backup agora"} pendente="Pedindo…" variante="secundario">{null}</FormAcao>
      </div>
      {b.backups.length === 0 ? <p className="px-4 py-3 text-sm text-texto-suave">O primeiro backup automático sai em alguns minutos.</p> : (
        <ul className="divide-y divide-borda">
          {b.backups.map((x) => (
            <li key={x.nome} className="flex flex-col gap-1 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span>{quando(x.em)} · {tamanhoArquivo(x.tamanho)}{x.manual && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px] text-texto-suave">feito à mão</span>}{x.externo && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px] text-texto-suave">trazido da cópia externa</span>}</span>
              {socio && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-texto-suave hover:text-critico">Restaurar este</summary>
                  <div className="mt-2 max-w-sm">
                    <FormAcao acao={restaurarBackup} rotulo="Agendar restauração" variante="perigo" pendente="Agendando…">
                      <input type="hidden" name="nome" value={x.nome} />
                      <p className="text-texto-suave">Tudo o que foi feito depois deste backup será desfeito. A situação atual fica guardada numa pasta separada, por segurança.</p>
                      <label className={rotuloCampo} htmlFor={`conf-${x.nome}`}>Digite RESTAURAR para confirmar</label>
                      <input id={`conf-${x.nome}`} name="confirmacao" autoComplete="off" className={campo} />
                    </FormAcao>
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}
