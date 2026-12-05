import type { Metadata } from "next";
import { Suspense } from "react";
import { apagarDoCofre, guardarNoCofre } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { VerSenha } from "@/components/seguranca3";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Cofre" };

const TIPO: Record<string, string> = { tribunal: "Portal de tribunal", certificado: "Certificado digital", outro: "Outro" };

export default function Cofre() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Cofre de credenciais</h1>
        <p className="text-sm text-texto-suave">Senhas dos portais dos tribunais e certificados, cifrados. Cada vez que alguém vê uma senha ou baixa um certificado, o motivo fica registrado.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

/** Cofre (backlog 276): o sócio guarda e escolhe quem pode usar cada item. */
async function Conteudo() {
  let itens, eu, usuarios;
  try {
    [itens, eu, usuarios] = await Promise.all([api.cofre(), api.eu(), api.usuarios()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const socio = eu.papel === "socio_admin";
  const nome = (id: string) => usuarios.find((u) => u.id === id)?.nome ?? "—";
  return (
    <>
      <Secao titulo="Itens" contagem={itens.length}>
        {itens.length === 0 ? <Vazio texto={socio ? "Nada guardado ainda." : "Nenhum item liberado para você. Peça ao sócio."} /> : (
          <ul className="divide-y divide-borda text-sm">
            {itens.map((k) => (
              <li key={k.id} className="flex flex-col gap-2 px-4 py-3">
                <p><span className="font-medium">{k.nome}</span> <span className="text-xs text-texto-suave">· {TIPO[k.tipo]}{k.usuario_login ? ` · usuário ${k.usuario_login}` : ""}
                  {k.validade ? ` · vale até ${dataBr(k.validade)}` : ""}{k.ultimo_uso ? ` · último uso ${dataBr(dataLocal(k.ultimo_uso))}` : ""}</span>
                  {k.vencendo && <span className="ml-2 text-xs font-medium text-atencao">vence em breve</span>}
                  {k.endereco && <> · <a href={k.endereco} target="_blank" rel="noreferrer" className="text-xs text-destaque underline">abrir o portal ↗</a></>}</p>
                {socio && k.autorizados.length > 0 && <p className="text-xs text-texto-suave">Liberado para: {k.autorizados.map(nome).join(", ")}</p>}
                {k.tem_senha && <VerSenha id={k.id} nome={k.nome} />}
                {k.arquivo_nome && (
                  <form method="post" action={`/cofre-certificado/${k.id}`} className="flex flex-wrap items-center gap-2 text-xs">
                    <input name="motivo" required minLength={3} aria-label={`Motivo para baixar ${k.arquivo_nome}`} placeholder="Para que vai usar" className={`${campo} w-56`} />
                    <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Baixar {k.arquivo_nome}</button>
                  </form>
                )}
                {socio && (
                  <FormAcao acao={apagarDoCofre} rotulo="Apagar" variante="perigo" className="flex items-center gap-2 text-xs"><input type="hidden" name="id" value={k.id} /></FormAcao>
                )}
              </li>
            ))}
          </ul>
        )}
      </Secao>
      {socio && (
        <Secao titulo="Guardar no cofre">
          <FormAcao acao={guardarNoCofre} rotulo="Guardar" limparAoSalvar className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-3">
            <div>
              <label className={rotuloCampo} htmlFor="cf-tipo">Tipo</label>
              <select id="cf-tipo" name="tipo" defaultValue="tribunal" className={campo}>{Object.entries(TIPO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
            </div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="cf-nome">Nome</label><input id="cf-nome" name="nome" required maxLength={120} placeholder="PJe TRT3 · Helena" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="cf-login">Usuário (CPF, e-mail)</label><input id="cf-login" name="usuarioLogin" maxLength={200} autoComplete="off" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="cf-senha">Senha</label><input id="cf-senha" name="senha" type="password" autoComplete="new-password" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="cf-end">Endereço do portal</label><input id="cf-end" name="endereco" type="url" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="cf-arq">Certificado (.pfx / .p12)</label><input id="cf-arq" name="arquivo" type="file" accept=".pfx,.p12" className="text-sm" /></div>
            <div><label className={rotuloCampo} htmlFor="cf-val">Validade</label><input id="cf-val" name="validade" type="date" className={campo} /></div>
            <div>
              <label className={rotuloCampo} htmlFor="cf-aut">Liberar para</label>
              <select id="cf-aut" name="autorizados" multiple size={3} className={campo}>{usuarios.filter((u) => u.papel !== "socio_admin").map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>
            </div>
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="cf-obs">Observação</label><input id="cf-obs" name="observacao" maxLength={1000} className={campo} /></div>
            <p className="text-xs text-texto-suave sm:col-span-3">Os sócios veem tudo; as outras pessoas só os itens liberados. Certificado perto do vencimento gera aviso 30 e 7 dias antes.</p>
          </FormAcao>
        </Secao>
      )}
    </>
  );
}
