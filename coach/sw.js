// GitHub Pages cannot send the two headers that let Stockfish use every core, so
// this adds them to the watcher page and what it loads. index.html is left alone:
// with them it could no longer show Gato in its frame.
const here = new URL('./', self.location).pathname;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(here)) return;
  if (event.request.mode === 'navigate' && !url.pathname.endsWith('/watch.html')) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.status === 0 || response.status === 304) return response;
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }));
});
