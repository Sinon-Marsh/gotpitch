// Service worker: permite usar la app sin conexión.
// GitHub Actions reemplaza VERSION con el commit en cada publicación.
const VERSION = 'v29';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/audio.js', 'js/notes.js', 'js/pitch.js', 'js/store.js', 'js/refs.js', 'js/analysis.js', 'js/sand.js', 'js/backup.js',
  'icons/icon-192.png', 'icons/icon.svg',
  'fonts/sora-latin-400-normal.woff2', 'fonts/sora-latin-500-normal.woff2', 'fonts/sora-latin-600-normal.woff2',
  'fonts/sora-latin-700-normal.woff2', 'fonts/sora-latin-800-normal.woff2', 'fonts/ibm-plex-mono-latin-400-normal.woff2', 'fonts/ibm-plex-mono-latin-500-normal.woff2', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Red primero (para recibir actualizaciones) y caché si no hay conexión.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(res => {
        if (res.ok && new URL(e.request.url).origin === location.origin) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
