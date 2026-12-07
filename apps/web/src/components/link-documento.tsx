'use client';

import { useState, useTransition } from 'react';
import { criarLinkDocumentoAcao, revogarLinkDocumentoAcao } from '@/app/acoes';
import { FormAcao } from '@/components/formularios';
import { campo, rotuloCampo } from '@/lib/estilos';

interface LinkItem {
  id: string;
  destinatario: string | null;
  exige_senha: boolean;
  expira_em: string;
  revogado_em: string | null;
  acessos: number;
  ultimo_acesso_em: string | null;
  valido: boolean;
}

/** Cria e gerencia links de documento com prazo e senha (backlog 434). */
export function LinkDocumento({ documentoId, links }: { documentoId: string; links: LinkItem[] }) {
  const [destinatario, setDestinatario] = useState('');
  const [validadeDias, setValidadeDias] = useState('7');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [novoToken, setNovoToken] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro('');
    iniciar(async () => {
      const r = await criarLinkDocumentoAcao(documentoId, {
        destinatario: destinatario || undefined,
        validadeDias: Number(validadeDias) || 7,
        senha: senha || undefined,
      });
      if ('erro' in r) setErro(r.erro);
      else {
        setNovoToken(r.token);
        setSenha('');
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 px-4 py-3 text-sm">
      <p className="text-xs text-texto-suave">
        Gere um link com prazo e senha opcional para enviar este arquivo a quem não tem conta no SciAdv. Toda abertura fica registrada.
      </p>
      {novoToken && (
        <div role="status" className="rounded-md border border-ok bg-fundo p-3">
          <p className="font-medium text-ok">Link criado (aparece uma única vez — copie agora):</p>
          <code className="mt-1 block break-all rounded border border-borda bg-superficie px-2 py-1 font-mono text-xs">{`/doc-link/${novoToken}`}</code>
        </div>
      )}
      <form onSubmit={enviar} className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className={rotuloCampo} htmlFor="dl-dest">Para quem (opcional)</label>
          <input id="dl-dest" value={destinatario} onChange={(e) => setDestinatario(e.target.value)} maxLength={200} placeholder="Perito, cliente, contador…" className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="dl-dias">Validade (dias)</label>
          <input id="dl-dias" type="number" min={1} max={90} value={validadeDias} onChange={(e) => setValidadeDias(e.target.value)} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="dl-pass">Senha (opcional, mín. 4)</label>
          <input id="dl-pass" type="text" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Sem senha" className={campo} />
        </div>
        <div className="flex items-center gap-3 sm:col-span-3">
          <button type="submit" disabled={ocupado} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo disabled:opacity-50">
            {ocupado ? 'Gerando…' : 'Gerar link compartilhável'}
          </button>
          {erro && <p role="alert" className="text-xs text-critico">{erro}</p>}
        </div>
      </form>
      {links.length > 0 && (
        <ul className="divide-y divide-borda rounded-md border border-borda text-xs">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div>
                <p className="font-medium">
                  {l.destinatario ?? 'Link avulso'} {l.exige_senha ? '· com senha' : '· sem senha'} · {l.acessos} {l.acessos === 1 ? 'abertura' : 'aberturas'}
                </p>
                <p className="text-texto-suave">
                  {l.revogado_em ? 'Revogado' : l.valido ? `Válido até ${l.expira_em.slice(0, 10).split('-').reverse().join('/')}` : 'Vencido'}
                </p>
              </div>
              {l.valido && (
                <FormAcao acao={revogarLinkDocumentoAcao} rotulo="Revogar" pendente="Revogando…" variante="perigo">
                  <input type="hidden" name="id" value={l.id} />
                </FormAcao>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
