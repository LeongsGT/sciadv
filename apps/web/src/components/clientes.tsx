"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { buscarCep, enviarDocumento, excluirDocumento, type Estado } from "@/app/acoes";
import { BotaoEnviar, campo, FormAcao, Mensagem, rotuloCampo } from "@/components/formularios";
import type { ClienteFicha, Documento } from "@/lib/api";
import { Assinatura } from "@/components/assinatura";
import { MostrarAoCliente } from "@/components/portal";
import { dataBr, dataLocal, tamanhoArquivo, tipoDocumento } from "@/lib/formato";

const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB",
  "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SE", "SP", "TO"];

/** Máscara de CPF/CNPJ enquanto digita. */
function mascaraDocumento(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 14);
  if (d.length <= 11) return d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  return d.replace(/(\d{2})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1/$2").replace(/(\d{4})(\d{1,2})$/, "$1-$2");
}

function mascaraTelefone(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function Campo({ nome, rotulo, valor, className = "", ...resto }: {
  nome: string; rotulo: string; valor?: string | null; className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={className}>
      <label className={rotuloCampo} htmlFor={`cl-${nome}`}>{rotulo}</label>
      <input id={`cl-${nome}`} name={nome} defaultValue={valor ?? ""} className={campo} {...resto} />
    </div>
  );
}

/** Cadastro e edição do cliente. Pessoa física ou jurídica muda os campos de qualificação. */
export function FormCliente({ acao, cliente, rotulo }: { acao: (e: Estado, fd: FormData) => Promise<Estado>; cliente?: ClienteFicha; rotulo: string }) {
  const [tipo, setTipo] = useState<"fisica" | "juridica">(cliente?.tipo ?? "fisica");
  const [documento, setDocumento] = useState(cliente?.documento ? mascaraDocumento(cliente.documento) : "");
  const [telefone, setTelefone] = useState(cliente?.telefone ? mascaraTelefone(cliente.telefone) : "");
  const [whatsapp, setWhatsapp] = useState(cliente?.whatsapp ? mascaraTelefone(cliente.whatsapp) : "");
  const [endereco, setEndereco] = useState({
    logradouro: cliente?.logradouro ?? "", bairro: cliente?.bairro ?? "", cidade: cliente?.cidade ?? "", uf: cliente?.uf ?? "",
  });
  const [avisoCep, setAvisoCep] = useState("");
  const [buscando, iniciar] = useTransition();
  const numero = useRef<HTMLInputElement>(null);

  function aoSairDoCep(v: string) {
    if (v.replace(/\D/g, "").length !== 8) return;
    iniciar(async () => {
      const r = await buscarCep(v);
      if (!r) {
        setAvisoCep("CEP não encontrado (ou sem internet). Preencha o endereço.");
        return;
      }
      setAvisoCep("");
      setEndereco({ logradouro: r.logradouro ?? "", bairro: r.bairro ?? "", cidade: r.cidade ?? "", uf: r.uf ?? "" });
      numero.current?.focus();
    });
  }

  return (
    <FormAcao acao={acao} rotulo={rotulo} className="grid gap-4 sm:grid-cols-6">
      {cliente && <input type="hidden" name="id" value={cliente.id} />}
      <fieldset className="flex gap-4 text-sm sm:col-span-6">
        <legend className={rotuloCampo}>Tipo</legend>
        {(["fisica", "juridica"] as const).map((t) => (
          <label key={t} className="flex items-center gap-1.5">
            <input type="radio" name="tipo" value={t} checked={tipo === t} onChange={() => setTipo(t)} />
            {t === "fisica" ? "Pessoa física" : "Pessoa jurídica"}
          </label>
        ))}
      </fieldset>
      <Campo nome="nome" rotulo={tipo === "fisica" ? "Nome completo *" : "Razão social *"} valor={cliente?.nome} required className="sm:col-span-4" />
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="cl-documento">{tipo === "fisica" ? "CPF" : "CNPJ"}</label>
        <input id="cl-documento" name="documento" inputMode="numeric" value={documento} onChange={(e) => setDocumento(mascaraDocumento(e.target.value))}
               placeholder={tipo === "fisica" ? "000.000.000-00" : "00.000.000/0000-00"} className={`${campo} font-mono`} />
      </div>

      {tipo === "fisica" ? (
        <>
          <Campo nome="rg" rotulo="RG" valor={cliente?.rg} className="sm:col-span-2" />
          <Campo nome="nascimento" rotulo="Nascimento" valor={cliente?.nascimento?.slice(0, 10)} type="date" className="sm:col-span-2" />
          <Campo nome="nacionalidade" rotulo="Nacionalidade" valor={cliente?.nacionalidade ?? (cliente ? "" : "brasileira")} className="sm:col-span-2" />
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="cl-estadoCivil">Estado civil</label>
            <select id="cl-estadoCivil" name="estadoCivil" defaultValue={cliente?.estado_civil ?? ""} className={campo}>
              <option value="">—</option>
              {["solteiro(a)", "casado(a)", "união estável", "divorciado(a)", "separado(a)", "viúvo(a)"].map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </div>
          <Campo nome="profissao" rotulo="Profissão" valor={cliente?.profissao} className="sm:col-span-4" />
        </>
      ) : (
        <Campo nome="representante" rotulo="Representante legal (quem assina)" valor={cliente?.representante} className="sm:col-span-6" />
      )}

      <Campo nome="email" rotulo="E-mail" valor={cliente?.email} type="email" className="sm:col-span-2" />
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="cl-telefone">Telefone</label>
        <input id="cl-telefone" name="telefone" inputMode="tel" value={telefone} onChange={(e) => setTelefone(mascaraTelefone(e.target.value))} placeholder="(00) 0000-0000" className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="cl-whatsapp">WhatsApp</label>
        <input id="cl-whatsapp" name="whatsapp" inputMode="tel" value={whatsapp} onChange={(e) => setWhatsapp(mascaraTelefone(e.target.value))} placeholder="(00) 00000-0000" className={campo} />
      </div>

      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="cl-cep">CEP {buscando && <span className="text-texto-suave">· buscando…</span>}</label>
        <input id="cl-cep" name="cep" inputMode="numeric" defaultValue={cliente?.cep ?? ""} placeholder="00000-000" onBlur={(e) => aoSairDoCep(e.target.value)} className={`${campo} font-mono`} />
        {avisoCep && <p className="mt-1 text-xs text-atencao">{avisoCep}</p>}
      </div>
      <div className="sm:col-span-4">
        <label className={rotuloCampo} htmlFor="cl-logradouro">Logradouro</label>
        <input id="cl-logradouro" name="logradouro" value={endereco.logradouro} onChange={(e) => setEndereco({ ...endereco, logradouro: e.target.value })} className={campo} />
      </div>
      <div className="sm:col-span-1">
        <label className={rotuloCampo} htmlFor="cl-numero">Número</label>
        <input id="cl-numero" ref={numero} name="numero" defaultValue={cliente?.numero ?? ""} className={campo} />
      </div>
      <Campo nome="complemento" rotulo="Complemento" valor={cliente?.complemento} className="sm:col-span-2" />
      <div className="sm:col-span-3">
        <label className={rotuloCampo} htmlFor="cl-bairro">Bairro</label>
        <input id="cl-bairro" name="bairro" value={endereco.bairro} onChange={(e) => setEndereco({ ...endereco, bairro: e.target.value })} className={campo} />
      </div>
      <div className="sm:col-span-4">
        <label className={rotuloCampo} htmlFor="cl-cidade">Cidade</label>
        <input id="cl-cidade" name="cidade" value={endereco.cidade} onChange={(e) => setEndereco({ ...endereco, cidade: e.target.value })} className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="cl-uf">UF</label>
        <select id="cl-uf" name="uf" value={endereco.uf} onChange={(e) => setEndereco({ ...endereco, uf: e.target.value })} className={campo}>
          <option value="">—</option>
          {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
      <div className="sm:col-span-6">
        <label className={rotuloCampo} htmlFor="cl-observacoes">Observações</label>
        <textarea id="cl-observacoes" name="observacoes" rows={3} defaultValue={cliente?.observacoes ?? ""} className={campo} />
      </div>
    </FormAcao>
  );
}

const TIPOS_ENVIO = ["procuracao", "contrato", "documento_pessoal", "peca", "decisao", "documento_cliente", "outro"];

/** Envio de um ou mais arquivos para o processo e/ou o cliente. */
export function EnviarDocumento({ processoId, pessoaId, tipoPadrao = "outro" }: { processoId?: string; pessoaId?: string; tipoPadrao?: string }) {
  const [nomes, setNomes] = useState<string[]>([]);
  const campoArquivo = useRef<HTMLInputElement>(null);
  // Depois do envio o formulário é limpo (reset), o que não dispara "change": zera a lista exibida.
  useEffect(() => {
    const form = campoArquivo.current?.form;
    const limpar = () => setNomes([]);
    form?.addEventListener("reset", limpar);
    return () => form?.removeEventListener("reset", limpar);
  }, []);
  return (
    <FormAcao acao={enviarDocumento} rotulo="Enviar" pendente="Enviando…" limparAoSalvar className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
      {processoId && <input type="hidden" name="processoId" value={processoId} />}
      {pessoaId && <input type="hidden" name="pessoaId" value={pessoaId} />}
      <div className="sm:col-span-3">
        <label className="flex min-w-0 cursor-pointer items-center gap-3 rounded-md border border-dashed border-borda px-3 py-3 text-sm hover:bg-fundo">
          <span className="rounded-md bg-fundo px-2 py-1 text-xs font-medium">Escolher arquivos</span>
          <span className="truncate text-texto-suave">{nomes.length ? nomes.join(", ") : "PDF, imagem, Word… até 50 MB cada"}</span>
          <input ref={campoArquivo} type="file" name="arquivo" multiple required className="sr-only" onChange={(e) => setNomes([...(e.target.files ?? [])].map((f) => f.name))} />
        </label>
      </div>
      <div>
        <label className={rotuloCampo} htmlFor={`doc-tipo-${processoId ?? pessoaId}`}>Tipo</label>
        <select id={`doc-tipo-${processoId ?? pessoaId}`} name="tipo" defaultValue={tipoPadrao} className={campo}>
          {TIPOS_ENVIO.map((t) => <option key={t} value={t}>{tipoDocumento(t)}</option>)}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`doc-desc-${processoId ?? pessoaId}`}>Descrição</label>
        <input id={`doc-desc-${processoId ?? pessoaId}`} name="descricao" placeholder="Ex.: procuração assinada" className={campo} />
      </div>
    </FormAcao>
  );
}

function Excluir({ id }: { id: string }) {
  const [estado, acao] = useActionState(excluirDocumento, null);
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-texto-suave hover:text-critico">Excluir</summary>
      <form action={acao} className="mt-1 flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={id} />
        <BotaoEnviar rotulo="Confirmar exclusão" pendente="Excluindo…" variante="perigo" />
        <Mensagem estado={estado} />
      </form>
    </details>
  );
}

const VISUALIZAVEL = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/;

/** Lista de documentos: abre PDF e imagem numa janela, baixa o resto. */
export function ListaDocumentos({ documentos, mostrarProcesso = false, zapsign = false }: { documentos: Documento[]; mostrarProcesso?: boolean; zapsign?: boolean }) {
  if (!documentos.length) return <p className="px-4 py-3 text-sm text-texto-suave">Nenhum documento.</p>;
  return (
    <ul className="divide-y divide-borda">
      {documentos.map((d) => (
        <li key={d.id} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <a href={`/documentos/${d.id}`} {...(VISUALIZAVEL.test(d.mime_type) ? { target: "_blank", rel: "noreferrer" } : { download: d.nome_arquivo })}
               className="block truncate text-sm font-medium text-destaque hover:underline">
              {d.nome_arquivo}
            </a>
            <p className="text-xs text-texto-suave">
              {[tipoDocumento(d.tipo), d.descricao, tamanhoArquivo(d.tamanho_bytes), `${d.enviado_por} em ${dataBr(dataLocal(d.criado_em))}`,
                mostrarProcesso && d.numero_cnj ? `processo ${d.numero_cnj}` : null].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <Link href={`/documento/${d.id}`} className="text-xs text-destaque hover:underline" aria-label={`Detalhes de ${d.nome_arquivo}`}>Detalhes</Link>
            {d.tipo !== "comprovante_protocolo" && <MostrarAoCliente id={d.id} ligado={!!d.compartilhar_cliente} />}
            {!["comprovante_protocolo", "decisao", "peca"].includes(d.tipo) && <Assinatura d={d} zapsign={zapsign} />}
            {d.tipo !== "comprovante_protocolo" && <Excluir id={d.id} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
