import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { quebrarVidro, salvarLimitesComportamento, salvarPoliticaPapel } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora, papel } from "@/lib/formato";

export const metadata: Metadata = { title: "Segurança do escritório" };

const quando = (iso: string) => `${dataBr(dataLocal(iso))} ${hora(iso)}`;

export default function SegurancaEscritorio() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Segurança do escritório</h1>
        <p className="text-sm text-texto-suave">Arquivos cifrados, atividade fora do padrão, auditoria à prova de alteração, acesso de emergência e a política por papel.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let p, cadeia, politicas;
  try {
    [p, cadeia, politicas] = await Promise.all([api.painelSeguranca(), api.cadeiaAuditoria(), api.politicasPapel()]);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="Esta tela é do sócio e da coordenação." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const pct = p.documentos.total ? Math.round((p.documentos.cifrados / p.documentos.total) * 100) : 100;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Secao titulo="Documentos cifrados no disco">
          <p className="px-4 py-3 text-sm"><span className={`font-mono text-lg font-semibold ${pct === 100 ? "text-ok" : "text-atencao"}`}>{pct}%</span>
            <span className="text-texto-suave"> · {p.documentos.cifrados} de {p.documentos.total}. Arquivos novos já entram cifrados (AES-256); os antigos são cifrados aos poucos pela rotina.</span></p>
        </Secao>
        <Secao titulo="Auditoria encadeada">
          <div className="px-4 py-3 text-sm">
            <p><span className={`font-medium ${cadeia.integra ? "text-ok" : "text-critico"}`}>{cadeia.integra ? "Íntegra" : `Quebrada no registro ${cadeia.primeiro_erro}`}</span>
              <span className="text-texto-suave"> · {Number(cadeia.registros).toLocaleString("pt-BR")} registros, cada um com o hash do anterior.</span></p>
            <p className="mt-1 break-all font-mono text-xs text-texto-suave">Último hash: {cadeia.ultimo_hash ?? "—"}</p>
            <a href="/auditoria-exportar" className="mt-2 inline-block text-destaque underline">Exportar como prova (JSON com os hashes)</a>
          </div>
        </Secao>
      </div>

      <Secao titulo="Atividade fora do padrão (30 dias)" contagem={p.alertas.length}>
        {p.alertas.length === 0 ? <Vazio texto="Nada fora do padrão." /> : (
          <ul className="divide-y divide-borda text-sm">{p.alertas.map((a, i) => <li key={i} className="px-4 py-2"><span className="text-xs text-texto-suave">{quando(a.criado_em)} · </span>{a.corpo}</li>)}</ul>
        )}
        <FormAcao acao={salvarLimitesComportamento} rotulo="Salvar limites" variante="secundario" className="grid gap-3 border-t border-borda px-4 py-3 text-sm sm:grid-cols-5">
          <div><label className={rotuloCampo} htmlFor="cp-doc">Documentos abertos</label><input id="cp-doc" name="documentos" type="number" min={5} max={1000} defaultValue={p.limites.documentos} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="cp-proc">Processos abertos</label><input id="cp-proc" name="processos" type="number" min={5} max={1000} defaultValue={p.limites.processos} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="cp-jan">Em até (minutos)</label><input id="cp-jan" name="janelaMinutos" type="number" min={1} max={120} defaultValue={p.limites.janelaMinutos} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="cp-mi">Madrugada: de (hora)</label><input id="cp-mi" name="madrugadaInicio" type="number" min={0} max={23} defaultValue={p.limites.madrugadaInicio} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="cp-mf">até (hora)</label><input id="cp-mf" name="madrugadaFim" type="number" min={0} max={23} defaultValue={p.limites.madrugadaFim} className={campo} /></div>
          <p className="text-xs text-texto-suave sm:col-span-5">Passou do limite ou entrou de madrugada: os sócios recebem um alerta para conferir na auditoria.</p>
        </FormAcao>
      </Secao>

      <Secao titulo="Acesso de emergência (quebra do vidro)" contagem={p.emergencias.length}>
        <FormAcao acao={quebrarVidro} rotulo="Abrir por 24 horas" variante="perigo" className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-3">
          <div><label className={rotuloCampo} htmlFor="qv-num">Número do processo restrito</label><input id="qv-num" name="numero" required className={campo} /></div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="qv-just">Motivo (vai para o registro e para quem tem acesso)</label><input id="qv-just" name="justificativa" required minLength={20} maxLength={1000} className={campo} /></div>
          <p className="text-xs text-texto-suave sm:col-span-3">Só o sócio administrador. O responsável, quem tem acesso e os outros sócios são avisados na hora.</p>
        </FormAcao>
        {p.emergencias.length > 0 && (
          <ul className="divide-y divide-borda border-t border-borda text-sm">
            {p.emergencias.map((e, i) => <li key={i} className="px-4 py-2"><span className="font-mono">{e.numero}</span> · {e.nome} · {quando(e.concedido_em)} · {e.ativa ? <span className="text-atencao">até {quando(e.expira_em)}</span> : "encerrado"}<br /><span className="text-xs text-texto-suave">{e.justificativa}</span></li>)}
          </ul>
        )}
      </Secao>

      <Secao titulo="Política de senha e de sessão por papel">
        <p className="px-4 pt-3 text-xs text-texto-suave">Vazio segue a política do escritório (em Configurações). A senha mínima vale a mais exigente das duas.</p>
        <ul className="divide-y divide-borda">
          {politicas.map((x) => (
            <li key={x.papel} className="px-4 py-3">
              <FormAcao acao={salvarPoliticaPapel} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-2 text-sm">
                <input type="hidden" name="papel" value={x.papel} />
                <span className="w-28 self-center font-medium">{papel(x.papel)}</span>
                <div><label className={rotuloCampo} htmlFor={`pp-sm-${x.papel}`}>Senha mínima</label><input id={`pp-sm-${x.papel}`} name="senhaMinima" type="number" min={8} max={64} defaultValue={x.senha_minima ?? ""} className={`${campo} w-24`} /></div>
                <div><label className={rotuloCampo} htmlFor={`pp-sv-${x.papel}`}>Trocar a cada (dias)</label><input id={`pp-sv-${x.papel}`} name="senhaValidadeDias" type="number" min={30} max={365} defaultValue={x.senha_validade_dias ?? ""} className={`${campo} w-24`} /></div>
                <div>
                  <label className={rotuloCampo} htmlFor={`pp-2f-${x.papel}`}>Duas etapas</label>
                  <select id={`pp-2f-${x.papel}`} name="exigir2fa" defaultValue={x.exigir_2fa === null ? "" : x.exigir_2fa ? "sim" : "nao"} className={campo}>
                    <option value="">Como o escritório</option><option value="sim">Obrigatória</option><option value="nao">Opcional</option>
                  </select>
                </div>
                <div><label className={rotuloCampo} htmlFor={`pp-in-${x.papel}`}>Inatividade (min)</label><input id={`pp-in-${x.papel}`} name="inatividadeMinutos" type="number" min={5} max={480} defaultValue={x.inatividade_minutos ?? ""} className={`${campo} w-24`} /></div>
              </FormAcao>
            </li>
          ))}
        </ul>
      </Secao>
      <p className="text-sm"><Link href="/cofre" className="text-destaque underline">Cofre de credenciais</Link> · <Link href="/lgpd/retencao" className="text-destaque underline">Retenção de documentos</Link> · <Link href="/lgpd/incidentes" className="text-destaque underline">Incidentes</Link></p>
    </>
  );
}
