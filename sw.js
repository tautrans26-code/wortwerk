// Wortwerk – Offline-Betrieb als Web-App (Handy).
// VERSION setzt tools/handy_aktualisieren.py bei jeder Veröffentlichung neu; dadurch holt das Handy beim
// nächsten Start mit Netz die neuen Dateien (z. B. eine neue Wortliste) und spielt danach wieder offline.
const VERSION = 'd83c8f1dfef7';
const CACHE = 'wortwerk-' + VERSION;
const DATEIEN = ['./', 'index.html', 'engine.js', 'spiel.js', 'woerter.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(DATEIEN.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys()
    .then(namen => Promise.all(namen.filter(n => n.startsWith('wortwerk-') && n !== CACHE).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (VERSION === 'dev') {   // beim Entwickeln am PC: immer frisch vom Server, Cache nur als Notnagel
    ev.respondWith(fetch(req).catch(() => caches.match(req, { ignoreSearch: true })));
    return;
  }
  ev.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});
