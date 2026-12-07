const CACHE = 'gh-hsk-shell-v86';
const ASSETS = [
  './',
  './index.html',
  './updater.js',
  './version.json',
  './style.css',
  './base.css',
  './app.css',
  './enhancements.css',
  './enhancements.js',
  './vocab_images.js',
  './premium_plus.css',
  './premium_plus.js',
  './learning_plus.js',
  './learning_plus.css',
  './script.js',
  './utils.js',
  './progress.js',
  './streak.js',
  './favorites.js',
  './flashcard.js',
  './statistics.js',
  './settings.js',
  './nav_menu.js',
  './hsk6.js',
  './translation.css',
  './pinyin_chart.css',
  './pinyin_chart.js',
  './ios-layout.css',
  './ios_nav.js',
  './translation.js',
  './translation_data.js',
  './writing.css',
  './writing.js',
  './game/game.css',
  './game/panda_sfx.js',
  './game/panda_art.js',
  './game/pinyin_game.js',
  './game/writing_game.js',
  './game/game_hub.js',
  './radicals_data.js',
  './hanzi-writer.min.js',
  './manifest.json',
  './avatar192.jpg',
  './avatar.jpg'
];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.allSettled(ASSETS.map(url => c.add(url).catch(() => null)))
    )
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k !== CACHE).map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

// Network-First strategy: Always fetch fresh code online, fallback to cache when offline
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const reqUrl = new URL(e.request.url);
  if (reqUrl.origin !== location.origin || reqUrl.pathname.startsWith('/api/')) return;
  if (reqUrl.pathname.endsWith('/version.json') || reqUrl.pathname.endsWith('/sw.js')) return;

  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(response => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE).then(cache => cache.put(e.request, clone));
        }
        return response;
      })
      .catch(() => {
        return caches.match(e.request).then(cached => cached || caches.match('./index.html'));
      })
  );
});
