import type { Metadata } from "next";
import { CodigoForm } from "./form";

export const metadata: Metadata = { title: "Código de verificação" };

export default function CodigoExterno() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 text-center text-xl font-semibold tracking-tight">Código de verificação</h1>
        <div className="rounded-lg border border-borda bg-superficie p-5"><CodigoForm /></div>
      </div>
    </div>
  );
}
