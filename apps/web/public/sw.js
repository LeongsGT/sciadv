// Service worker do app de celular do SciAdv (backlog 15).
// Guarda SÓ arquivos estáticos (código, estilos, ícones) e a página "sem conexão". Respostas com dados
// do escritório (páginas, documentos, API) nunca são guardadas no celular.
const VERSAO = 'sciadv-v1';
const ESTATICOS = ['/offline.html', '/icones/icone-192.png', '/icones/icone-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ESTATICOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Código e estilos com nome versionado: do cache, e guarda os novos.
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icones/')) {
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((resp) => {
      if (resp.ok) { const copia = resp.clone(); caches.open(VERSAO).then((c) => c.put(req, copia)); }
      return resp;
    })));
    return;
  }
  // Páginas: sempre da rede; sem rede, a página "sem conexão".
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
  }
});

// Alertas do escritório (prazo fatal, intimação nova) mostrados como notificação do celular.
self.addEventListener('push', (e) => {
  let m = { titulo: 'SciAdv', corpo: '', url: '/' };
  try { m = { ...m, ...e.data.json() }; } catch { /* mensagem sem JSON */ }
  e.waitUntil(self.registration.showNotification(m.titulo, {
    body: m.corpo, tag: m.tag, data: { url: m.url }, icon: '/icones/icone-192.png', badge: '/icones/icone-192.png', lang: 'pt-BR',
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const alvo = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
    for (const j of janelas) if (j.url.startsWith(self.location.origin)) { j.navigate(alvo); return j.focus(); }
    return self.clients.openWindow(alvo);
  }));
});
