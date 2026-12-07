import { cache } from "react";
import { api } from "@/lib/api";

// Timbre do escritório nas telas de impressão (backlog 423).
//
// Até aqui cada tela de impressão escrevia o nome do escritório do seu jeito — quando escrevia. A
// pauta de audiências não trazia nada. Este componente é o único lugar onde o cabeçalho do papel
// existe, para o recibo, a fatura, a pauta e o relatório saírem iguais.

// O cabeçalho e o rodapé são dois componentes na mesma folha. Sem isto, cada um buscaria o timbre
// por conta própria e a mesma página faria duas consultas iguais.
const buscarTimbre = cache(() => api.timbre().catch(() => null));

/**
 * Cabeçalho do papel. Busca o timbre; se o escritório não cadastrou, cai no nome e no CNPJ, que o
 * sistema sempre tem — nenhuma tela fica sem identificação por falta de cadastro.
 *
 * Em `onde` está para que serve a folha: o escritório pode desligar o timbre nos relatórios internos
 * e manter nas impressões para o cliente.
 */
export async function Timbre({ onde = "impressao", subtitulo }: { onde?: "impressao" | "relatorio" | "peca"; subtitulo?: string }) {
  const t = await buscarTimbre();
  if (!t?.escritorio) return null;

  const ligado = t.timbre
    ? onde === "relatorio" ? t.timbre.nos_relatorios : onde === "peca" ? t.timbre.nas_pecas : t.timbre.nas_impressoes
    : false;
  const cor = (ligado && t.timbre?.cor) || "#1b1b1a";
  const documento = t.escritorio.cnpj
    ? t.escritorio.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")
    : null;

  return (
    <header className="mb-6 border-b pb-3" style={{ borderColor: cor }}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          {/* O logo entra por rota própria: a imagem mora cifrada no disco, como qualquer anexo. */}
          {ligado && t.temLogo && (
            // eslint-disable-next-line @next/next/no-img-element -- o logo é do escritório, de tamanho desconhecido, e next/image exigiria dimensão fixa
            <img src="/timbre-logo" alt="" aria-hidden="true" className="max-h-16 max-w-48 object-contain" />
          )}
          <div>
            <p className="text-lg font-semibold leading-tight" style={{ color: cor }}>{t.escritorio.nome}</p>
            {documento && <p className="text-xs text-[#555]">CNPJ {documento}</p>}
            {t.escritorio.cidade && (
              <p className="text-xs text-[#555]">{t.escritorio.cidade}{t.escritorio.uf ? ` — ${t.escritorio.uf}` : ""}</p>
            )}
          </div>
        </div>
        {subtitulo && <p className="text-right text-sm font-medium text-[#555]">{subtitulo}</p>}
      </div>
      {ligado && t.timbre?.cabecalho && (
        <p className="mt-2 whitespace-pre-line text-xs text-[#555]">{t.timbre.cabecalho}</p>
      )}
    </header>
  );
}

/** Rodapé do papel. Só aparece quando o escritório cadastrou um texto: rodapé vazio é linha à toa. */
export async function RodapeTimbre({ onde = "impressao" }: { onde?: "impressao" | "relatorio" | "peca" }) {
  const t = await buscarTimbre();
  if (!t?.timbre?.rodape) return null;
  const ligado = onde === "relatorio" ? t.timbre.nos_relatorios : onde === "peca" ? t.timbre.nas_pecas : t.timbre.nas_impressoes;
  if (!ligado) return null;
  return (
    <footer className="mt-8 border-t border-[#ddd] pt-2 text-center text-[10px] text-[#666]">
      <p className="whitespace-pre-line">{t.timbre.rodape}</p>
    </footer>
  );
}
