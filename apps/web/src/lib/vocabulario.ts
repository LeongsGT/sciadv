// Vocabulário do modo jurídico interno (backlog 397). No departamento jurídico de uma empresa não
// há "cliente": quem pede são as áreas da própria empresa, e os escritórios contratados ficam de
// fora. A troca é só de palavra na tela: os dados e as regras seguem os mesmos.

/** Menu: o que muda de nome no modo jurídico interno (o resto continua igual). */
export const MENU_INTERNO: Record<string, string> = {
  '/clientes': 'Áreas da empresa',
  '/atendimento': 'Pedidos das áreas',
  '/empresa': 'Áreas: aprovações e custos',
  '/faturamento': 'Custos com externos',
  '/captacao': 'Entrada de pedidos',
};

const TERMOS = {
  clientes: ['Clientes', 'Áreas da empresa'],
  cliente: ['cliente', 'área da empresa'],
  clienteEmpresa: ['Cliente empresa', 'Áreas: aprovações e custos'],
  novoCliente: ['Novo cliente', 'Nova área da empresa'],
} as const satisfies Record<string, readonly [string, string]>;

/** A palavra da tela conforme o modo: escritório que atende clientes ou jurídico interno. */
export function termo(chave: keyof typeof TERMOS, interno: boolean | undefined): string {
  return TERMOS[chave][interno ? 1 : 0];
}

/** Rótulo do menu: tradução do idioma escolhido primeiro; em português, o vocabulário do modo. */
export function rotuloMenu(href: string, padrao: string, traducao: Record<string, string>, interno: boolean | undefined): string {
  return traducao[href] ?? (interno ? MENU_INTERNO[href] : undefined) ?? padrao;
}
