const CACHE = 'nawigacja-v122';
const MAP = 'nawigacja-mapa'; // podkład mapy z odwiedzonych miejsc
const MAP_MAX = 700;
const MAP_HOSTS = ['tiles.openfreemap.org', 'basemaps.cartocdn.com'];
const SHELL = [
  './', 'index.html', 'css/style.css', 'js/mapstyle.js', 'js/app.js', 'js/voice.js', 'js/transit.js', 'js/handoff.js', 'js/altlines.js', 'js/extras.js', 'js/boards.js', 'js/live.js', 'js/shops.js', 'js/traffic.js', 'js/navstyle.js', 'js/navpetal.js', 'js/navtransit.js', 'js/navweather.js', 'js/satellite.js', 'js/home.js', 'js/triptrack.js', 'js/tripfilm.js', 'js/platform.js', 'js/stations.js', 'js/homeweather.js', 'js/capsules.js', 'js/preload.js', 'js/ontrain.js', 'js/walkroute.js', 'js/latertrain.js', 'js/rideon.js', 'js/ridepos.js', 'version.json', 'icons/apps/apple-maps.png', 'icons/apps/petal-maps.png',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // „reload”: komplet plików prosto z serwera, bez mieszania ze starymi
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== MAP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Własne pliki: od razu z pamięci telefonu. Nową wersję instaluje w tle nowy sw.js (inna nazwa CACHE).
async function own(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req.mode === 'navigate' ? 'index.html' : req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) c.put(req, res.clone());
  return res;
}

// Podkład mapy: zapisane fragmenty od razu, brakujące z sieci; opis mapy odświeża się w tle
let puts = 0;
async function mapFile(e) {
  const c = await caches.open(MAP), hit = await c.match(e.request);
  const tile = /\.(pbf|mvt|png|webp)$/.test(new URL(e.request.url).pathname);
  const net = () => fetch(e.request).then(async (res) => {
    if (res.ok) {
      await c.put(e.request, res.clone()).catch(() => {});
      if (++puts % 60 === 0) { const k = await c.keys(); await Promise.all(k.slice(0, Math.max(0, k.length - MAP_MAX)).map((x) => c.delete(x))); }
    }
    return res;
  });
  if (!hit) return net();
  if (!tile) e.waitUntil(net().catch(() => {}));
  return hit;
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (MAP_HOSTS.includes(url.hostname) && !e.request.headers.has('range')) { e.respondWith(mapFile(e)); return; }
  if (url.origin !== self.location.origin || url.searchParams.has('t')) return; // ?t= – sprawdzanie wersji, zawsze z sieci
  e.respondWith(own(e.request));
});

// Dotknięcie powiadomienia otwiera aplikację
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const c = list[0];
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
