'use client';

import { useActionState, useRef } from 'react';
import { importarOutros } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

const DICAS: Record<string, string> = {
  processos: 'Colunas reconhecidas: Número do processo (obrigatória), Cliente, Parte contrária, Área, Responsável (e-mail ou nome), Valor da causa, Situação, Classe, Vara, Observações.',
  prazos: 'Colunas: Número do processo, Descrição e Vencimento (obrigatórias) e Responsável. Importe os processos antes. Prazos já vencidos ficam de fora para você conferir.',
  financeiro: 'Colunas: Descrição, Valor e Vencimento (obrigatórias), Tipo (receita ou despesa; sem ele, valor negativo é despesa), Pago em, Cliente, Processo e Categoria.',
  documentos: 'Um arquivo .zip com uma pasta por processo; o nome da pasta precisa ter o número CNJ (ex.: "5001234-12.2026.8.13.0024 - Maria"). Cada arquivo entra nos documentos do processo.',
};

/** Importação de outros sistemas (backlog 200): prévia linha a linha, depois a gravação das válidas. */
export function ImportarOutros() {
  const [estado, enviar, ocupado] = useActionState(importarOutros, null);
  const form = useRef<HTMLFormElement>(null);
  const r = estado && 'resultado' in estado ? estado.resultado : null;
  return (
    <form ref={form} action={enviar} className="flex flex-col gap-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-3 sm:items-end">
        <div>
          <label className={rotuloCampo} htmlFor="imp-tipo">O que importar</label>
          <select id="imp-tipo" name="tipo" className={campo} defaultValue="processos">
            <option value="processos">Processos</option><option value="prazos">Prazos</option><option value="financeiro">Financeiro</option><option value="documentos">Documentos (.zip)</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={rotuloCampo} htmlFor="imp-arq">Arquivo (.xlsx, .csv ou .zip)</label>
          <input id="imp-arq" name="arquivo" type="file" required accept=".xlsx,.csv,.zip" className="text-sm" />
        </div>
      </div>
      <details className="text-xs text-texto-suave">
        <summary className="cursor-pointer">Quais colunas a planilha precisa ter</summary>
        <ul className="mt-1 list-disc pl-5">{Object.entries(DICAS).map(([k, v]) => <li key={k}><strong className="font-medium">{k}:</strong> {v}</li>)}</ul>
        <p className="mt-1">Exporte do Astrea, ADVBOX ou Projuris em Excel ou CSV; os títulos mais comuns são reconhecidos sozinhos.</p>
      </details>
      <div className="flex flex-wrap gap-2">
        <button name="confirmar" value="nao" disabled={ocupado} className="rounded-md border border-borda px-3 py-2 hover:bg-fundo disabled:opacity-50">{ocupado ? 'Lendo…' : 'Ver prévia'}</button>
        {r && r.validas > 0 && !r.importadas && (
          <button name="confirmar" value="sim" disabled={ocupado} className="rounded-md bg-destaque px-3 py-2 font-medium text-superficie disabled:opacity-50">Importar {r.validas} linha(s) válida(s)</button>
        )}
      </div>
      {estado && 'erro' in estado && <p role="alert" className="text-critico">{estado.erro}</p>}
      {r && (
        <div role="status" className="flex flex-col gap-2">
          <p>{r.importadas ? <strong className="text-ok">{r.importadas} importada(s).</strong> : <>{r.validas} de {r.total} linha(s) prontas para importar.</>}</p>
          {r.colunas.length > 0 && (
            <p className="text-xs text-texto-suave">Colunas: {r.colunas.map((c) => c.rotulo ? `${c.titulo} → ${c.rotulo}` : `${c.titulo} (ignorada)`).join(' · ')}</p>
          )}
          {r.linhas.some((l) => !l.ok) && (
            <ul className="max-h-64 overflow-y-auto rounded-md border border-borda text-xs">
              {r.linhas.filter((l) => !l.ok).map((l) => <li key={l.linha} className="border-b border-borda px-2 py-1 last:border-0">Linha {l.linha}{l.resumo ? ` (${l.resumo})` : ''}: <span className="text-critico">{l.erro}</span></li>)}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
