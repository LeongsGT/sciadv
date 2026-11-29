import type { Metadata } from "next";
import Link from "next/link";
import { criarCliente } from "@/app/acoes";
import { FormCliente } from "@/components/clientes";

export const metadata: Metadata = { title: "Novo cliente" };

export default function NovoCliente() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <Link href="/clientes" className="text-sm text-texto-suave hover:underline">← Clientes</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Novo cliente</h1>
        <p className="text-sm text-texto-suave">Só o nome é obrigatório. A qualificação completa preenche procurações e contratos depois.</p>
      </div>
      <div className="rounded-lg border border-borda bg-superficie p-5">
        <FormCliente acao={criarCliente} rotulo="Cadastrar cliente" />
      </div>
    </div>
  );
}
