// Mostra o texto do modelo preenchido como ele sai no Word: "# " centralizado em negrito, **negrito**,
// bloco de assinatura centralizado e os [preencher: ...] destacados.

function Linha({ texto }: { texto: string }) {
  return (
    <>
      {texto.split(/(\*\*[^*]+\*\*|\[preencher: [^\]]+\]|\[campo desconhecido: [^\]]+\])/g).filter(Boolean).map((p, i) => {
        if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
        if (p.startsWith("[preencher:") || p.startsWith("[campo desconhecido:")) {
          return <mark key={i} className="rounded bg-[#fff3c4] px-1 text-[#7a5a00]">{p}</mark>;
        }
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

export function TextoModelo({ texto, className = "" }: { texto: string; className?: string }) {
  const blocos: { tipo: "titulo" | "sub" | "assinatura" | "texto" | "vazio"; texto: string }[] = [];
  let assinatura = false;
  for (const bruta of texto.replace(/\r\n/g, "\n").split("\n")) {
    const l = bruta.trimEnd();
    if (!l.trim()) { assinatura = false; blocos.push({ tipo: "vazio", texto: "" }); continue; }
    if (/^_{5,}$/.test(l.trim())) { assinatura = true; blocos.push({ tipo: "assinatura", texto: l.trim() }); continue; }
    if (l.startsWith("# ")) blocos.push({ tipo: "titulo", texto: l.slice(2) });
    else if (l.startsWith("## ")) blocos.push({ tipo: "sub", texto: l.slice(3) });
    else blocos.push({ tipo: assinatura ? "assinatura" : "texto", texto: l.trim() });
  }
  return (
    <div className={`font-serif text-[15px] leading-relaxed ${className}`}>
      {blocos.map((b, i) => {
        if (b.tipo === "vazio") return blocos[i - 1]?.tipo === "vazio" ? null : <div key={i} className="h-3" />;
        if (b.tipo === "titulo") return <p key={i} className="mb-4 text-center text-lg font-bold"><Linha texto={b.texto} /></p>;
        if (b.tipo === "sub") return <p key={i} className="font-bold"><Linha texto={b.texto} /></p>;
        if (b.tipo === "assinatura") return <p key={i} className="text-center"><Linha texto={b.texto} /></p>;
        return <p key={i} className="text-justify"><Linha texto={b.texto} /></p>;
      })}
    </div>
  );
}
