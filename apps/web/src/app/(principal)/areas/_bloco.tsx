// Bloco das telas das áreas: o mesmo cartão do resto do sistema, com uma linha dizendo para que
// serve e com o conteúdo já espaçado (as telas das áreas são formulário e tabela, não lista solta).
export function Bloco({ titulo, descricao, children }: { titulo: string; descricao?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-borda bg-superficie">
      <header className="border-b border-borda px-4 py-2.5">
        <h2 className="text-sm font-semibold">{titulo}</h2>
        {descricao && <p className="mt-0.5 text-xs text-texto-suave">{descricao}</p>}
      </header>
      <div className="px-4 py-3">{children}</div>
    </section>
  );
}
