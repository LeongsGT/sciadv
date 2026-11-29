import type { Metadata } from "next";
import Link from "next/link";
import { ImportarClientes } from "@/components/importar-clientes";

export const metadata: Metadata = { title: "Importar clientes" };

export default function PaginaImportar() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <Link href="/clientes" className="text-sm text-destaque hover:underline">← Clientes</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Importar clientes de planilha</h1>
        <p className="text-sm text-texto-suave">Nada é gravado antes de você conferir a prévia. CPF/CNPJ já cadastrado ou inválido fica de fora, com o motivo.</p>
      </div>
      <ImportarClientes />
    </div>
  );
}
