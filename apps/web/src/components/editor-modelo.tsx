'use client';

import Link from 'next/link';
import { useRef, useState, useTransition } from 'react';
import { excluirModelo, previaModeloTexto, salvarModelo } from '@/app/acoes';
import { BotaoEnviar, campo, FormAcao, Mensagem, rotuloCampo, useEnvio } from '@/components/formularios';
import type { BlocoModelo, GrupoCampos, Modelo } from '@/lib/api';
import { CATEGORIAS_MODELO } from '@/lib/formato';

/** Editor do modelo: o texto, a marcação simples e os campos para inserir com um clique. */
type Previa = { texto: string; faltando: string[]; desconhecidos: string[]; erros: string[] } | { erro: string };

export function EditorModelo({ modelo, campos, condicoes = [], exemplos = [], blocos = [] }: {
  modelo: Modelo | null; campos: GrupoCampos[]; condicoes?: [string, string][]; exemplos?: { id: string; rotulo: string }[]; blocos?: BlocoModelo[];
}) {
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [exemplo, setExemplo] = useState('');
  const [montando, iniciar] = useTransition();

  function verPrevia() {
    const conteudo = texto.current?.value ?? '';
    iniciar(async () => setPrevia(await previaModeloTexto(conteudo, exemplo ? { processoId: exemplo } : {})));
  }

  function inserirCondicao(c: string) {
    const t = texto.current;
    if (!t) return;
    const ini = t.selectionStart ?? t.value.length;
    const fim = t.selectionEnd ?? ini;
    const dentro = t.value.slice(ini, fim) || 'texto quando sim';
    t.setRangeText(`{{#se ${c}}}${dentro}{{#senao}}texto quando não{{/se}}`, ini, fim, 'end');
    t.focus();
  }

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
            (<code>_____</code>) e as linhas logo abaixo formam o bloco de assinatura, centralizado. Trechos que só entram em alguns casos:
            <code> {'{{#se cliente.pessoa_juridica}}'}…{'{{#senao}}'}…{'{{/se}}'}</code> (o <code>{'{{#senao}}'}</code> é opcional; <code>!</code> antes da condição inverte).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <BotaoEnviar rotulo="Salvar modelo" pendente="Salvando…" ocupado={ocupado} />
          <Mensagem estado={estado} />
        </div>
        <div className="flex flex-col gap-2 border-t border-borda pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-56 flex-1">
              <label className={rotuloCampo} htmlFor="m-exemplo">Prévia com os dados de</label>
              <select id="m-exemplo" value={exemplo} onChange={(e) => setExemplo(e.target.value)} className={campo}>
                <option value="">Nenhum processo (campos em branco)</option>
                {exemplos.map((x) => <option key={x.id} value={x.id}>{x.rotulo}</option>)}
              </select>
            </div>
            <button type="button" onClick={verPrevia} disabled={montando} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo disabled:opacity-50">
              {montando ? 'Montando…' : 'Ver prévia'}
            </button>
          </div>
          {previa && 'erro' in previa && <p role="alert" className="text-sm text-critico">{previa.erro}</p>}
          {previa && !('erro' in previa) && (
            <div role="status" className="flex flex-col gap-2">
              {previa.erros.map((e) => <p key={e} className="text-sm text-critico">{e}</p>)}
              {previa.desconhecidos.length > 0 && <p className="text-sm text-critico">Campos ou condições que não existem: {previa.desconhecidos.join(', ')}</p>}
              {previa.faltando.length > 0 && <p className="text-xs text-atencao">Sem dado para: {previa.faltando.join(', ')}</p>}
              <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded-md border border-borda bg-fundo p-3 font-serif text-[13px] leading-relaxed">{previa.texto}</pre>
            </div>
          )}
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
        <div className="rounded-lg border border-borda bg-superficie p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Blocos reutilizáveis</p>
            <Link href="/modelos?aba=blocos" className="text-xs text-destaque hover:underline">Gerenciar</Link>
          </div>
          {blocos.length === 0 ? (
            <p className="text-xs text-texto-suave">Nenhum bloco cadastrado. Crie em &quot;Gerenciar&quot; para reutilizar endereço, rodapé ou fecho em vários modelos.</p>
          ) : (
            <ul>
              {blocos.map((b) => (
                <li key={b.id}>
                  <button type="button" onClick={() => inserir(`bloco.${b.nome}`)} title={b.descricao ?? b.conteudo.slice(0, 120)}
                          className="w-full truncate rounded px-1 py-0.5 text-left font-mono text-[11px] text-destaque hover:bg-fundo">
                    {`{{bloco.${b.nome}}}`}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {condicoes.length > 0 && (
          <div className="rounded-lg border border-borda bg-superficie p-3">
            <p className="mb-2 text-sm font-medium">Condições</p>
            <p className="mb-2 text-xs text-texto-suave">Clique para envolver o trecho selecionado. Qualquer campo também serve (vale quando está preenchido).</p>
            <ul>
              {condicoes.map(([c, d]) => (
                <li key={c}>
                  <button type="button" onClick={() => inserirCondicao(c)} title={d} className="w-full rounded px-1 py-0.5 text-left text-[11px] hover:bg-fundo">
                    <span className="font-mono text-destaque">{c}</span> <span className="text-texto-suave">· {d}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {modelo && (
          <FormAcao acao={excluirModelo} rotulo="Excluir modelo" pendente="Excluindo…" variante="perigo">
            <input type="hidden" name="id" value={modelo.id} />
          </FormAcao>
        )}
      </aside>
    </div>
  );
}
