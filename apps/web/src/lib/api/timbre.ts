// Chamadas da API: timbre do escritório (423) e padrões de carimbo de páginas (431).
import { chamar } from './nucleo';

export interface Timbre {
  escritorio: { nome: string; cnpj: string | null; cidade: string | null; uf: string | null } | null;
  temLogo: boolean;
  timbre: {
    logo_mime: string | null; logo_bytes: number | null; logo_largura: number | null; logo_altura: number | null;
    cabecalho: string | null; rodape: string | null; cor: string | null;
    nas_impressoes: boolean; nos_relatorios: boolean; nas_pecas: boolean;
    no_portal?: boolean; nos_emails?: boolean;
    atualizado_em: string | null; atualizado_por: string | null;
  } | null;
  aviso: string | null;
}

export interface PadraoCarimbo {
  id: string; nome: string; sistema: string | null; formato: string; canto: string;
  margem: number; tamanhoFonte: number; primeiroNumero: number; pularPaginas: number[];
  prefixo: string | null; padrao: boolean;
}

export const apiTimbre = {
  timbre: () => chamar<Timbre>('GET', '/timbre'),
  logoDoTimbre: () => chamar<{ mime: string; conteudo: string }>('GET', '/timbre/logo'),
  salvarTimbre: (corpo: object) => chamar<{ ok: true }>('POST', '/timbre', corpo),
  salvarLogoDoTimbre: (corpo: object) =>
    chamar<{ ok: true; largura: number | null; altura: number | null; aviso: string | null }>('POST', '/timbre/logo', corpo),

  carimbos: () =>
    chamar<{
      padroes: PadraoCarimbo[];
      deOndePartir: { chave: string; formato: string; canto: string; margem: number; tamanhoFonte: number; primeiroNumero: number; pularPaginas: number[]; prefixo: string | null }[];
      campos: readonly string[];
      aviso: string;
    }>('GET', '/carimbos'),
  salvarCarimbo: (corpo: object) => chamar<{ id: string }>('POST', '/carimbos', corpo),
};
