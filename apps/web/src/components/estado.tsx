export function Carregando({ texto = "Carregando…" }: { texto?: string }) {
  return <p className="text-sm text-texto-suave">{texto}</p>;
}

/** Recusa por papel ("restrito a sócios", "sem permissão", "somente o sócio..."), não defeito. */
const RESTRITO = /restrit|permiss|^somente /i;

export function ErroCarga({ mensagem }: { mensagem: string }) {
  // Tela que a pessoa não pode abrir pelo papel dela: não é erro, e não pode parecer um.
  if (RESTRITO.test(mensagem.trim())) {
    return (
      <div className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
        <p className="font-medium">Esta tela é restrita.</p>
        <p className="mt-1 text-texto-suave">{mensagem} Se você precisa dela, peça acesso ao sócio administrador do escritório (Configurações › Perfis de permissão).</p>
      </div>
    );
  }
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
  id,
  children,
}: {
  titulo: string;
  contagem?: number;
  /** Âncora, para um sumário no topo da tela levar direto até a seção. */
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-4 overflow-hidden rounded-xl border border-borda bg-superficie shadow-cartao">
      <header className="flex items-baseline justify-between border-b border-borda px-4 py-3">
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
