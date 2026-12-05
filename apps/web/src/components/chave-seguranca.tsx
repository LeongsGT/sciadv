'use client';

import { useState } from 'react';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { cadastrarChave, opcoesCadastroChave } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

/** Cadastro de chave de segurança (FIDO2/passkey) em Minha segurança (backlog 139). */
export function CadastrarChave() {
  const [nome, setNome] = useState('');
  const [msg, setMsg] = useState<{ ok?: string; erro?: string }>({});
  const [ocupado, setOcupado] = useState(false);

  async function cadastrar() {
    setMsg({});
    if (!browserSupportsWebAuthn() || !window.isSecureContext) {
      return setMsg({ erro: 'Este navegador ou este endereço não permitem chave de segurança. Use o app do SciAdv, localhost ou o domínio do escritório com https.' });
    }
    setOcupado(true);
    try {
      const o = await opcoesCadastroChave();
      if (!o.opcoes) return setMsg({ erro: o.erro });
      const resposta = await startRegistration({ optionsJSON: o.opcoes as Parameters<typeof startRegistration>[0]['optionsJSON'] });
      setMsg(await cadastrarChave(resposta, nome || 'Chave de segurança'));
      setNome('');
    } catch (e) {
      setMsg({ erro: (e as Error).name === 'NotAllowedError' ? 'Cadastro cancelado ou tempo esgotado.' : `A chave não foi cadastrada: ${(e as Error).message}` });
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[min(12rem,100%)] flex-1">
          <label className={rotuloCampo} htmlFor="nome-chave">Nome da chave (para você reconhecer)</label>
          <input id="nome-chave" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={60} placeholder="Ex.: YubiKey azul, celular" className={campo} />
        </div>
        <button type="button" onClick={cadastrar} disabled={ocupado} className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm font-medium hover:bg-fundo disabled:opacity-60">
          {ocupado ? 'Aguardando a chave…' : 'Cadastrar chave'}
        </button>
      </div>
      {msg.ok && <p role="status" className="text-sm text-ok">{msg.ok}</p>}
      {msg.erro && <p role="alert" className="text-sm text-critico">{msg.erro}</p>}
    </div>
  );
}
