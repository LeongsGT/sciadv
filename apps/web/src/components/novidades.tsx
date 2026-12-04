import Link from "next/link";
import { dispensarNovidades } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { api } from "@/lib/api";
import { NOVIDADES } from "@/lib/novidades";

/** Depois de uma atualização: aviso com o link para "O que mudou" (backlog 209), até a pessoa ver. */
export async function AvisoNovidades() {
  const versao = process.env.SCIADV_VERSAO;
  if (!versao) return null;
  const s = await api.novidadesSituacao(versao).catch(() => null);
  if (!s?.mostrar) return null;
  const tem = NOVIDADES.some((n) => n.versao === versao);
  return (
    <div role="status" className="mx-auto mb-4 flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-lg border border-destaque/40 bg-superficie px-4 py-3 text-sm print:hidden">
      <p>
        O SciAdv foi atualizado para a versão <strong>{versao}</strong>.
        {tem && <> <Link href="/novidades" className="font-medium text-destaque underline">Ver o que mudou</Link></>}
      </p>
      <FormAcao acao={dispensarNovidades} rotulo="Fechar" variante="secundario" className="flex items-center text-xs">
        <input type="hidden" name="versao" value={versao} />
      </FormAcao>
    </div>
  );
}
