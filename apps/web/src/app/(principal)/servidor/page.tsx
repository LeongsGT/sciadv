import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { compactarAgora, configurarCompactacao, testarRestauracao, verificarServidor } from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type Rotina, type SaudeServidor, type TesteRestauracao } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { tamanhoArquivo } from "@/lib/formato";
import { Backups } from "../configuracoes/_secoes/rede-backup";
import { AnexosNaNuvem, CopiaExterna } from "./_copia";
import { ConferenciaCaptura } from "./_conferencia";
import { HistoricoRotinas, IntegridadeReinicios, ManutencaoSecao, RegistroServidor, ResumoSaude } from "./_operacao";
import { ha, quando } from "./_tempo";

export const metadata: Metadata = { title: "Servidor e dados" };

const FILAS: Record<string, string> = {
  texto: "Documentos aguardando a leitura do texto",
  ocr: "Documentos digitalizados aguardando OCR",
  cifrar: "Anexos antigos aguardando cifragem",
  classificar: "Intimações aguardando classificação",
  push: "Avisos aguardando envio ao celular",
  inteiro_teor: "Intimações aguardando o inteiro teor",
  cobrancas: "Cobranças em acompanhamento no Asaas",
  assinaturas: "Assinaturas aguardando no ZapSign",
};

export default function Servidor({ searchParams }: { searchParams: Promise<{ nivel?: string; busca?: string }> }) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Servidor e dados</h1>
          <p className="mt-1 text-sm text-texto-suave">Saúde do computador servidor, backups e onde ficam os dados do escritório. O que ainda falta conferir antes de usar de verdade está em <Link href="/implantacao" className="text-destaque underline">Implantação</Link>.</p>
        </div>
        <Link href="/servidor/ti" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">
          TI, contingência e diagnóstico →
        </Link>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
      <Suspense fallback={null}>
        <ConferenciaCaptura />
      </Suspense>
      <Suspense fallback={null}>
        <ManutencaoSecao />
      </Suspense>
      <Suspense fallback={null}>
        <HistoricoRotinas />
      </Suspense>
      <Suspense fallback={null}>
        <IntegridadeReinicios />
      </Suspense>
      <Suspense fallback={null}>
        <ResumoSaude />
      </Suspense>
      <Suspense fallback={null}>
        <RegistroServidor filtros={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let eu, s: SaudeServidor;
  try {
    [eu, s] = await Promise.all([api.eu(), api.saudeServidor()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const socio = eu.papel === "socio_admin";
  return (
    <>
      <Saude s={s} />
      <Rotinas rotinas={s.rotinas} agora={Date.parse(s.agora)} />
      <Backups socio={socio} />
      {s.backup && <TesteDeRestauracao teste={s.backup.teste} pendente={s.backup.testePendente} />}
      <CopiaExterna socio={socio} />
      <AnexosNaNuvem socio={socio} />
      <DadosAntigos c={s.compactados} socio={socio} />
      <p className="text-xs text-texto-suave">
        Escritório maior, com muita gente usando ao mesmo tempo? O SciAdv também funciona com um PostgreSQL separado no lugar do
        banco embutido. Peça ao suporte para configurar.
      </p>
    </>
  );
}

function Barra({ usado, total, alerta }: { usado: number; total: number; alerta: boolean }) {
  const pct = total > 0 ? Math.min(100, Math.round((usado / total) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded bg-fundo" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Disco ${pct}% usado`}>
      <div className={`h-full ${alerta ? "bg-critico" : "bg-destaque"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function Saude({ s }: { s: SaudeServidor }) {
  const d = s.disco;
  const pouco = d ? d.livre / d.total < 0.1 || d.livre < 2 * 1024 ** 3 : false;
  const filas = Object.entries(s.filas).filter(([, n]) => n > 0);
  return (
    <Secao titulo="Saúde do servidor">
      <div className="grid gap-4 px-4 py-3 text-sm sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <p className="font-medium">Disco</p>
          {d ? (
            <>
              <Barra usado={d.total - d.livre} total={d.total} alerta={pouco} />
              <p className={pouco ? "text-critico" : "text-texto-suave"}>
                {tamanhoArquivo(d.livre)} livres de {tamanhoArquivo(d.total)}{pouco && " — quase cheio"}
              </p>
            </>
          ) : <p className="text-texto-suave">Não foi possível medir.</p>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-texto-suave">Banco</dt>
          <dd>{tamanhoArquivo(s.banco.tamanho)} · {s.banco.tipo === "postgres" ? "PostgreSQL" : "embutido"}</dd>
          <dt className="text-texto-suave">Anexos</dt>
          <dd>{s.arquivos ? `${tamanhoArquivo(s.arquivos.bytes)} em ${s.arquivos.arquivos} arquivo(s)` : "—"}</dd>
          {s.backup?.pasta && <><dt className="text-texto-suave">Backups</dt><dd>{tamanhoArquivo(s.backup.pasta.bytes)}</dd></>}
          <dt className="text-texto-suave">Serviço</dt>
          <dd>{s.api.memoriaMb} MB de memória · no ar desde {quando(s.api.noArDesde)}</dd>
        </dl>
      </div>
      <div className="border-t border-borda px-4 py-3 text-sm">
        <p className="font-medium">Filas</p>
        {filas.length === 0
          ? <p className="text-texto-suave">Nada esperando: tudo em dia.</p>
          : (
            <ul className="mt-1 flex flex-col gap-0.5">
              {filas.map(([k, n]) => <li key={k} className="flex justify-between gap-3"><span>{FILAS[k] ?? k}</span><span className="tabular-nums">{n}</span></li>)}
            </ul>
          )}
      </div>
      <details className="border-t border-borda px-4 py-2 text-sm">
        <summary className="cursor-pointer text-texto-suave">Maiores tabelas do banco</summary>
        <ul className="mt-2 flex flex-col gap-0.5 text-xs">
          {s.banco.maioresTabelas.map((t) => <li key={t.tabela} className="flex justify-between gap-3"><span className="font-mono">{t.tabela}</span><span>{tamanhoArquivo(t.bytes)}</span></li>)}
        </ul>
      </details>
      <div className="border-t border-borda px-4 py-3">
        <FormAcao acao={verificarServidor} rotulo="Verificar disco e backups agora" pendente="Verificando…" variante="secundario">{null}</FormAcao>
        <p className="mt-2 text-xs text-texto-suave">A verificação também roda sozinha a cada 30 minutos: disco quase cheio, backup atrasado ou com falha e cópia externa parada viram aviso para os sócios.</p>
      </div>
    </Secao>
  );
}

function Rotinas({ rotinas, agora }: { rotinas: Rotina[]; agora: number }) {
  return (
    <Secao titulo="Rotinas automáticas" contagem={rotinas.length}>
      {rotinas.length === 0 ? <p className="px-4 py-3 text-sm text-texto-suave">As rotinas começam alguns segundos depois de o SciAdv abrir.</p> : (
        <ul className="divide-y divide-borda text-sm">
          {[...rotinas].sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR")).map((r) => (
            <li key={r.nome} className="flex flex-col gap-0.5 px-4 py-2 sm:flex-row sm:items-center sm:justify-between">
              <span>{r.rotulo}</span>
              <span className={`text-xs ${r.ok === false ? "text-critico" : "text-texto-suave"}`}>
                {r.emExecucao ? "rodando agora" : `${ha(r.terminada_em, agora)}${r.duracao_ms !== null && r.duracao_ms > 1000 ? ` · ${Math.round(r.duracao_ms / 1000)} s` : ""}`}
                {r.ok === false && ` · falhou${r.falhas_seguidas > 1 ? ` ${r.falhas_seguidas}× seguidas` : ""}: ${r.erro}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

function TesteDeRestauracao({ teste, pendente }: { teste: TesteRestauracao | null; pendente: boolean }) {
  return (
    <Secao titulo="Teste de restauração">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <p>Uma vez por mês, o SciAdv abre o backup mais novo num banco separado e confere se ele restaura de verdade (o banco em uso não é tocado).</p>
        {pendente && <p className="text-atencao">Teste pedido: sai em até um minuto.</p>}
        {!teste ? <p className="text-texto-suave">Ainda não houve teste.</p> : teste.ok ? (
          <p className="text-ok">
            Último teste {quando(teste.em)}: o backup {teste.arquivo} restaurou com {teste.contagens?.processos ?? 0} processo(s), {teste.contagens?.prazos ?? 0} prazo(s) e {teste.contagens?.documentos ?? 0} documento(s).
            {teste.documentosFaltando ? <span className="text-atencao"> {teste.documentosFaltando} de {teste.documentosConferidos} documento(s) da amostra não estavam na cópia.</span> : null}
          </p>
        ) : (
          <p className="text-critico">Último teste {quando(teste.em)} falhou: {teste.erro}</p>
        )}
        <FormAcao acao={testarRestauracao} rotulo="Testar agora" pendente="Pedindo…" variante="secundario">{null}</FormAcao>
      </div>
    </Secao>
  );
}

function DadosAntigos({ c, socio }: { c: SaudeServidor["compactados"]; socio: boolean }) {
  return (
    <Secao titulo="Dados antigos">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p>
          Os andamentos de processos <strong>encerrados</strong> há muitos anos são compactados numa linha só, para o banco
          continuar leve. Nada se perde: a tela do processo mostra tudo normalmente, e reativar o processo desfaz a compactação.
        </p>
        <p className="text-texto-suave">
          {c.processos ? `${c.andamentos} andamento(s) de ${c.processos} processo(s) compactado(s).` : "Nenhum processo compactado ainda."}
          {" "}{c.aposAnos ? `Regra atual: encerrados há mais de ${c.aposAnos} anos.` : "Compactação desligada."}
        </p>
        {socio && (
          <div className="flex flex-wrap items-end gap-4">
            <FormAcao acao={configurarCompactacao} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-3">
              <div>
                <label className={rotuloCampo} htmlFor="anos">Compactar encerrados há mais de</label>
                <select id="anos" name="anos" defaultValue={c.aposAnos ? String(c.aposAnos) : "nunca"} className={campo}>
                  {[2, 3, 5, 10].map((a) => <option key={a} value={a}>{a} anos</option>)}
                  <option value="nunca">nunca compactar</option>
                </select>
              </div>
            </FormAcao>
            <FormAcao acao={compactarAgora} rotulo="Compactar agora" pendente="Compactando…" variante="secundario">{null}</FormAcao>
          </div>
        )}
      </div>
    </Secao>
  );
}
