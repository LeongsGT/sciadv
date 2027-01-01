const PONTOS = [
  "Prazos e intimações conferidos todo dia, com aviso antes de vencer",
  "Processos, clientes, agenda e documentos no mesmo lugar",
  "Os dados ficam no computador do escritório, com cópia de segurança",
];

/** Marca do SciAdv: o quadrado com o S. */
export function Marca({ tamanho = "md" }: { tamanho?: "sm" | "md" }) {
  const t = tamanho === "sm" ? "h-8 w-8 rounded-lg text-base" : "h-12 w-12 rounded-2xl text-xl";
  return (
    <span aria-hidden className={`flex ${t} shrink-0 items-center justify-center bg-destaque font-bold text-superficie shadow-cartao`}>S</span>
  );
}

/**
 * Moldura das telas de quem ainda não entrou (entrar, convite, criar conta): no computador, a
 * apresentação do SciAdv à esquerda e o formulário à direita; no celular, só o formulário.
 */
export function TelaAcesso({ titulo, subtitulo, children, abaixo }: {
  titulo: string; subtitulo?: React.ReactNode; children: React.ReactNode; abaixo?: React.ReactNode;
}) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Cores fixas: o painel é da marca e fica igual no tema claro e no escuro. */}
      <aside className="relative hidden overflow-hidden bg-[linear-gradient(150deg,#0b1533_0%,#142a66_55%,#1f3f96_100%)] text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#2f5bd3]/30 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-[#6d8df0]/15 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-lg font-bold text-[#142a66]">S</span>
          <span className="text-lg font-semibold tracking-tight">SciAdv</span>
        </div>
        <div className="relative max-w-md">
          <p className="text-3xl leading-tight font-semibold tracking-tight">O escritório inteiro num lugar só.</p>
          <ul className="mt-8 flex flex-col gap-4">
            {PONTOS.map((p) => (
              <li key={p} className="flex items-start gap-3 text-[15px] leading-snug text-white/90">
                <span aria-hidden className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/15">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                </span>
                {p}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-white/80">Gestão jurídica para escritórios de advocacia.</p>
      </aside>
      <div className="flex min-h-screen items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex flex-col items-center gap-3 text-center lg:items-start lg:text-left">
            <span className="lg:hidden"><Marca /></span>
            <h1 className="text-2xl font-semibold tracking-tight">{titulo}</h1>
            {subtitulo && <p className="text-sm text-texto-suave">{subtitulo}</p>}
          </div>
          <div className="rounded-xl border border-borda bg-superficie p-6 shadow-elevada">{children}</div>
          {abaixo}
        </div>
      </div>
    </div>
  );
}
