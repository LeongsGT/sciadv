import type { Metadata } from "next";
import { FormConvite } from "@/components/acesso";

export const metadata: Metadata = { title: "Recebi um convite" };

export default function Convite() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-destaque text-2xl font-bold text-superficie">S</div>
          <h1 className="text-xl font-semibold tracking-tight">Recebi um convite</h1>
          <p className="text-sm text-texto-suave">Use o código que o sócio administrador enviou e crie a sua senha.</p>
        </div>
        <div className="rounded-lg border border-borda bg-superficie p-5">
          <FormConvite />
        </div>
      </div>
    </div>
  );
}
