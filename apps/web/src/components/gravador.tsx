'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { gravarAtendimento } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

type Reconhecimento = {
  lang: string; continuous: boolean; interimResults: boolean; start: () => void; stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
};

/**
 * Gravação do atendimento com consentimento (backlog 190). Grava o áudio no navegador; onde o
 * navegador oferece reconhecimento de voz (Chrome e Edge), a transcrição aparece enquanto grava,
 * e sempre dá para corrigir ou digitar. O reconhecimento do navegador manda o áudio ao serviço de
 * voz do fabricante (Google ou Microsoft): por isso fica desligado até a pessoa ligar.
 */
export function Gravador({ pessoaId, processos }: { pessoaId: string; processos: { id: string; numero: string }[] }) {
  const [estado, enviar, enviando] = useActionState(gravarAtendimento, null);
  const [gravando, setGravando] = useState(false);
  const [audio, setAudio] = useState<Blob | null>(null);
  const [transcricao, setTranscricao] = useState('');
  const [usarVoz, setUsarVoz] = useState(false);
  const [vozDisponivel, setVozDisponivel] = useState(false);
  const gravador = useRef<MediaRecorder | null>(null);
  const voz = useRef<Reconhecimento | null>(null);
  const pedacos = useRef<Blob[]>([]);

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    const disponivel = Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition);
    // Só no navegador: no servidor não há reconhecimento de voz.
    queueMicrotask(() => setVozDisponivel(disponivel));
  }, []);

  async function iniciar() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
    if (!stream) return alertar('O navegador não deixou usar o microfone.');
    pedacos.current = [];
    const r = new MediaRecorder(stream);
    r.ondataavailable = (e) => { if (e.data.size) pedacos.current.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setAudio(new Blob(pedacos.current, { type: r.mimeType || 'audio/webm' }));
    };
    r.start(1000);
    gravador.current = r;
    setGravando(true);
    if (usarVoz) {
      const w = window as unknown as { SpeechRecognition?: new () => Reconhecimento; webkitSpeechRecognition?: new () => Reconhecimento };
      const Classe = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (Classe) {
        const rec = new Classe();
        rec.lang = 'pt-BR';
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = (e) => {
          let novo = '';
          for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i]!.isFinal) novo += `${e.results[i]![0].transcript.trim()} `;
          if (novo) setTranscricao((t) => `${t}${novo}`);
        };
        rec.onend = () => { if (gravador.current?.state === 'recording') rec.start(); };
        rec.onerror = () => undefined;
        rec.start();
        voz.current = rec;
      }
    }
  }

  function parar() {
    voz.current?.stop();
    voz.current = null;
    gravador.current?.stop();
    setGravando(false);
  }

  function alertar(m: string) {
    window.alert(m);
  }

  function salvar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    if (audio) fd.set('audio', new File([audio], `atendimento-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`, { type: audio.type }));
    startTransition(() => enviar(fd));
  }

  return (
    <form onSubmit={salvar} className="flex flex-col gap-3 text-sm">
      <input type="hidden" name="pessoaId" value={pessoaId} />
      <label className="flex items-start gap-2 rounded-md bg-atencao-fundo px-3 py-2 text-atencao">
        <input type="checkbox" name="consentimento" required className="mt-1" />
        <span>O cliente concordou com a gravação (pergunte e deixe a resposta gravada no início).</span>
      </label>
      <div className="grid gap-2 sm:grid-cols-3">
        <div><label className={rotuloCampo} htmlFor="gv-como">Como concordou</label>
          <select id="gv-como" name="comoConsentiu" className={campo}><option value="verbal_gravado">Falou, no início da gravação</option><option value="por_escrito">Por escrito</option><option value="mensagem">Por mensagem</option></select></div>
        <div><label className={rotuloCampo} htmlFor="gv-canal">Canal</label>
          <select id="gv-canal" name="canal" className={campo}><option value="presencial">Presencial</option><option value="videochamada">Videochamada</option><option value="telefone">Telefone</option></select></div>
        <div><label className={rotuloCampo} htmlFor="gv-proc">Processo</label>
          <select id="gv-proc" name="processoId" defaultValue="" className={campo}><option value="">Nenhum</option>{processos.map((p) => <option key={p.id} value={p.id}>{p.numero}</option>)}</select></div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!gravando
          ? <button type="button" onClick={() => void iniciar()} className="rounded-md bg-critico px-3 py-2 font-medium text-superficie">● Gravar</button>
          : <button type="button" onClick={parar} className="rounded-md border border-borda px-3 py-2 font-medium">■ Parar</button>}
        {gravando && <span role="status" className="text-critico">Gravando…</span>}
        {audio && !gravando && <audio controls src={URL.createObjectURL(audio)} className="h-9" />}
        {vozDisponivel && (
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={usarVoz} onChange={(e) => setUsarVoz(e.target.checked)} disabled={gravando} />
            Transcrever enquanto grava (o navegador envia o áudio ao serviço de voz dele)
          </label>
        )}
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="gv-transc">Transcrição (corrija ou digite)</label>
        <textarea id="gv-transc" name="transcricao" rows={5} value={transcricao} onChange={(e) => setTranscricao(e.target.value)} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="gv-resumo">Resumo do atendimento *</label>
        <textarea id="gv-resumo" name="resumo" required rows={2} className={campo} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={enviando || gravando} className="rounded-md bg-destaque px-3 py-2 font-medium text-superficie disabled:opacity-50">{enviando ? 'Salvando…' : 'Salvar atendimento'}</button>
        {estado?.erro && <p role="alert" className="text-critico">{estado.erro}</p>}
        {estado?.ok && <p role="status" className="text-ok">{estado.ok}</p>}
      </div>
    </form>
  );
}
