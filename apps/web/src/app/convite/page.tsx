import type { Metadata } from "next";
import { FormConvite } from "@/components/acesso";
import { TelaAcesso } from "@/components/tela-acesso";

export const metadata: Metadata = { title: "Recebi um convite" };

export default function Convite() {
  return (
    <TelaAcesso titulo="Recebi um convite" subtitulo="Use o código que o sócio administrador enviou e crie a sua senha.">
      <FormConvite />
    </TelaAcesso>
  );
}
