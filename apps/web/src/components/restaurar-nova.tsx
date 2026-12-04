'use client';

import { useEffect, useRef, useState } from 'react';
import { buscarCopiasNovas, situacaoTrazerNova, trazerCopiaNova } from '@/app/acoes';
import { campo, rotuloCampo } from '@/lib/estilos';

type Copia = { nome: string; tamanho: number; em: string };
type Situacao = Awaited<ReturnType<typeof situacaoTrazerNova>>;

const mb = (n: number) => `${(n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
const quando = (nome: string) => {
  const m = /sciadv-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})/.exec(nome);
  return m ? `${m[3]}/${m[2]}/${m[1]} às ${m[4]}:${m[5]}` : nome;
};

/**
 * Computador novo (backlog 203): antes de criar o escritório, trazer a cópia externa do servidor
 * antigo. Depois de baixar, o SciAdv termina a restauração ao ser aberto de novo.
 */
export function RestaurarCopiaNova() {
  const form = useRef<HTMLFormElement>(null);
  const [tipo, setTipo] = useState<'pasta' | 's3'>('pasta');
  const [copias, setCopias] = useState<Copia[] | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [situacao, setSituacao] = useState<Situacao>(null);
  const [acompanhar, setAcompanhar] = useState(false);

  useEffect(() => {
    if (!acompanhar) return;
    const t = setInterval(async () => {
      const s = await situacaoTrazerNova();
      setSituacao(s);
      if (s?.concluidoEm) setAcompanhar(false);
    }, 1500);
    return () => clearInterval(t);
  }, [acompanhar]);

  async function procurar() {
    if (!form.current?.reportValidity()) return;
    setOcupado(true); setErro(''); setCopias(null);
    const r = await buscarCopiasNovas(new FormData(form.current));
    setOcupado(false);
    if (r.erro) setErro(r.erro);
    else setCopias(r.copias ?? []);
  }

  async function trazer() {
    if (!form.current?.reportValidity()) return;
    setOcupado(true); setErro('');
    const r = await trazerCopiaNova(new FormData(form.current));
    setOcupado(false);
    if (r.erro) setErro(r.erro);
    else { setSituacao({ etapa: 'Começando…', ok: null, erro: null, documentos: null, concluidoEm: null }); setAcompanhar(true); }
  }

  if (situacao) {
    return (
      <div role="status" className="flex flex-col gap-2 text-sm">
        <p className="font-medium">{situacao.etapa}</p>
        {situacao.ok === true && (
          <p className="text-ok">
            Banco e {situacao.documentos ?? 0} documento(s) baixados. Feche o SciAdv e abra de novo: a restauração termina na abertura
            e todos entram com as senhas de antes.
          </p>
        )}
        {situacao.ok === false && <p className="text-critico">{situacao.erro}</p>}
        {situacao.ok === false && <button type="button" onClick={() => setSituacao(null)} className="self-start text-destaque hover:underline">Tentar de novo</button>}
      </div>
    );
  }

  return (
    <form ref={form} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3 text-sm">
      <p className="text-texto-suave">
        Para trocar de computador ou recuperar o servidor: traga a cópia externa do backup. Precisa do lugar onde ela está e da senha da cópia.
      </p>
      <fieldset className="flex gap-4">
        <legend className={rotuloCampo}>Onde está a cópia</legend>
        <label className="flex items-center gap-1"><input type="radio" name="tipo" value="pasta" checked={tipo === 'pasta'} onChange={() => setTipo('pasta')} /> Pasta ou disco de rede</label>
        <label className="flex items-center gap-1"><input type="radio" name="tipo" value="s3" checked={tipo === 's3'} onChange={() => setTipo('s3')} /> S3</label>
      </fieldset>
      {tipo === 'pasta' ? (
        <div>
          <label className={rotuloCampo} htmlFor="rn-pasta">Pasta</label>
          <input id="rn-pasta" name="pasta" required placeholder="\\servidor\copias\sciadv ou E:\SciAdv-copias" className={campo} />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={rotuloCampo} htmlFor="rn-end">Endereço (https)</label><input id="rn-end" name="endpoint" required className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="rn-reg">Região</label><input id="rn-reg" name="regiao" required className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="rn-bucket">Bucket</label><input id="rn-bucket" name="bucket" required className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="rn-pref">Prefixo (opcional)</label><input id="rn-pref" name="prefixo" className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="rn-chave">Chave de acesso</label><input id="rn-chave" name="chaveAcesso" required autoComplete="off" className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="rn-seg">Segredo</label><input id="rn-seg" name="segredo" type="password" required autoComplete="off" className={campo} /></div>
        </div>
      )}
      <div>
        <label className={rotuloCampo} htmlFor="rn-senha">Senha da cópia</label>
        <input id="rn-senha" name="senha" type="password" required autoComplete="off" className={campo} />
      </div>
      {copias === null ? (
        <button type="button" onClick={procurar} disabled={ocupado} className="self-start rounded-md border border-borda px-4 py-2 hover:bg-fundo disabled:opacity-50">
          {ocupado ? 'Procurando…' : 'Procurar as cópias'}
        </button>
      ) : copias.length === 0 ? (
        <p>Nenhuma cópia do banco nesse lugar.</p>
      ) : (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className={rotuloCampo}>Cópia a trazer</legend>
            {copias.map((c, i) => (
              <label key={c.nome} className="flex items-center gap-2">
                <input type="radio" name="nome" value={c.nome} defaultChecked={i === 0} required />
                {quando(c.nome)} <span className="text-texto-suave">· {mb(c.tamanho)}{i === 0 ? ' · a mais recente' : ''}</span>
              </label>
            ))}
          </fieldset>
          <div>
            <label className={rotuloCampo} htmlFor="rn-conf">Digite RESTAURAR para confirmar</label>
            <input id="rn-conf" name="confirmacao" required autoComplete="off" className={campo} />
          </div>
          <button type="button" onClick={trazer} disabled={ocupado} className="self-start rounded-md bg-destaque px-4 py-2 font-medium text-superficie disabled:opacity-50">
            {ocupado ? 'Começando…' : 'Trazer esta cópia'}
          </button>
        </>
      )}
      {erro && <p role="alert" className="text-critico">{erro}</p>}
    </form>
  );
}
