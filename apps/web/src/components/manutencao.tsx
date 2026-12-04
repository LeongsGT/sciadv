import { api } from "@/lib/api";
import { dataBr, dataLocal, hora } from "@/lib/formato";

/** Aviso para todos (backlog 226): atualização marcada ou gravações bloqueadas. */
export async function AvisoManutencao() {
  const m = await api.manutencao().catch(() => null);
  if (!m) return null;
  const aviso = m.aviso;
  if (!aviso && !m.bloqueada) return null;
  return (
    <div role="status" className={`mx-auto mb-4 max-w-5xl rounded-lg border px-4 py-3 text-sm print:hidden ${m.bloqueada ? "border-atencao/50 bg-atencao-fundo text-atencao" : "border-destaque/40 bg-superficie"}`}>
      {m.bloqueada
        ? <p className="font-medium">O SciAdv está em manutenção: dá para consultar, mas nada é gravado até terminar.</p>
        : <p>Manutenção marcada para <strong>{dataBr(dataLocal(aviso!.em))} às {hora(aviso!.em)}</strong>. {aviso!.mensagem}</p>}
    </div>
  );
}
