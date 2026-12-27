'use client';

import { useActionState, useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import { simularPrazo, type Estado } from '@/app/acoes';
import type { CalculoPrazo, TipoPrazo, Usuario } from '@/lib/api';

type Acao = (estado: Estado, fd: FormData) => Promise<Estado>;

import { botaoPerigo, botaoPrimario, botaoSecundario, campo, rotuloCampo } from '@/lib/estilos';

export { botaoPerigo, botaoPrimario, botaoSecundario, campo, rotuloCampo };

export function BotaoEnviar({ rotulo, pendente = 'Salvando…', variante = 'primario', ocupado }: {
  rotulo: string; pendente?: string; variante?: 'primario' | 'secundario' | 'perigo';
  /** Estado de envio vindo de fora (formulários com onSubmit); sem ele, usa o do <form action>. */
  ocupado?: boolean;
}) {
  const status = useFormStatus();
  const pending = ocupado ?? status.pending;
  const classe = variante === 'primario' ? botaoPrimario : variante === 'perigo' ? botaoPerigo : botaoSecundario;
  return (
    <button type="submit" disabled={pending} className={classe}>
      {pending ? pendente : rotulo}
    </button>
  );
}

export function Mensagem({ estado }: { estado: Estado }) {
  if (!estado?.erro && !estado?.ok) return null;
  return (
    <p role={estado.erro ? 'alert' : 'status'} className={`text-sm ${estado.erro ? 'text-critico' : 'text-ok'}`}>
      {estado.erro ?? estado.ok}
    </p>
  );
}

/**
 * Envio de formulário para uma Server Action SEM o reset automático do React 19.
 * Com <form action>, o React limpa os campos não controlados ao fim de toda ação, inclusive
 * quando a API recusa (CPF inválido, data errada...), e a pessoa perde o que digitou.
 * Aqui o formulário só é limpo quando a ação deu certo e "limpar" foi pedido.
 */
const RITO_PRAZO: Record<string, string> = {
  juizado_especial: 'Juizado Especial', juizado_fazenda: 'Juizado da Fazenda / Federal', trabalhista: 'Trabalhista', penal: 'Penal',
};

export function useEnvio(acao: Acao, { limpar = false, aoSalvar }: { limpar?: boolean; aoSalvar?: () => void } = {}) {
  const ref = useRef<HTMLFormElement>(null);
  const [estado, despachar, ocupado] = useActionState(async (e: Estado, fd: FormData) => {
    const r = await acao(e, fd);
    if (r?.ok) {
      if (limpar) ref.current?.reset();
      aoSalvar?.();
    }
    return r;
  }, null);
  const [, iniciar] = useTransition();
  const aoEnviar = (ev: React.FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget, (ev.nativeEvent as SubmitEvent).submitter);
    iniciar(() => despachar(fd));
  };
  return { ref, estado, ocupado, aoEnviar };
}

/**
 * Formulário ligado a uma Server Action, com estado de envio, mensagem de retorno e
 * rascunho automático opcional no navegador (backlog 459: formulário interrompido volta do jeito que estava).
 */
export function FormAcao({ acao, children, rotulo, pendente, variante, className = 'flex flex-col gap-3', limparAoSalvar = false, rascunho }: {
  acao: Acao; children: React.ReactNode; rotulo: string; pendente?: string;
  variante?: 'primario' | 'secundario' | 'perigo'; className?: string; limparAoSalvar?: boolean;
  rascunho?: string;
}) {
  const chaveRascunho = rascunho ? `sciadv_rascunho:${rascunho}` : null;
  const temRascunho = useSyncExternalStore(
    (avisar) => {
      if (!chaveRascunho) return () => {};
      window.addEventListener('sciadv-rascunho', avisar);
      return () => window.removeEventListener('sciadv-rascunho', avisar);
    },
    () => {
      if (!chaveRascunho) return false;
      try { return Boolean(localStorage.getItem(chaveRascunho)); } catch { return false; }
    },
    () => false,
  );

  const limparRascunho = () => {
    if (!chaveRascunho) return;
    try { localStorage.removeItem(chaveRascunho); } catch { /* sem armazenamento */ }
    window.dispatchEvent(new Event('sciadv-rascunho'));
  };

  const { ref, estado, ocupado, aoEnviar } = useEnvio(acao, {
    limpar: limparAoSalvar,
    aoSalvar: limparRascunho,
  });

  // Restaura campos salvos anteriormente ao reabrir o formulário interrompido (sem setState em efeito).
  useEffect(() => {
    if (!chaveRascunho || !ref.current) return;
    try {
      const bruto = localStorage.getItem(chaveRascunho);
      if (!bruto) return;
      const mapa = JSON.parse(bruto) as Record<string, string>;
      for (const el of Array.from(ref.current.elements)) {
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) continue;
        if (!el.name || el.type === 'password' || el.type === 'file' || el.type === 'hidden') continue;
        if (el.name in mapa && mapa[el.name] !== el.value) {
          if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
            el.checked = mapa[el.name] === '1';
          } else {
            el.value = mapa[el.name]!;
          }
        }
      }
    } catch { /* rascunho inválido ignorado */ }
  }, [chaveRascunho, ref]);

  const gravarRascunho = () => {
    if (!chaveRascunho || !ref.current) return;
    try {
      const mapa: Record<string, string> = {};
      for (const el of Array.from(ref.current.elements)) {
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) continue;
        if (!el.name || el.type === 'password' || el.type === 'file' || el.type === 'hidden') continue;
        if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
          mapa[el.name] = el.checked ? '1' : '0';
        } else if (el.value) {
          mapa[el.name] = el.value;
        }
      }
      if (Object.keys(mapa).length > 0) {
        localStorage.setItem(chaveRascunho, JSON.stringify(mapa));
      } else {
        localStorage.removeItem(chaveRascunho);
      }
      window.dispatchEvent(new Event('sciadv-rascunho'));
    } catch { /* sem armazenamento */ }
  };

  return (
    <form ref={ref} onSubmit={aoEnviar} onInput={chaveRascunho ? gravarRascunho : undefined} className={className}>
      {temRascunho && (
        <div role="status" className="flex items-center justify-between gap-2 rounded-md border border-borda bg-fundo px-3 py-1.5 text-xs text-texto-suave">
          <span>Rascunho salvo automaticamente neste computador.</span>
          <button
            type="button"
            onClick={() => { ref.current?.reset(); limparRascunho(); }}
            className="text-destaque hover:underline"
          >
            Descartar rascunho
          </button>
        </div>
      )}
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <BotaoEnviar rotulo={rotulo} pendente={pendente} variante={variante} ocupado={ocupado} />
        <Mensagem estado={estado} />
      </div>
    </form>
  );
}

/** Select que salva sozinho ao mudar (status, responsável...). */
export function SelectSalva({ acao, id, nome, valor, opcoes, rotulo, vazio }: {
  acao: Acao; id: string; nome: string; valor: string | null; rotulo: string;
  opcoes: { valor: string; rotulo: string }[]; vazio?: string;
}) {
  const [estado, formAcao] = useActionState(acao, null);
  const [pendente, iniciar] = useTransition();
  return (
    // max-w-full e min-w-0: sem eles a caixa fica da largura do nome mais comprido da lista, e no
    // celular com letra grande passa da tela (achado pelo teste de celular, com 200% de letra).
    <form action={formAcao} className="flex min-w-0 max-w-full flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <label className="sr-only" htmlFor={`${nome}-${id}`}>{rotulo}</label>
      <select
        id={`${nome}-${id}`}
        name={nome}
        defaultValue={valor ?? ''}
        disabled={pendente}
        onChange={(e) => {
          const fd = new FormData(e.currentTarget.form!);
          iniciar(() => formAcao(fd));
        }}
        className="w-full min-w-0 max-w-full truncate rounded-md border border-borda bg-superficie px-2 py-1 text-xs outline-none focus:border-destaque"
      >
        {vazio !== undefined && <option value="">{vazio}</option>}
        {opcoes.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
      </select>
      {estado?.erro && <span role="alert" className="text-xs text-critico">{estado.erro}</span>}
    </form>
  );
}

const nomeMarco: Record<string, string> = { minuta: 'Minuta', revisao: 'Revisão', protocolo: 'Protocolo' };
const br = (d: string) => d.split('-').reverse().join('/');
const motivo: Record<string, string> = { fim_de_semana: 'fim de semana', dia_nao_util: 'feriado', suspensao_prazos: 'suspensão' };

/** Agrupa dias excluídos do mesmo evento em intervalos: "Recesso forense: 20/12/2026 a 20/01/2027". */
export function intervalosExcluidos(dias: CalculoPrazo['diasExcluidos']): string[] {
  const grupos: { rotulo: string; de: string; ate: string }[] = [];
  for (const d of dias) {
    if (d.motivo === 'fim_de_semana') continue;
    const rotulo = (d.descricao ?? motivo[d.motivo] ?? d.motivo).replace(/: suspensão de prazos$/, '');
    const ultimo = grupos.at(-1);
    if (ultimo && ultimo.rotulo === rotulo) ultimo.ate = d.data;
    else grupos.push({ rotulo, de: d.data, ate: d.data });
  }
  return grupos.map((g) => (g.de === g.ate ? `${g.rotulo} ${br(g.de)}` : `${g.rotulo}: ${br(g.de)} a ${br(g.ate)}`));
}

/**
 * Criação de prazo: escolhe o tipo, informa a data do Diário, vê o cálculo (vencimento,
 * marcos e dias excluídos) e confirma. O cálculo final é refeito no servidor ao salvar.
 */
export function NovoPrazo({ acao, processoId, intimacaoId, dataInicial, referenciaInicial = 'disponibilizacao', tipos, usuarios, euId, sugestao }: {
  acao: Acao; processoId: string; intimacaoId?: string; dataInicial?: string;
  /** Intimação do portal (backlog 237): a data é a da ciência, que vale como publicação. */
  referenciaInicial?: 'disponibilizacao' | 'publicacao';
  tipos: TipoPrazo[]; usuarios: Usuario[]; euId: string;
  /** Sugestão lida do teor da intimação: já vem escolhida, a pessoa confere. */
  sugestao?: { tipoPrazoId: string; quantidade: number; unidade: string } | null;
}) {
  const tipoSugerido = sugestao ? tipos.find((t) => t.id === sugestao.tipoPrazoId) : undefined;
  const [tipoId, setTipoId] = useState(tipoSugerido?.id ?? '');
  const tipo = tipos.find((t) => t.id === tipoId);
  const [quantidade, setQuantidade] = useState(String(sugestao?.quantidade ?? 15));
  const [unidadeSel, setUnidade] = useState(sugestao?.unidade === 'dias_corridos' ? 'dias_corridos' : 'dias_uteis');
  const [descricao, setDescricao] = useState(tipoSugerido?.nome ?? '');
  const [emDobro, setEmDobro] = useState(false);
  const [calculo, setCalculo] = useState<CalculoPrazo | null>(null);
  const [erroCalculo, setErroCalculo] = useState<string | null>(null);
  const [calculando, iniciarCalculo] = useTransition();
  const [ajustar, setAjustar] = useState(false);
  const { ref: form, estado, aoEnviar } = useEnvio(acao);

  const escolherTipo = (id: string) => {
    setTipoId(id);
    const t = tipos.find((x) => x.id === id);
    if (t) {
      setQuantidade(String(t.quantidade));
      setUnidade(t.unidade === 'dias_corridos' ? 'dias_corridos' : 'dias_uteis');
      setDescricao(t.nome);
    }
    setCalculo(null);
  };

  const calcular = () => {
    if (!form.current) return;
    const fd = new FormData(form.current);
    iniciarCalculo(async () => {
      const r = await simularPrazo(fd);
      setCalculo(r.calculo ?? null);
      setErroCalculo(r.erro ?? null);
    });
  };

  return (
    <form ref={form} onSubmit={aoEnviar} className="flex flex-col gap-3"
          // Mudar um dado do prazo invalida o cálculo; mexer no próprio quadro do cálculo (ajuste do vencimento) não.
          onChange={(e) => { if (!(e.target as HTMLElement).closest('[data-calculo]')) setCalculo(null); }}>
      <input type="hidden" name="processoId" value={processoId} />
      {intimacaoId && <input type="hidden" name="intimacaoId" value={intimacaoId} />}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={rotuloCampo} htmlFor="tipoPrazoId">Tipo de prazo</label>
          <select id="tipoPrazoId" name="tipoPrazoId" value={tipoId} onChange={(e) => escolherTipo(e.target.value)} className={campo}>
            <option value="">Outro (preencher à mão)</option>
            {tipos.map((t) => <option key={t.id} value={t.id}>{t.nome} · {t.quantidade} {t.unidade === 'dias_uteis' ? 'dias úteis' : 'dias'}</option>)}
          </select>
          {tipo?.base_legal && <p className="mt-1 text-xs text-texto-suave">{tipo.base_legal}</p>}
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="descricao">Descrição</label>
          <input id="descricao" name="descricao" required value={descricao} onChange={(e) => setDescricao(e.target.value)}
                 placeholder="Ex.: Contestação" className={campo} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={rotuloCampo} htmlFor="quantidade">Prazo</label>
            <input id="quantidade" name="quantidade" type="number" min={1} max={3650} required value={quantidade}
                   onChange={(e) => setQuantidade(e.target.value)} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="unidade">Contagem</label>
            <select id="unidade" name="unidade" value={unidadeSel} onChange={(e) => setUnidade(e.target.value)} className={campo}>
              <option value="dias_uteis">dias úteis</option>
              <option value="dias_corridos">dias corridos</option>
              <option value="horas">horas</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {unidadeSel === 'horas' ? (
            <div>
              <label className={rotuloCampo} htmlFor="hora">Hora da intimação</label>
              <input id="hora" name="hora" type="time" required className={campo} />
            </div>
          ) : (
            <div>
              <label className={rotuloCampo} htmlFor="referencia">A data é de</label>
              <select id="referencia" name="referencia" defaultValue={referenciaInicial} className={campo}>
                <option value="disponibilizacao">disponibilização no Diário</option>
                <option value="publicacao">publicação / ciência</option>
              </select>
            </div>
          )}
          <div>
            <label className={rotuloCampo} htmlFor="data">Data</label>
            <input id="data" name="data" type="date" required defaultValue={dataInicial} className={campo} />
          </div>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="responsavelId">Responsável</label>
          <select id="responsavelId" name="responsavelId" defaultValue={euId} className={campo}>
            {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}{u.eu ? ' (você)' : ''}</option>)}
          </select>
        </div>
        <div className="flex flex-col justify-end gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="emDobro" checked={emDobro} onChange={(e) => setEmDobro(e.target.checked)} />
            Prazo em dobro
          </label>
          {tipo?.esteira_modelo_codigo && (
            <label className="flex items-center gap-2">
              <input type="checkbox" name="criarEsteira" defaultChecked />
              Criar as tarefas da esteira (redigir, revisar, protocolar)
            </label>
          )}
        </div>
        {emDobro && (
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="motivoDobro">Motivo do prazo em dobro</label>
            <input id="motivoDobro" name="motivoDobro" required placeholder="Ex.: Fazenda Pública (CPC, art. 183)" className={campo} />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={calcular} disabled={calculando} className={botaoSecundario}>
          {calculando ? 'Calculando…' : 'Calcular vencimento'}
        </button>
        {erroCalculo && <span role="alert" className="text-sm text-critico">{erroCalculo}</span>}
      </div>

      {calculo && (
        <div data-calculo className="rounded-md border border-borda bg-fundo p-3 text-sm">
          <p>
            {calculo.unidade === 'horas'
              ? <>Intimação em <strong>{br(calculo.dataPublicacao)}</strong> · {calculo.quantidadeEfetiva} horas, minuto a minuto</>
              : <>Publicação <strong>{br(calculo.dataPublicacao)}</strong> · contagem a partir de <strong>{br(calculo.inicioContagem)}</strong> ·{' '}
                {calculo.quantidadeEfetiva} {calculo.unidade === 'dias_uteis' ? 'dias úteis' : 'dias corridos'}</>}
            {calculo.rito && calculo.rito !== 'comum' && <> · rito: {RITO_PRAZO[calculo.rito] ?? calculo.rito}</>}
          </p>
          <p className="mt-1 text-base">Vencimento fatal: <strong className="text-critico">{br(calculo.vencimento)}{calculo.horaVencimento ? ` às ${calculo.horaVencimento}` : ''}</strong></p>
          {(calculo.avisos ?? []).map((a) => <p key={a} className="mt-1 rounded bg-atencao-fundo px-2 py-1 text-atencao">{a}</p>)}
          {calculo.marcos.length > 0 && (
            <p className="mt-1 text-texto-suave">
              Marcos internos: {calculo.marcos.map((m) => `${nomeMarco[m.tipo] ?? m.tipo} ${br(m.data)}${m.horaLimite ? ` ${m.horaLimite}` : ''}`).join(' · ')}
            </p>
          )}
          {intervalosExcluidos(calculo.diasExcluidos).length > 0 && (
            <p className="mt-1 text-texto-suave">
              Não contados (além dos fins de semana): {intervalosExcluidos(calculo.diasExcluidos).join('; ')}
            </p>
          )}
          {calculo.prorrogacoes.map((p) => (
            <p key={p.de} className="mt-1 text-texto-suave">Prorrogado de {br(p.de)} para {br(p.para)} ({p.descricao ?? 'dia não útil'}).</p>
          ))}
          <label className="mt-2 flex items-center gap-2 text-texto-suave">
            <input type="checkbox" checked={ajustar} onChange={(e) => setAjustar(e.target.checked)} />
            Usar outra data de vencimento (exige justificativa)
          </label>
          {ajustar && (
            <div className="mt-2 grid gap-2 sm:grid-cols-[160px_1fr]">
              <input name="dataVencimentoAjustada" type="date" required defaultValue={calculo.vencimento} className={campo} aria-label="Data de vencimento ajustada" />
              <input name="justificativaAjuste" required placeholder="Por que a data é outra?" className={campo} aria-label="Justificativa do ajuste" />
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!calculo} className={botaoPrimario} title={calculo ? '' : 'Calcule o vencimento primeiro'}>
          Criar prazo
        </button>
        <Mensagem estado={estado} />
      </div>
    </form>
  );
}

/** Baixa de prazo: com comprovante (qualquer papel) ou sem comprovante (só gestores). */
export function BaixaPrazo({ acao, id, gestor }: { acao: Acao; id: string; gestor: boolean }) {
  const [modo, setModo] = useState<'comprovante' | 'sem_comprovante'>('comprovante');
  return (
    <FormAcao acao={acao} rotulo="Confirmar baixa" pendente="Enviando…">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="modo" value={modo} />
      {gestor && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" checked={modo === 'comprovante'} onChange={() => setModo('comprovante')} /> Com comprovante
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" checked={modo === 'sem_comprovante'} onChange={() => setModo('sem_comprovante')} /> Sem comprovante
          </label>
        </div>
      )}
      {modo === 'comprovante' ? (
        <div>
          <label className={rotuloCampo} htmlFor={`comprovante-${id}`}>Comprovante de protocolo (PDF ou imagem, até 50 MB)</label>
          <input id={`comprovante-${id}`} name="comprovante" type="file" required accept=".pdf,image/*"
                 className="block w-full text-sm text-texto-suave file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-borda file:bg-superficie file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-texto hover:file:bg-fundo" />
        </div>
      ) : (
        <div>
          <label className={rotuloCampo} htmlFor={`justificativa-${id}`}>Justificativa (fica registrada na auditoria)</label>
          <input id={`justificativa-${id}`} name="justificativa" required minLength={10} className={campo}
                 placeholder="Ex.: protocolado no balcão; recibo será anexado" />
        </div>
      )}
    </FormAcao>
  );
}

/** Botões que preenchem o login com uma conta de demonstração. */
export function ContasDemo({ contas }: { contas: { nome: string; email: string; papel: string }[] }) {
  const preencher = (email: string) => {
    const e = document.getElementById('email') as HTMLInputElement | null;
    const s = document.getElementById('senha') as HTMLInputElement | null;
    if (e) e.value = email;
    if (s) { s.value = 'sciadv123'; s.focus(); }
  };
  return (
    <ul className="flex flex-col gap-1">
      {contas.map((c) => (
        <li key={c.email}>
          <button type="button" onClick={() => preencher(c.email)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-fundo">
            <span className="font-medium">{c.nome}</span> <span className="text-texto-suave">· {c.papel}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** No cadastro de processo: cliente já cadastrado (lista) ou um nome novo (cria o cadastro básico). */
export function EscolhaCliente({ clientes, inicial = '', nomeNovo = '', obrigatorio = true }: { clientes: { id: string; nome: string }[]; inicial?: string; nomeNovo?: string; obrigatorio?: boolean }) {
  const [escolhido, setEscolhido] = useState(clientes.some((c) => c.id === inicial) ? inicial : '');
  return (
    <div className="flex flex-col gap-2">
      <div>
        <label className={rotuloCampo} htmlFor="clienteId">Cliente *</label>
        <select id="clienteId" name="clienteId" value={escolhido} onChange={(e) => setEscolhido(e.target.value)} className={campo}>
          <option value="">+ Cliente novo (digite o nome abaixo)</option>
          {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
      </div>
      {!escolhido && (
        <input id="cliente" name="cliente" required={obrigatorio} defaultValue={nomeNovo} aria-label="Nome do cliente novo" placeholder={obrigatorio ? "Nome do cliente novo" : "Nome do cliente (deixe em branco ao só acompanhar)"} className={campo} />
      )}
    </div>
  );
}
