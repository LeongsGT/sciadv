"use client";

import { useEffect } from "react";

/** Registra o service worker do app de celular (backlog 15). Só em https ou localhost, e fora do modo de desenvolvimento. */
export function RegistrarApp() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => undefined);
  }, []);
  return null;
}
