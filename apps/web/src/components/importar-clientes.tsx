'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { importarClientes } from '@/app/acoes';
import type { PreviaImportacao } from '@/lib/api';

/** Importar clientes de planilha (backlog 29): escolhe o arquivo, vê a prévia e confirma. */
export function ImportarClientes() {
  const [arquivo, setArquivo] = useState<{ nome: string; base64: string } | null>(null);
  const [previa, setPrevia] = useState<PreviaImportacao | null>(null);
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState<number | null>(null);
  const [pendente, iniciar] = useTransition();

  async function escolher(f: File | undefined) {
    setPrevia(null); setErro(''); setFeito(null);
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) return setErro('A planilha pode ter no máximo 10 MB.');
    const base64 = await new Promise<string>((ok) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(',')[1] ?? '');
      r.readAsDataURL(f);
    });
    setArquivo({ nome: f.name, base64 });
    iniciar(async () => {
      const r = await importarClientes(f.name, base64, false);
      if ('erro' in r) setErro(r.erro); else setPrevia(r);
    });
  }

  const confirmar = () => arquivo && iniciar(async () => {
    const r = await importarClientes(arquivo.nome, arquivo.base64, true);
    if ('erro' in r) setErro(r.erro); else { setFeito(r.importados); setPrevia(r); }
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-borda bg-superficie p-4 text-sm">
        <p>Planilha do Excel (.xlsx) ou .csv com uma linha de títulos. As colunas são reconhecidas pelo título:
          <span className="text-texto-suave"> Nome (obrigatória), CPF/CNPJ, E-mail, Telefone ou Celular, WhatsApp, Nascimento, RG, Profissão, Estado civil,
          Nacionalidade, CEP, Endereço, Número, Complemento, Bairro, Cidade, UF, Observações.</span></p>
        <input type="file" accept=".xlsx,.csv,.txt" onChange={(e) => void escolher(e.target.files?.[0])} className="mt-3 text-sm" aria-label="Planilha de clientes" />
        {pendente && <p className="mt-2 text-texto-suave">Lendo…</p>}
        {erro && <p role="alert" className="mt-2 text-critico">{erro}</p>}
      </div>

      {previa && (
        <div className="rounded-lg border border-borda bg-superficie">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-borda px-4 py-3">
            <div className="text-sm">
              <p><strong>{previa.validas}</strong> de {previa.total} linha(s) prontas para importar.</p>
              <p className="text-xs text-texto-suave">
                Colunas reconhecidas: {previa.colunas.filter((c) => c.rotulo).map((c) => `${c.titulo} → ${c.rotulo}`).join(' · ') || 'nenhuma'}
                {previa.colunas.some((c) => !c.rotulo) && <> · ignoradas: {previa.colunas.filter((c) => !c.rotulo).map((c) => c.titulo || '(sem título)').join(', ')}</>}
              </p>
            </div>
            {feito === null ? (
              <button type="button" onClick={confirmar} disabled={pendente || previa.validas === 0}
                      className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-50">
                Importar {previa.validas} cliente(s)
              </button>
            ) : (
              <p role="status" className="text-sm text-ok">{feito} cliente(s) importado(s). <Link href="/clientes" className="underline">Ver clientes</Link></p>
            )}
          </div>
          <ul className="max-h-[28rem] divide-y divide-borda overflow-y-auto text-sm">
            {previa.linhas.map((l) => (
              <li key={l.linha} className="flex flex-wrap gap-x-3 px-4 py-1.5">
                <span className="w-14 shrink-0 text-xs text-texto-suave">linha {l.linha}</span>
                <span className="min-w-0 flex-1 truncate">{l.nome || '(sem nome)'}</span>
                <span className={`text-xs ${l.erro ? 'text-critico' : 'text-ok'}`}>{l.erro ?? 'ok'}</span>
              </li>
            ))}
          </ul>
          {previa.total > previa.linhas.length && <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">Mostrando as primeiras {previa.linhas.length} linhas.</p>}
        </div>
      )}
    </div>
  );
}
