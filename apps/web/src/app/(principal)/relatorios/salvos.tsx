import { apagarRelatorioSalvo, enviarRelatorioSalvo, enviarResumoSemanal, salvarRelatorio } from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, type ClienteResumo, ErroApi, type Usuario } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr } from "@/lib/formato";

const FREQ: Record<string, string> = { nenhuma: "só quando pedir", semanal: "toda segunda-feira", mensal: "todo começo de mês" };

/** Relatórios salvos com filtros e envio agendado (backlog 269) e o resumo semanal (267). */
export async function RelatoriosSalvos({ clientes, usuarios }: { clientes: ClienteResumo[]; usuarios: Usuario[] }) {
  let salvos;
  try {
    salvos = await api.relatoriosSalvos();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const nome = (id: string) => usuarios.find((u) => u.id === id)?.nome ?? "—";
  const cliente = (id?: string) => (id ? clientes.find((c) => c.id === id)?.nome ?? "cliente" : "todos os clientes");
  return (
    <Secao titulo="Relatórios salvos" contagem={salvos.length}>
      {salvos.length === 0 ? <Vazio texto="Salve um filtro da carteira para receber a planilha por e-mail toda semana ou todo mês." /> : (
        <ul className="divide-y divide-borda text-sm">
          {salvos.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <span><span className="font-medium">{r.nome}</span>
                <span className="block text-xs text-texto-suave">{cliente(r.filtros.clienteId)}{r.filtros.status ? ` · ${r.filtros.status === "em_andamento" ? "em andamento" : r.filtros.status}` : ""} · {FREQ[r.frequencia]}
                  {r.destinatarios.length ? ` · para ${r.destinatarios.map(nome).join(", ")}` : ""}{r.ultimo_envio ? ` · último envio ${dataBr(r.ultimo_envio)}` : ""}{r.meu ? "" : ` · de ${r.criado_por}`}</span></span>
              {r.meu && (
                <span className="flex gap-2">
                  <FormAcao acao={enviarRelatorioSalvo} rotulo="Enviar agora" variante="secundario" className="flex items-center gap-2 text-xs"><input type="hidden" name="id" value={r.id} /></FormAcao>
                  <FormAcao acao={apagarRelatorioSalvo} rotulo="Apagar" variante="perigo" className="flex items-center gap-2 text-xs"><input type="hidden" name="id" value={r.id} /></FormAcao>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Salvar um relatório da carteira</summary>
        <FormAcao acao={salvarRelatorio} rotulo="Salvar" limparAoSalvar className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div><label className={rotuloCampo} htmlFor="rs-nome">Nome</label><input id="rs-nome" name="nome" required minLength={3} maxLength={100} className={campo} /></div>
          <div>
            <label className={rotuloCampo} htmlFor="rs-cliente">Cliente</label>
            <select id="rs-cliente" name="clienteId" className={campo}><option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="rs-status">Situação</label>
            <select id="rs-status" name="status" defaultValue="em_andamento" className={campo}><option value="em_andamento">Em andamento</option><option value="arquivado">Encerrados</option><option value="">Todos</option></select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="rs-resp">Responsável</label>
            <select id="rs-resp" name="responsavelId" className={campo}><option value="">Todos</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="rs-freq">Enviar</label>
            <select id="rs-freq" name="frequencia" defaultValue="semanal" className={campo}>{Object.entries(FREQ).map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="rs-dest">Também para</label>
            <select id="rs-dest" name="destinatarios" multiple size={3} className={campo}>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>
          </div>
          <p className="text-xs text-texto-suave sm:col-span-3">A planilha vai por e-mail para você e as pessoas escolhidas, com o que você pode ver (o sigilo vale).</p>
        </FormAcao>
      </details>
      <div className="flex flex-wrap items-center gap-3 border-t border-borda px-4 py-3 text-sm">
        <span className="text-texto-suave">Resumo semanal (prazos da semana, o que entrou e os parados): sai às segundas; ligue ou desligue em Configurações › Notificações.</span>
        <FormAcao acao={enviarResumoSemanal} rotulo="Mandar o meu agora" variante="secundario" className="flex items-center gap-2 text-xs">{null}</FormAcao>
      </div>
    </Secao>
  );
}
