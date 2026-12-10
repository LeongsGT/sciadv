'use client';

import { useActionState, useRef } from 'react';
import { importarOutros } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

const DICAS: Record<string, string> = {
  processos: 'Colunas reconhecidas: Número do processo (obrigatória), Cliente, Parte contrária, Área, Responsável (e-mail ou nome), Valor da causa, Situação, Classe, Vara, Observações.',
  andamentos: 'Colunas: Número do processo, Data e Descrição (obrigatórias). Importe os processos antes; duplicados são identificados por processo + data + texto.',
  prazos: 'Colunas: Número do processo, Descrição e Vencimento (obrigatórias) e Responsável. Importe os processos antes. Prazos já vencidos ficam de fora para você conferir.',
  financeiro: 'Colunas: Descrição, Valor e Vencimento (obrigatórias), Tipo (receita ou despesa; sem ele, valor negativo é despesa), Pago em, Cliente, Processo e Categoria.',
  documentos: 'Um arquivo .zip com uma pasta por processo; o nome da pasta precisa ter o número CNJ (ex.: "5001234-12.2026.8.13.0024 - Maria"). Cada arquivo entra nos documentos do processo.',
};

const SISTEMAS = [
  { id: 'astrea', rotulo: 'Astrea' },
  { id: 'projuris', rotulo: 'Projuris' },
  { id: 'advbox', rotulo: 'ADVBOX' },
  { id: 'cpj', rotulo: 'CPJ' },
  { id: 'saj_adv', rotulo: 'SAJ ADV' },
  { id: 'excel', rotulo: 'Excel / planilha própria' },
  { id: 'outro', rotulo: 'Outro sistema' },
] as const;

/**
 * Importação de outros sistemas (backlog 200 e 467 a 472):
 * primeiro um ensaio que não grava nada, depois a importação real (reversível no lote).
 */
export function ImportarOutros() {
  const [estado, enviar, ocupado] = useActionState(importarOutros, null);
  const form = useRef<HTMLFormElement>(null);
  const r = estado && 'resultado' in estado ? estado.resultado : null;
  return (
    <form ref={form} action={enviar} className="flex flex-col gap-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-3 sm:items-end">
        <div>
          <label className={rotuloCampo} htmlFor="imp-sistema">Sistema de origem</label>
          <select id="imp-sistema" name="sistemaOrigem" className={campo} defaultValue="astrea">
            {SISTEMAS.map((s) => <option key={s.id} value={s.id}>{s.rotulo}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="imp-tipo">O que importar</label>
          <select id="imp-tipo" name="tipo" className={campo} defaultValue="processos">
            <option value="processos">Processos</option>
            <option value="andamentos">Andamentos</option>
            <option value="prazos">Prazos</option>
            <option value="financeiro">Financeiro</option>
            <option value="documentos">Documentos (.zip)</option>
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="imp-arq">Arquivo (.xlsx, .csv ou .zip)</label>
          <input id="imp-arq" name="arquivo" type="file" required accept=".xlsx,.csv,.zip" className="text-sm" />
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-texto-suave">
        <input type="checkbox" name="coexistencia" value="sim" />
        Modo coexistência: ignorar processos, prazos, andamentos ou documentos que já existam sem marcar como erro
      </label>

      <details className="text-xs text-texto-suave">
        <summary className="cursor-pointer">Quais colunas a planilha precisa ter</summary>
        <ul className="mt-1 list-disc pl-5">{Object.entries(DICAS).map(([k, v]) => <li key={k}><strong className="font-medium">{k}:</strong> {v}</li>)}</ul>
        <p className="mt-1">Exporte do Astrea, Projuris, ADVBOX, CPJ, SAJ ADV ou Excel em .xlsx ou .csv; os títulos mais comuns são reconhecidos sozinhos.</p>
      </details>

      <div className="flex flex-wrap gap-2">
        <button name="confirmar" value="nao" disabled={ocupado} className="rounded-md border border-borda px-3 py-2 hover:bg-fundo disabled:opacity-50">
          {ocupado ? 'Analisando…' : 'Fazer ensaio (sem gravar)'}
        </button>
        {r && r.validas > 0 && !r.importadas && (
          <button name="confirmar" value="sim" disabled={ocupado} className="rounded-md bg-destaque px-3 py-2 font-medium text-superficie disabled:opacity-50">
            Confirmar importação de {r.validas} linha(s)
          </button>
        )}
      </div>

      {estado && 'erro' in estado && <p role="alert" className="text-critico">{estado.erro}</p>}
      {r && (
        <div role="status" className="flex flex-col gap-2">
          <p>
            {r.importadas
              ? <strong className="text-ok">{r.importadas} importada(s) com sucesso.</strong>
              : <>Ensaio concluído (nada foi gravado): <strong>{r.validas}</strong> de {r.total} linha(s) prontas para importar.</>}
          </p>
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
