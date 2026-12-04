import type { Metadata } from "next";
import { Suspense } from "react";
import { enviarPreCadastroPublico } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Pré-cadastro (backlog 181): o cliente preenche os próprios dados e manda os documentos pelo link.
export const metadata: Metadata = { title: "Cadastro", robots: { index: false, follow: false } };

const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SE", "SP", "TO"];

export default function PaginaCadastro({ params }: PageProps<"/cadastro/[token]">) {
  return (
    <main className="min-h-screen bg-fundo px-4 py-6 text-texto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </div>
    </main>
  );
}

async function Conteudo({ params }: { params: PageProps<"/cadastro/[token]">["params"] }) {
  const { token } = await params;
  let d: { escritorio: string; nome: string | null; enviado: boolean };
  try {
    d = await apiPublica.preCadastro(token);
  } catch (erro) {
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{erro instanceof ErroApi ? erro.message : "Não foi possível abrir."}</p>;
  }
  if (d.enviado) return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">Seu cadastro já foi enviado a {d.escritorio}. Obrigado!</p>;
  const c = (id: string, rotulo: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className={rotuloCampo} htmlFor={id}>{rotulo}</label>
      <input id={id} name={id} className={campo} {...props} />
    </div>
  );
  return (
    <>
      <header>
        <p className="text-sm text-texto-suave">{d.escritorio}</p>
        <h1 className="text-2xl font-semibold tracking-tight">Seu cadastro</h1>
        <p className="text-sm text-texto-suave">Preencha seus dados e anexe os documentos pedidos (RG ou CNH, CPF e comprovante de endereço). Leva poucos minutos.</p>
      </header>
      <FormAcao acao={enviarPreCadastroPublico} rotulo="Enviar cadastro" pendente="Enviando…" className="flex flex-col gap-4 rounded-lg border border-borda bg-superficie p-4">
        <input type="hidden" name="token" value={token} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{c("nome", "Nome completo ou razão social *", { required: true, defaultValue: d.nome ?? "", maxLength: 200, autoComplete: "name" })}</div>
          {c("documento", "CPF ou CNPJ *", { required: true, inputMode: "numeric", maxLength: 18 })}
          {c("nascimento", "Data de nascimento", { type: "date" })}
          {c("email", "E-mail", { type: "email", autoComplete: "email" })}
          {c("whatsapp", "WhatsApp (com DDD)", { inputMode: "tel", autoComplete: "tel" })}
          {c("rg", "RG")}
          {c("nacionalidade", "Nacionalidade", { defaultValue: "brasileira" })}
          <div>
            <label className={rotuloCampo} htmlFor="estadoCivil">Estado civil</label>
            <select id="estadoCivil" name="estadoCivil" defaultValue="" className={campo}>
              <option value="">—</option>{["solteiro(a)", "casado(a)", "divorciado(a)", "viúvo(a)", "união estável"].map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </div>
          {c("profissao", "Profissão")}
          {c("cep", "CEP", { inputMode: "numeric", autoComplete: "postal-code" })}
          <div className="sm:col-span-2">{c("logradouro", "Endereço (rua, avenida)", { autoComplete: "address-line1" })}</div>
          {c("numero", "Número")}
          {c("complemento", "Complemento")}
          {c("bairro", "Bairro")}
          {c("cidade", "Cidade", { autoComplete: "address-level2" })}
          <div>
            <label className={rotuloCampo} htmlFor="uf">UF</label>
            <select id="uf" name="uf" defaultValue="" className={campo}><option value="">—</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}</select>
          </div>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="arquivos">Documentos (PDF ou foto, até 10 arquivos de 10 MB)</label>
          <input id="arquivos" name="arquivos" type="file" multiple accept="application/pdf,image/jpeg,image/png" className="text-sm" />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="aceite" required className="mt-1" />
          <span>Autorizo {d.escritorio} a usar estes dados e documentos para o meu atendimento, conforme a Lei Geral de Proteção de Dados (LGPD).</span>
        </label>
      </FormAcao>
    </>
  );
}
