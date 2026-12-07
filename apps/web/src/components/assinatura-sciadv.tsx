'use client';

import { useState, useTransition } from 'react';
import { criarAssinaturaSciadvAcao } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

/** Formulário na ficha do documento para gerar links únicos de assinatura do próprio SciAdv (backlog 420). */
export function AssinaturaSciadv({ documentoId, nomeSugerido = '' }: { documentoId: string; nomeSugerido?: string }) {
  const [nome, setNome] = useState(nomeSugerido);
  const [email, setEmail] = useState('');
  const [documento, setDocumento] = useState('');
  const [validadeDias, setValidadeDias] = useState('15');
  const [mostrarSignatarios, setMostrarSignatarios] = useState(true);
  const [erro, setErro] = useState('');
  const [links, setLinks] = useState<{ nome: string; token: string; expiraEm: string }[] | null>(null);
  const [ocupado, iniciar] = useTransition();

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro('');
    iniciar(async () => {
      const r = await criarAssinaturaSciadvAcao(documentoId, {
        signatarios: [{ nome, email: email || undefined, documento: documento || undefined }],
        validadeDias: Number(validadeDias) || 15,
        mostrarSignatarios,
      });
      if ('erro' in r) setErro(r.erro);
      else setLinks(r.links);
    });
  }

  return (
    <div className="flex flex-col gap-3 px-4 py-3 text-sm">
      <p className="text-xs text-texto-suave">
        Gera um link único para o signatário abrir no navegador, ler o PDF e assinar sem depender de serviço de fora.
        Quando todos assinam, o SciAdv gera o PDF final com a folha de assinaturas e o código público de validação.
      </p>
      {links ? (
        <div role="status" className="flex flex-col gap-2 rounded-md border border-ok bg-fundo p-3">
          <p className="font-medium text-ok">Link de assinatura gerado (aparece uma única vez — copie e envie agora):</p>
          <ul className="flex flex-col gap-2">
            {links.map((l) => (
              <li key={l.token} className="flex flex-col gap-1">
                <span className="text-xs font-medium">{l.nome}</span>
                <code className="break-all rounded border border-borda bg-superficie px-2 py-1 font-mono text-xs">{`/assinar/${l.token}`}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <form onSubmit={enviar} className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={rotuloCampo} htmlFor="sciadv-ass-nome">Nome do signatário *</label>
            <input id="sciadv-ass-nome" required minLength={3} maxLength={200} value={nome} onChange={(e) => setNome(e.target.value)} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="sciadv-ass-doc">CPF ou CNPJ para conferir no ato (opcional)</label>
            <input id="sciadv-ass-doc" value={documento} onChange={(e) => setDocumento(e.target.value)} placeholder="000.000.000-00" className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="sciadv-ass-email">E-mail (opcional)</label>
            <input id="sciadv-ass-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="sciadv-ass-dias">Validade do link (dias)</label>
            <input id="sciadv-ass-dias" type="number" min={1} max={90} value={validadeDias} onChange={(e) => setValidadeDias(e.target.value)} className={campo} />
          </div>
          <label className="flex items-center gap-2 text-xs sm:col-span-2">
            <input type="checkbox" checked={mostrarSignatarios} onChange={(e) => setMostrarSignatarios(e.target.checked)} />
            <span>Mostrar o nome dos signatários na página pública de validação</span>
          </label>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button type="submit" disabled={ocupado} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-50">
              {ocupado ? 'Gerando link…' : 'Gerar link de assinatura'}
            </button>
            {erro && <p role="alert" className="text-xs text-critico">{erro}</p>}
          </div>
        </form>
      )}
    </div>
  );
}
