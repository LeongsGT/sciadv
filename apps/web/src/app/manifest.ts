import type { MetadataRoute } from "next";

/** App de celular (backlog 15): instalar o SciAdv na tela inicial (Android e iPhone). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SciAdv",
    short_name: "SciAdv",
    description: "Prazos, intimações e agenda do escritório.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#111112",
    theme_color: "#2f5bd3",
    lang: "pt-BR",
    icons: [
      { src: "/icones/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icones/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
    // Atalhos no ícone (backlog 299): toque longo no ícone do SciAdv na tela inicial.
    shortcuts: [
      { name: "Agenda de hoje", short_name: "Hoje", url: "/agenda?v=dia", icons: [{ src: "/icones/icone-192.png", sizes: "192x192" }] },
      { name: "Meus prazos", short_name: "Prazos", url: "/prazos", icons: [{ src: "/icones/icone-192.png", sizes: "192x192" }] },
      { name: "Audiências de hoje", short_name: "Audiências", url: "/audiencia", icons: [{ src: "/icones/icone-192.png", sizes: "192x192" }] },
      { name: "Digitalizar documento", short_name: "Digitalizar", url: "/digitalizar", icons: [{ src: "/icones/icone-192.png", sizes: "192x192" }] },
    ],
    // Compartilhar do celular (backlog 295): foto, PDF ou áudio vão para um processo.
    share_target: {
      action: "/compartilhar", method: "POST", enctype: "multipart/form-data",
      params: { title: "titulo", text: "texto", files: [{ name: "arquivos", accept: ["image/*", "application/pdf", "audio/*"] }] },
    },
  };
}
