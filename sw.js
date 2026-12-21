const CACHE = 'nawigacja-v106';
const SHELL = [
  './', 'index.html', 'css/style.css', 'js/mapstyle.js', 'js/app.js', 'js/voice.js', 'js/transit.js', 'js/handoff.js', 'js/altlines.js', 'js/extras.js', 'js/boards.js', 'js/live.js', 'js/shops.js', 'js/traffic.js', 'js/navstyle.js', 'js/navpetal.js', 'js/navtransit.js', 'js/navweather.js', 'js/satellite.js', 'js/home.js', 'js/triptrack.js', 'js/tripfilm.js', 'js/platform.js', 'js/stations.js', 'js/homeweather.js', 'js/capsules.js', 'version.json', 'icons/apps/apple-maps.png', 'icons/apps/petal-maps.png',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Własne pliki: najpierw sieć, potem pamięć podręczna. Zewnętrzne (mapy, trasy) — bez zmian.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});

// Dotknięcie powiadomienia otwiera aplikację
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const c = list[0];
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
