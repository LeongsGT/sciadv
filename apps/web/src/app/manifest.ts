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
  };
}
