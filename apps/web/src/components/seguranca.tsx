'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { confirmar2fa, desligar2fa, preparar2fa, sairPorInatividade } from '@/app/acoes';
import { campo, FormAcao, rotuloCampo } from '@/components/formularios';

/** Ligar a verificação em duas etapas: QR code para o aplicativo e confirmação com o primeiro código. */
export function DoisFatores({ ativo }: { ativo: boolean }) {
  const [chave, setChave] = useState<{ segredo: string; svg: string } | null>(null);
  const [erro, setErro] = useState('');
  const [gerando, iniciar] = useTransition();

  if (ativo) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm"><span className="font-medium text-ok">Ligada.</span> O login pede a senha e o código do aplicativo autenticador.</p>
        <details>
          <summary className="cursor-pointer text-xs text-destaque">Desligar</summary>
          <div className="mt-2 max-w-xs">
            <FormAcao acao={desligar2fa} rotulo="Desligar" variante="perigo">
              <input name="codigo" inputMode="numeric" required placeholder="Código atual do aplicativo" className={campo} aria-label="Código atual do aplicativo" />
            </FormAcao>
          </div>
        </details>
      </div>
    );
  }

  const gerar = () => iniciar(async () => {
    setErro('');
    const r = await preparar2fa();
    if ('erro' in r) return setErro(r.erro);
    const svg = await QRCode.toString(r.url, { type: 'svg', margin: 1, width: 192, color: { dark: '#000000', light: '#ffffff' } });
    setChave({ segredo: r.segredo, svg });
  });

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-texto-suave">
        Além da senha, o login passa a pedir um código de 6 números que muda a cada 30 segundos no celular
        (Google Authenticator, Microsoft Authenticator, Authy ou similar). Quem descobrir a senha não entra sem o celular.
      </p>
      {!chave ? (
        <div>
          <button type="button" onClick={gerar} disabled={gerando}
                  className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
            {gerando ? 'Gerando…' : 'Ligar verificação em duas etapas'}
          </button>
          {erro && <p role="alert" className="mt-2 text-sm text-critico">{erro}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="QR code para o aplicativo autenticador" width={192} height={192} className="rounded-md bg-white p-1"
               src={`data:image/svg+xml;utf8,${encodeURIComponent(chave.svg)}`} />
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm">1. No aplicativo, toque em <b>+</b> e escaneie o código.</p>
            <p className="text-xs text-texto-suave">Sem câmera? Digite a chave: <span className="break-all font-mono">{chave.segredo.match(/.{1,4}/g)?.join(' ')}</span></p>
            <p className="text-sm">2. Digite o código que aparece no aplicativo:</p>
            <FormAcao acao={confirmar2fa} rotulo="Confirmar e ligar" className="flex flex-col gap-2">
              <label className={rotuloCampo} htmlFor="c2fa">Código de 6 números</label>
              <input id="c2fa" name="codigo" inputMode="numeric" autoComplete="one-time-code" required maxLength={7} placeholder="000000"
                     className={`${campo} max-w-40 text-center font-mono tracking-[0.3em]`} />
            </FormAcao>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Bloqueio por inatividade (backlog 18): sem mexer no mouse ou teclado pelo tempo da política,
 * a sessão deste computador é encerrada. Um aviso aparece 1 minuto antes.
 */
export function Inatividade({ minutos }: { minutos: number | null }) {
  const [aviso, setAviso] = useState(false);
  const ultimo = useRef(0);
  useEffect(() => {
    if (!minutos) return;
    ultimo.current = Date.now();
    const mexeu = () => { ultimo.current = Date.now(); setAviso(false); };
    const eventos = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'] as const;
    eventos.forEach((e) => window.addEventListener(e, mexeu, { passive: true }));
    const t = setInterval(() => {
      const parado = Date.now() - ultimo.current;
      if (parado >= minutos * 60_000) void sairPorInatividade();
      else setAviso(parado >= minutos * 60_000 - 60_000);
    }, 5_000);
    return () => { clearInterval(t); eventos.forEach((e) => window.removeEventListener(e, mexeu)); };
  }, [minutos]);
  if (!aviso) return null;
  return (
    <div role="alert" className="fixed inset-x-0 bottom-4 z-50 mx-auto w-fit rounded-lg border border-atencao bg-superficie px-4 py-3 text-sm shadow-lg">
      Sem atividade há um tempo: a sessão será encerrada em menos de 1 minuto. Mexa o mouse para continuar.
    </div>
  );
}

/** Senha vencida ou 2FA obrigatório ainda não ligado: leva para "Minha segurança" até resolver. */
/** Termos de uso da versão atual ainda não aceitos (backlog 207): leva para /termos. */
export function ExigirTermos({ pendente }: { pendente: boolean }) {
  const caminho = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (pendente && !caminho.startsWith('/termos') && !caminho.startsWith('/seguranca')) router.replace('/termos');
  }, [pendente, caminho, router]);
  return null;
}

export function ExigirSeguranca({ pendente }: { pendente: boolean }) {
  const caminho = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (pendente && !caminho.startsWith('/seguranca')) router.replace('/seguranca');
  }, [pendente, caminho, router]);
  return null;
}
