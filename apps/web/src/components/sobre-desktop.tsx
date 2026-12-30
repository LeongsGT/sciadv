'use client';

import { useEffect, useState, useSyncExternalStore, useTransition } from 'react';

/** O que o app de desktop expõe à janela (preload-app.cjs). Ausente no navegador comum. */
interface Desktop {
  info(): Promise<{
    versao: string; modo: string; pastaDados: string; pastaLogs: string; pastaBackups: string;
    atualizacao: { estado: string; mensagem: string; versaoNova?: string };
  }>;
  abrirPasta(qual: 'dados' | 'logs' | 'backups'): Promise<void>;
  verificarAtualizacao(): Promise<{ estado: string; mensagem: string; versaoNova?: string }>;
  instalarAtualizacao(): Promise<void>;
  gerarPacoteSuporte(): Promise<{ caminho?: string; erro?: string }>;
  salvarChaveRecuperacao(): Promise<{ caminho?: string; cancelado?: boolean; erro?: string }>;
  importarChaveRecuperacao(): Promise<{ ok?: boolean; cancelado?: boolean; erro?: string }>;
  /** Versões a partir da 0.9.3: abre a recuperação do acesso do sócio (só no computador servidor). */
  recuperarAcesso?(): Promise<void>;
}
declare global {
  interface Window { sciadvDesktop?: Desktop }
}

const botao = 'rounded-md border border-borda px-3 py-1.5 text-sm hover:bg-fundo disabled:opacity-50';

export function SobreDesktop({ socio }: { socio: boolean }) {
  // undefined no servidor; null no navegador comum; o objeto dentro do app de desktop.
  const d = useSyncExternalStore(() => () => {}, () => window.sciadvDesktop ?? null, () => undefined);
  const [info, setInfo] = useState<Awaited<ReturnType<Desktop['info']>> | null>(null);
  const [msg, setMsg] = useState('');
  const [pendente, iniciar] = useTransition();

  useEffect(() => {
    d?.info().then(setInfo).catch(() => setInfo(null));
  }, [d]);

  if (d === undefined) return null;
  if (d === null) {
    return (
      <p className="text-sm text-texto-suave">
        Você está usando o SciAdv pelo navegador. Pastas, atualização e pacote de suporte ficam no app instalado no computador servidor.
      </p>
    );
  }
  const executar = (fn: () => Promise<string>) => iniciar(async () => {
    try { setMsg(await fn()); } catch (e) { setMsg((e as Error).message); }
  });

  return (
    <div className="flex flex-col gap-4 text-sm">
      {info && (
        <dl className="grid grid-cols-[150px_1fr] gap-y-1">
          <dt className="text-texto-suave">Pasta de dados</dt><dd className="break-all font-mono text-xs">{info.pastaDados}</dd>
          <dt className="text-texto-suave">Registros</dt><dd className="break-all font-mono text-xs">{info.pastaLogs}</dd>
          <dt className="text-texto-suave">Backups</dt><dd className="break-all font-mono text-xs">{info.pastaBackups}</dd>
          <dt className="text-texto-suave">Atualização</dt><dd>{info.atualizacao.mensagem}</dd>
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={botao} onClick={() => void d.abrirPasta('dados')}>Abrir pasta de dados</button>
        <button type="button" className={botao} onClick={() => void d.abrirPasta('logs')}>Abrir registros</button>
        <button type="button" className={botao} onClick={() => void d.abrirPasta('backups')}>Abrir backups</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={pendente} className={botao} onClick={() => executar(async () => {
          const r = await d.verificarAtualizacao();
          setInfo((i) => (i ? { ...i, atualizacao: r } : i));
          return r.mensagem;
        })}>Verificar atualizações</button>
        {info?.atualizacao.estado === 'baixada' && (
          <button type="button" className="rounded-md bg-destaque px-3 py-1.5 text-sm font-medium text-superficie" onClick={() => void d.instalarAtualizacao()}>
            Reiniciar e atualizar para {info.atualizacao.versaoNova}
          </button>
        )}
        <button type="button" disabled={pendente} className={botao} onClick={() => executar(async () => {
          const r = await d.gerarPacoteSuporte();
          return r.erro ?? `Pacote salvo em ${r.caminho}. Envie esse arquivo para o suporte.`;
        })}>Gerar pacote para o suporte</button>
      </div>
      {socio && (
        <div className="rounded-md border border-borda bg-fundo p-3">
          <p className="font-medium">Chave dos anexos</p>
          <p className="mt-1 text-xs text-texto-suave">
            Os documentos anexados ficam cifrados neste computador. Guarde uma cópia da chave fora dele (pen drive, cofre de senhas):
            sem ela, um backup restaurado em outro computador não abre os anexos.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={pendente} className={botao} onClick={() => executar(async () => {
              const r = await d.salvarChaveRecuperacao();
              return r.cancelado ? '' : r.erro ?? `Chave salva em ${r.caminho}. Guarde em lugar seguro.`;
            })}>Salvar chave de recuperação</button>
            <button type="button" disabled={pendente} className={botao} onClick={() => executar(async () => {
              const r = await d.importarChaveRecuperacao();
              return r.cancelado ? '' : r.erro ?? 'Chave importada. O SciAdv vai reiniciar.';
            })}>Importar chave de outro computador</button>
          </div>
        </div>
      )}
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </div>
  );
}

/**
 * "Esqueci a senha" na tela de entrada. Dentro do app de desktop, abre a recuperação do acesso do
 * sócio; no navegador (outro computador da rede), diz onde ela fica.
 */
export function EsqueciSenha() {
  const d = useSyncExternalStore(() => () => {}, () => window.sciadvDesktop ?? null, () => undefined);
  const [ajuda, setAjuda] = useState(false);
  if (d === undefined) return null;
  if (d?.recuperarAcesso) {
    return (
      <button type="button" onClick={() => void d.recuperarAcesso!()} className="text-destaque hover:underline">
        Esqueci a senha
      </button>
    );
  }
  return (
    <span className="flex flex-col items-center gap-1">
      <button type="button" onClick={() => setAjuda((v) => !v)} className="text-destaque hover:underline">Esqueci a senha</button>
      {ajuda && (
        <span className="max-w-xs text-center text-xs text-texto-suave">
          Peça ao sócio administrador para redefinir a sua senha em Configurações. Se for o sócio, abra o SciAdv no
          computador servidor, clique com o botão direito no ícone dele perto do relógio e escolha &quot;Recuperar o acesso do sócio&quot;.
        </span>
      )}
    </span>
  );
}
