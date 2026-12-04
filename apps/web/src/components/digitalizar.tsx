'use client';

import { startTransition, useActionState, useState } from 'react';
import { digitalizarFotos } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

type Foto = { arquivo: File; url: string };

/** Reduz a foto para no máximo 2000 px no lado maior (JPEG), para o envio pelo celular ficar leve. */
async function reduzir(f: File): Promise<File> {
  try {
    const img = await createImageBitmap(f);
    const escala = Math.min(1, 2000 / Math.max(img.width, img.height));
    if (escala === 1 && f.type === 'image/jpeg' && f.size < 1_500_000) return f;
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * escala);
    c.height = Math.round(img.height * escala);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : f;
  } catch {
    return f;
  }
}

/** Digitalização pelo celular (backlog 169): fotos das páginas viram um PDF com OCR no processo ou cliente. */
export function Digitalizar({ processos, processoId, pessoaId }: { processos: { id: string; rotulo: string }[]; processoId?: string; pessoaId?: string }) {
  const [fotos, setFotos] = useState<Foto[]>([]);
  const [preparando, setPreparando] = useState(false);
  const [estado, despachar, enviando] = useActionState(digitalizarFotos, null);

  async function adicionar(lista: FileList | null) {
    if (!lista?.length) return;
    setPreparando(true);
    const novas = await Promise.all([...lista].map(async (f) => {
      const arquivo = await reduzir(f);
      return { arquivo, url: URL.createObjectURL(arquivo) };
    }));
    setFotos((atual) => [...atual, ...novas]);
    setPreparando(false);
  }

  function mover(i: number, d: -1 | 1) {
    setFotos((atual) => {
      const j = i + d;
      if (j < 0 || j >= atual.length) return atual;
      const copia = [...atual];
      [copia[i], copia[j]] = [copia[j]!, copia[i]!];
      return copia;
    });
  }

  function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.delete('camera');
    fd.delete('galeria');
    for (const f of fotos) fd.append('fotos', f.arquivo);
    startTransition(() => despachar(fd));
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4 rounded-lg border border-borda bg-superficie p-4">
      {pessoaId && <input type="hidden" name="pessoaId" value={pessoaId} />}
      {!pessoaId && (
        <div>
          <label className={rotuloCampo} htmlFor="dig-proc">Processo *</label>
          <select id="dig-proc" name="processoId" required defaultValue={processoId ?? ''} className={campo}>
            <option value="" disabled>Escolha o processo</option>
            {processos.map((p) => <option key={p.id} value={p.id}>{p.rotulo}</option>)}
          </select>
        </div>
      )}
      <div>
        <label className={rotuloCampo} htmlFor="dig-nome">Nome do documento</label>
        <input id="dig-nome" name="nome" maxLength={120} placeholder="Ex.: RG e CPF do cliente" className={campo} />
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="cursor-pointer rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie focus-within:outline-2 focus-within:outline-destaque">
          Tirar foto
          <input name="camera" type="file" accept="image/jpeg,image/png" capture="environment" className="sr-only" onChange={(e) => { void adicionar(e.target.files); e.target.value = ''; }} />
        </label>
        <label className="cursor-pointer rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo focus-within:outline-2 focus-within:outline-destaque">
          Escolher fotos
          <input name="galeria" type="file" accept="image/jpeg,image/png" multiple className="sr-only" onChange={(e) => { void adicionar(e.target.files); e.target.value = ''; }} />
        </label>
      </div>
      {preparando && <p role="status" className="text-sm text-texto-suave">Preparando as fotos…</p>}
      {fotos.length > 0 && (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Páginas na ordem do documento">
          {fotos.map((f, i) => (
            <li key={f.url} className="flex flex-col gap-1 rounded-md border border-borda p-2 text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) */}
              <img src={f.url} alt={`Página ${i + 1}`} className="aspect-[3/4] w-full rounded object-cover" />
              <div className="flex items-center justify-between gap-1">
                <span>Página {i + 1}</span>
                <span className="flex gap-1">
                  <button type="button" onClick={() => mover(i, -1)} disabled={i === 0} aria-label={`Subir a página ${i + 1}`} className="rounded px-1 hover:bg-fundo disabled:opacity-40">↑</button>
                  <button type="button" onClick={() => mover(i, 1)} disabled={i === fotos.length - 1} aria-label={`Descer a página ${i + 1}`} className="rounded px-1 hover:bg-fundo disabled:opacity-40">↓</button>
                  <button type="button" onClick={() => setFotos((a) => a.filter((_, j) => j !== i))} aria-label={`Tirar a página ${i + 1}`} className="rounded px-1 text-critico hover:bg-fundo">✕</button>
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={!fotos.length || enviando || preparando} className="rounded-md bg-destaque px-4 py-2 text-sm font-medium text-superficie disabled:opacity-50">
          {enviando ? 'Guardando…' : `Guardar ${fotos.length || ''} página(s) em PDF`}
        </button>
        {estado?.erro && <p role="alert" className="text-sm text-critico">{estado.erro}</p>}
      </div>
      <p className="text-xs text-texto-suave">Fotografe cada página de frente, com boa luz. O texto é reconhecido (OCR) depois, e o documento entra na busca.</p>
    </form>
  );
}
