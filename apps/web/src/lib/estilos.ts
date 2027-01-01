// Classes dos campos e botões. Ficam fora de components/formularios.tsx ('use client') porque
// uma página do servidor que importa uma constante de um módulo de cliente recebe uma
// referência, não o texto: `${campo} font-mono` virava o código de uma função.
export const campo =
  'w-full rounded-lg border border-borda bg-superficie px-3 py-2 text-sm outline-none hover:border-texto-suave/40 focus:border-destaque focus:ring-3 focus:ring-destaque/15 disabled:opacity-60';
export const rotuloCampo = 'mb-1 block text-xs font-medium text-texto-suave';
const botaoBase = 'rounded-lg px-3 py-2 text-sm font-medium active:scale-[0.98] disabled:opacity-60 disabled:active:scale-100';
export const botaoPrimario = `${botaoBase} bg-destaque text-superficie shadow-cartao hover:brightness-110`;
export const botaoSecundario = `${botaoBase} border border-borda bg-superficie shadow-cartao hover:bg-fundo`;
export const botaoPerigo = `${botaoBase} border border-critico/50 text-critico hover:bg-critico-fundo`;
