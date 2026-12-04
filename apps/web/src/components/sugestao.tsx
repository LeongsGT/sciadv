'use client';

import { useActionState, useEffect, useState } from 'react';
import { enviarSugestao } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

/** "Enviar sugestão" (backlog 110): tipo, mensagem e, se a pessoa quiser, o diagnóstico técnico. */
export function FormSugestao() {
  const [estado, enviar, ocupado] = useActionState(enviarSugestao, null);
  const [tela, setTela] = useState('');
  const [navegador, setNavegador] = useState('');
  const [tipo, setTipo] = useState('sugestao');
  useEffect(() => {
    // Só no navegador: de qual tela a pessoa veio e qual navegador usa.
    const ref = document.referrer ? new URL(document.referrer) : null;
    queueMicrotask(() => {
      setTela(ref && ref.origin === location.origin ? ref.pathname + ref.search : '');
      setNavegador(navigator.userAgent);
      // "Pedir ajuda" (F1 e Central de ajuda) chega com ?tipo=ajuda.
      if (new URLSearchParams(location.search).get('tipo') === 'ajuda') setTipo('ajuda');
    });
  }, []);
  if (estado?.ok) return <p role="status" className="rounded-md bg-fundo px-4 py-3 text-sm text-ok">{estado.ok}</p>;
  return (
    <form action={enviar} className="flex flex-col gap-3 text-sm">
      <input type="hidden" name="navegador" value={navegador} />
      <fieldset className="flex flex-wrap gap-3">
        <legend className={rotuloCampo}>É sobre</legend>
        {[['ajuda', 'Preciso de ajuda'], ['sugestao', 'Uma ideia ou melhoria'], ['problema', 'Algo que não funcionou'], ['elogio', 'Um elogio']].map(([v, r]) => (
          <label key={v} className="flex items-center gap-1"><input type="radio" name="tipo" value={v} checked={tipo === v} onChange={() => setTipo(v!)} /> {r}</label>
        ))}
      </fieldset>
      <div>
        <label className={rotuloCampo} htmlFor="sg-tela">Em qual tela (opcional)</label>
        <input id="sg-tela" name="tela" value={tela} onChange={(e) => setTela(e.target.value)} maxLength={300} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="sg-texto">{tipo === 'ajuda' ? 'O que você estava tentando fazer e o que aconteceu' : 'Conte o que aconteceu ou o que você gostaria'}</label>
        <textarea id="sg-texto" name="texto" required minLength={5} maxLength={5000} rows={6} className={campo} />
      </div>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="anexarDiagnostico" className="mt-1" />
        <span>Anexar o diagnóstico técnico: versão, navegador, erros de tela dos últimos 7 dias, rotinas com falha e contagens (quantos processos, prazos e documentos). Não vão nomes, e-mails nem dados de clientes.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={ocupado} className="rounded-md bg-destaque px-4 py-2 font-medium text-superficie disabled:opacity-50">{ocupado ? 'Enviando…' : 'Enviar'}</button>
        {estado?.erro && <p role="alert" className="text-critico">{estado.erro}</p>}
      </div>
    </form>
  );
}
