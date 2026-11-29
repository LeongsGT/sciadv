'use client';

import { useRef } from 'react';
import { excluirModelo, salvarModelo } from '@/app/acoes';
import { BotaoEnviar, campo, FormAcao, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';
import type { GrupoCampos, Modelo } from '@/lib/api';
import { CATEGORIAS_MODELO } from '@/lib/formato';

/** Editor do modelo: o texto, a marcação simples e os campos para inserir com um clique. */
export function EditorModelo({ modelo, campos }: { modelo: Modelo | null; campos: GrupoCampos[] }) {
  const { ref, estado, ocupado, aoEnviar } = useEnvio(salvarModelo);
  const texto = useRef<HTMLTextAreaElement>(null);

  function inserir(c: string) {
    const t = texto.current;
    if (!t) return;
    const marca = `{{${c}}}`;
    const ini = t.selectionStart ?? t.value.length;
    const fim = t.selectionEnd ?? ini;
    t.setRangeText(marca, ini, fim, 'end');
    t.focus();
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_17rem]">
      <form ref={ref} onSubmit={aoEnviar} className="flex flex-col gap-3 rounded-lg border border-borda bg-superficie p-4">
        {modelo && <input type="hidden" name="id" value={modelo.id} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="m-nome">Nome *</label>
            <input id="m-nome" name="nome" required maxLength={120} defaultValue={modelo?.nome} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="m-cat">Tipo</label>
            <select id="m-cat" name="categoria" defaultValue={modelo?.categoria ?? 'peticao'} className={campo}>
              {Object.entries(CATEGORIAS_MODELO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className={rotuloCampo} htmlFor="m-desc">Para que serve</label>
            <input id="m-desc" name="descricao" maxLength={300} defaultValue={modelo?.descricao ?? ''} className={campo} />
          </div>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="m-texto">Texto do modelo *</label>
          <textarea id="m-texto" ref={texto} name="conteudo" required rows={24} defaultValue={modelo?.conteudo ?? '# TÍTULO DO DOCUMENTO\n\n{{cliente.qualificacao}}, ...\n\n{{local_data}}\n\n_______________________________________________\n{{cliente.nome}}\n'}
                    className={`${campo} font-mono text-[13px] leading-relaxed`} spellCheck />
          <p className="mt-1 text-xs text-texto-suave">
            Linha começando com <code># </code> vira título centralizado; <code>**assim**</code> fica em negrito; uma linha de sublinhados
            (<code>_____</code>) e as linhas logo abaixo formam o bloco de assinatura, centralizado.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <BotaoEnviar rotulo="Salvar modelo" pendente="Salvando…" ocupado={ocupado} />
          <Mensagem estado={estado} />
        </div>
      </form>

      <aside className="flex flex-col gap-3">
        <div className="rounded-lg border border-borda bg-superficie p-3">
          <p className="mb-2 text-sm font-medium">Campos automáticos</p>
          <p className="mb-2 text-xs text-texto-suave">Clique para inserir onde está o cursor.</p>
          {campos.map((g) => (
            <div key={g.grupo} className="mb-2">
              <p className="text-xs font-medium text-texto-suave">{g.grupo}</p>
              <ul>
                {g.campos.map(([c, d]) => (
                  <li key={c}>
                    <button type="button" onClick={() => inserir(c)} title={d} className="w-full truncate rounded px-1 py-0.5 text-left font-mono text-[11px] text-destaque hover:bg-fundo">
                      {`{{${c}}}`}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {modelo && (
          <FormAcao acao={excluirModelo} rotulo="Excluir modelo" pendente="Excluindo…" variante="perigo">
            <input type="hidden" name="id" value={modelo.id} />
          </FormAcao>
        )}
      </aside>
    </div>
  );
}
