import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FormCriarConta } from "@/components/acesso";
import { TelaAcesso } from "@/components/tela-acesso";
import { apiPublica } from "@/lib/api";

export const metadata: Metadata = { title: "Criar conta" };

/** Criar conta sem convite: a conta espera a aprovação de um sócio administrador (0.9.7). */
export default function CriarConta() {
  return (
    <Suspense>
      <Conteudo />
    </Suspense>
  );
}

async function Conteudo() {
  const s = await apiPublica.situacao().catch(() => null);
  if (s && !s.podePedirAcesso) {
    return (
      <TelaAcesso titulo="Criar conta" subtitulo="Neste servidor, a conta nova não é criada por aqui.">
        <p className="text-sm">
          {s.podeCriarEscritorio
            ? "Ainda não há escritório neste servidor. Comece pelo primeiro acesso, que cria o escritório e a conta do sócio administrador."
            : "Este servidor tem mais de um escritório. Peça um convite ao sócio administrador do seu."}
        </p>
        <div className="mt-4 flex flex-col gap-2 text-center text-sm">
          {s.podeCriarEscritorio && <Link href="/comecar" className="font-medium text-destaque hover:underline">Primeiro acesso: criar o escritório</Link>}
          <Link href="/entrar" className="text-texto-suave hover:text-texto hover:underline">Voltar para a entrada</Link>
        </div>
      </TelaAcesso>
    );
  }
  return (
    <TelaAcesso titulo="Criar conta" subtitulo="Preencha seus dados. Um sócio do escritório aprova o acesso e escolhe o seu papel.">
      <FormCriarConta />
    </TelaAcesso>
  );
}
