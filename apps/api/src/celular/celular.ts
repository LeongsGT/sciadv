// Celular, sem banco (backlog 293 e 297). Testado em celular.test.ts.

/** Rota até o endereço no Google Maps, no Waze e no Mapas da Apple. */
export function linksRota(endereco: string) {
  const q = encodeURIComponent(endereco.replace(/\s+/g, ' ').trim());
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${q}`,
    waze: `https://waze.com/ul?q=${q}&navigate=yes`,
    apple: `https://maps.apple.com/?daddr=${q}`,
  };
}

/** Botões da notificação do celular conforme o aviso: prazo (cumprido) ou tarefa (concluir, adiar). */
export function acoesDaNotificacao(a: { prazo_id: string | null; tarefa_id: string | null; nivel: string }) {
  if (a.prazo_id) return [{ action: 'cumprido', title: 'Cumprido' }];
  if (a.tarefa_id) return [{ action: 'concluir', title: 'Concluir' }, { action: 'adiar', title: 'Adiar 1 dia' }];
  return [];
}
