// Regras puras de interface e uso diário (backlog 451 a 456):
// - 451: normalização dos blocos da tela inicial ("Meu dia")
// - 452: validação de telas e consultas dos filtros salvos / último filtro
// - 454/453: cálculo de etiquetas na edição em massa com snapshot reversível
// - 455: envelopamento de e-mails com a marca do escritório (cor, cabeçalho e rodapé)

export const BLOCOS_INICIO = [
  'alertas',
  'indicadores',
  'prazos',
  'tarefas',
  'audiencias',
  'revisao',
  'aniversariantes',
] as const;

export type BlocoInicioId = (typeof BLOCOS_INICIO)[number];

export interface ConfigBlocoInicio {
  id: BlocoInicioId;
  visivel: boolean;
}

export const TELAS_FILTRO = [
  'processos',
  'prazos',
  'tarefas',
  'clientes',
  'documentos',
  'financeiro',
  'intimacoes',
] as const;

const CONJUNTO_BLOCOS = new Set<string>(BLOCOS_INICIO);

/**
 * Normaliza a configuração da tela inicial do usuário:
 * - Preserva a ordem válida enviada pelo usuário.
 * - Descarta IDs desconhecidos e duplicados.
 * - Acrescenta no fim (como visíveis) quaisquer blocos novos que ainda não estavam na lista.
 */
export function normalizarTelaInicial(entrada: unknown): ConfigBlocoInicio[] {
  const resultado: ConfigBlocoInicio[] = [];
  const vistos = new Set<BlocoInicioId>();

  if (Array.isArray(entrada)) {
    for (const item of entrada) {
      if (!item || typeof item !== 'object') continue;
      const bruto = item as { id?: unknown; visivel?: unknown };
      if (typeof bruto.id !== 'string' || !CONJUNTO_BLOCOS.has(bruto.id)) continue;
      const id = bruto.id as BlocoInicioId;
      if (vistos.has(id)) continue;
      vistos.add(id);
      resultado.push({ id, visivel: bruto.visivel !== false });
    }
  }

  for (const id of BLOCOS_INICIO) {
    if (!vistos.has(id)) {
      resultado.push({ id, visivel: true });
    }
  }

  return resultado;
}

/** Limpa e deduplica etiquetas informadas na edição em massa. */
export function normalizarEtiquetasMassa(valor: unknown): string[] {
  if (!Array.isArray(valor)) return [];
  const saida: string[] = [];
  const vistas = new Set<string>();
  for (const item of valor) {
    if (typeof item !== 'string') continue;
    const limpa = item.trim().slice(0, 40);
    if (!limpa) continue;
    const chave = limpa.toLocaleLowerCase('pt-BR');
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    saida.push(limpa);
  }
  return saida;
}

/** Aplica adição e remoção de etiquetas sem perder a ordem nem duplicar por caixa. */
/**
 * Quantas etiquetas um processo aceita. O mesmo limite que `lerEtiquetas` aplica na edição de um
 * processo: sem ele aqui, a edição em massa deixava o processo com 11 etiquetas, um estado que
 * depois não dá para salvar pela tela normal do processo.
 */
export const MAXIMO_ETIQUETAS = 10;

export function calcularNovasEtiquetas(atuais: string[], adicionar: string[], remover: string[]): string[] {
  const removidas = new Set(remover.map((e) => e.trim().toLocaleLowerCase('pt-BR')).filter(Boolean));
  const resultado: string[] = [];
  const vistas = new Set<string>();

  for (const atual of atuais) {
    const limpa = atual.trim();
    if (!limpa) continue;
    const chave = limpa.toLocaleLowerCase('pt-BR');
    if (removidas.has(chave) || vistas.has(chave)) continue;
    vistas.add(chave);
    resultado.push(limpa);
  }

  for (const nova of adicionar) {
    const limpa = nova.trim();
    if (!limpa) continue;
    const chave = limpa.toLocaleLowerCase('pt-BR');
    if (removidas.has(chave) || vistas.has(chave)) continue;
    vistas.add(chave);
    resultado.push(limpa);
  }

  return resultado;
}

/** Erro de etiqueta além do limite; quem chama transforma em resposta para a tela. */
export class ErroEtiquetas extends Error {}

/** Como `calcularNovasEtiquetas`, recusando quando o processo passaria do limite. */
export function calcularNovasEtiquetasOuRecusar(numeroCnj: string, atuais: string[], adicionar: string[], remover: string[]): string[] {
  const novas = calcularNovasEtiquetas(atuais, adicionar, remover);
  if (novas.length > MAXIMO_ETIQUETAS) {
    throw new ErroEtiquetas(
      `O processo ${numeroCnj} ficaria com ${novas.length} etiquetas, e o limite é ${MAXIMO_ETIQUETAS}. `
      + 'Tire alguma etiqueta dele antes, ou escolha menos etiquetas para adicionar.',
    );
  }
  return novas;
}

const escaparHtml = (t: string) =>
  t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

export interface MarcaEmail {
  nomeEscritorio: string;
  cor?: string | null;
  cabecalho?: string | null;
  rodape?: string | null;
}

/**
 * Envolve o corpo HTML de um e-mail com a marca do escritório (backlog 455):
 * faixa superior na cor da marca, nome do escritório, cabeçalho e rodapé opcionais.
 */
export function envolverEmailComMarca(corpoHtml: string, marca: MarcaEmail): string {
  const corSegura = marca.cor && /^#[0-9A-Fa-f]{6}$/.test(marca.cor) ? marca.cor : '#1b4332';
  const nome = escaparHtml(marca.nomeEscritorio);
  const cabecalho = marca.cabecalho?.trim()
    ? `<p style="margin:4px 0 0;font-size:12px;color:#555550">${escaparHtml(marca.cabecalho.trim()).replace(/\n/g, '<br>')}</p>`
    : '';
  const rodape = marca.rodape?.trim()
    ? `<div style="margin-top:20px;padding-top:12px;border-top:1px solid #e5e5e0;font-size:12px;color:#6b6b66">${escaparHtml(marca.rodape.trim()).replace(/\n/g, '<br>')}</div>`
    : '';

  return `<div style="max-width:640px;margin:0 auto;font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1b1b1a">
  <div style="border-top:4px solid ${corSegura};padding:12px 0 14px;border-bottom:1px solid #e5e5e0;margin-bottom:16px">
    <strong style="font-size:16px;color:${corSegura}">${nome}</strong>${cabecalho}
  </div>
  <div>${corpoHtml}</div>
  ${rodape}
</div>`;
}
