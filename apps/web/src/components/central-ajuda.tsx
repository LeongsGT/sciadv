'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AJUDA, GUIAS } from '@/lib/ajuda-conteudo';
import { campo } from '@/lib/estilos';

// Busca sem acento e sem diferença de maiúsculas, em todas as palavras digitadas.
const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

interface Artigo { id: string; titulo: string; resumo?: string; itens: string[]; link?: { href: string; rotulo: string }; guia: boolean }

const ARTIGOS: Artigo[] = [
  ...GUIAS.map((g) => ({ id: g.id, titulo: g.titulo, resumo: g.resumo, itens: g.passos, link: g.link, guia: true })),
  ...AJUDA.map(([caminho, titulo, itens]) => ({
    id: `tela${caminho.replace(/[^a-z0-9]+/gi, '-')}`, titulo, itens, guia: false,
    // Prefixos que terminam em "/" são fichas (precisam de um registro): sem link direto.
    link: caminho.endsWith('/') ? undefined : { href: caminho, rotulo: 'Abrir a tela' },
  })),
];

export function CentralAjuda() {
  const [busca, setBusca] = useState('');
  const achados = useMemo(() => {
    const termos = normal(busca).split(/\s+/).filter(Boolean);
    if (!termos.length) return ARTIGOS;
    return ARTIGOS.filter((a) => {
      const t = normal([a.titulo, a.resumo ?? '', ...a.itens].join(' '));
      return termos.every((x) => t.includes(x));
    });
  }, [busca]);
  const guias = achados.filter((a) => a.guia);
  const telas = achados.filter((a) => !a.guia);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <label htmlFor="busca-ajuda" className="sr-only">Buscar na ajuda</label>
        <input id="busca-ajuda" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus
               placeholder="Buscar: prazo em dobro, backup, importar planilha…" className={campo} />
        <p className="mt-1 text-xs text-texto-suave" role="status">{achados.length} resultado(s)</p>
      </div>
      {!achados.length && (
        <p className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
          Nada encontrado. <Link href="/sugestao?tipo=ajuda" className="text-destaque underline">Pedir ajuda ao suporte</Link>
        </p>
      )}
      {guias.length > 0 && <Grupo titulo="Guias" artigos={guias} aberto={Boolean(busca)} />}
      {telas.length > 0 && <Grupo titulo="Ajuda das telas" artigos={telas} aberto={Boolean(busca) && achados.length <= 6} />}
      <p className="text-sm text-texto-suave">
        Não resolveu? <Link href="/sugestao?tipo=ajuda" className="text-destaque underline">Pedir ajuda</Link> abre um pedido ao suporte com código do caso.
      </p>
    </div>
  );
}

function Grupo({ titulo, artigos, aberto }: { titulo: string; artigos: Artigo[]; aberto: boolean }) {
  return (
    <section aria-label={titulo} className="rounded-lg border border-borda bg-superficie">
      <h2 className="border-b border-borda px-4 py-2 text-sm font-semibold">{titulo}</h2>
      <ul className="divide-y divide-borda">
        {artigos.map((a) => (
          <li key={a.id} id={a.id}>
            <details open={aberto} className="px-4 py-2 text-sm">
              <summary className="cursor-pointer font-medium">
                {a.titulo}{a.resumo && <span className="font-normal text-texto-suave"> · {a.resumo}</span>}
              </summary>
              <ol className={`mt-2 space-y-1 pl-5 leading-relaxed ${a.guia ? 'list-decimal' : 'list-disc'}`}>
                {a.itens.map((i) => <li key={i}>{i}</li>)}
              </ol>
              {a.link && <Link href={a.link.href} className="mt-2 inline-block text-destaque hover:underline">{a.link.rotulo}</Link>}
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
