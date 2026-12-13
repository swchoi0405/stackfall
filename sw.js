// Service worker: lets the game open without a network connection.
// Strategy: network first (always get the newest version when online),
// fall back to the cached copy when offline.
const CACHE = 'stackfall-v12';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './src/main.js',
  './src/touch.js',
  './src/game.js',
  './src/board.js',
  './src/pieces.js',
  './src/render.js',
  './src/input.js',
  './src/audio.js',
  './src/layout.js',
  './src/config.js',
  './src/leaderboard.js',
  './src/rank-ui.js',
  './src/scoring.js',
  './src/versus-net.js',
  './src/versus-ui.js',
  './src/settings.js',
  './src/version.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Remove caches from older Stackfall versions only. Other apps on the same
  // origin (swchoi0405.github.io/other-repo) share this cache storage: leave theirs.
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k.startsWith('stackfall-') && k !== CACHE).map((k) => caches.delete(k))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    // cache: 'no-cache' asks the server whether the file changed instead of
    // reusing the browser's HTTP cache (GitHub Pages keeps files up to 10 min),
    // so a new deploy shows up on the next reload.
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        // Only cache complete, same-origin 200 responses (not 206 partial or opaque ones).
        if (res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html')))
  );
});
