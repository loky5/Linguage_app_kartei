// Service worker di Kartei: mette in cache tutto il necessario al primo avvio
// così l'app funziona completamente offline da quel momento in poi.
//
// IMPORTANTE PER GLI AGGIORNAMENTI FUTURI: ogni volta che pubblichi una nuova
// versione dei file (app.js, styles.css, ecc.), incrementa il numero qui sotto
// (v2 -> v3 -> v4...). È l'UNICO modo per far sì che Safari/iOS si accorga che
// c'è qualcosa di nuovo da scaricare: se questo file resta identico, il telefono
// continua a usare per sempre i file vecchi già salvati in cache, anche se sul
// sito pubblicato i file sono già stati aggiornati.

const CACHE_NAME = 'kartei-cache-v22';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './fonts.css',
  './app.js',
  './app-2.js',
  './manifest.json',
  './data/seed-data.js',
  './data/seed-01.js',
  './data/seed-02.js',
  './data/seed-03.js',
  './data/seed-04.js',
  './data/seed-05.js',
  './data/seed-06.js',
  './data/seed-07.js',
  './data/seed-08.js',
  './data/seed-09.js',
  './data/seed-10.js',
  './data/seed-11.js',
  './data/seed-12.js',
  './data/seed-13.js',
  './data/seed-14.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-192-maskable.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png',
];

// Font Plus Jakarta Sans (da jsDelivr): salvato a parte, così se la rete
// non lo raggiunge l'installazione non fallisce (si usa il font di sistema).
const FONT_URL = 'https://cdn.jsdelivr.net/npm/@fontsource-variable/plus-jakarta-sans@5.0.22/files/plus-jakarta-sans-latin-wght-normal.woff2';

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // cache: 'reload' = scarica sempre dalla rete, ignorando la cache del browser
      // (GitHub Pages tiene i file in cache 10 minuti: senza questo si rischia di
      // salvare nella nuova versione i file vecchi).
      .then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' })))
        .then(() => cache.add(new Request(FONT_URL, { mode: 'cors' })).catch(() => {})))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Strategia: cache-first per tutto ciò che è nell'app (offline-first).
// Se una risorsa non è in cache, prova la rete e, se disponibile, la salva per la prossima volta.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request)
        .then(response => {
          if (response && response.status === 200 && (response.type === 'basic' || response.type === 'cors')) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => cached);
    })
  );
});
