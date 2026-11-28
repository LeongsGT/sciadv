export function Carregando({ texto = "Carregando…" }: { texto?: string }) {
  return <p className="text-sm text-texto-suave">{texto}</p>;
}

export function ErroCarga({ mensagem }: { mensagem: string }) {
  return (
    <div className="rounded-lg border border-critico/40 bg-critico-fundo px-4 py-3 text-sm">
      <p className="font-medium text-critico">Não foi possível carregar os dados.</p>
      <p className="mt-1 text-texto-suave">{mensagem}</p>
    </div>
  );
}

export function Secao({
  titulo,
  contagem,
  children,
}: {
  titulo: string;
  contagem?: number;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-borda bg-superficie">
      <header className="flex items-baseline justify-between border-b border-borda px-4 py-2.5">
        <h2 className="text-sm font-semibold">{titulo}</h2>
        {contagem !== undefined && <span className="text-xs text-texto-suave">{contagem}</span>}
      </header>
      {children}
    </section>
  );
}

export function Vazio({ texto }: { texto: string }) {
  return <p className="px-4 py-4 text-sm text-texto-suave">{texto}</p>;
}
