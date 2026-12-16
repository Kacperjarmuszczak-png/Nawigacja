'use strict';

/* =========================================================
   Nawigacja — minimalistyczna nawigacja PWA
   Mapa: MapLibre + CARTO (OSM) · Trasy: OSRM · Szukanie: Nominatim
   ========================================================= */

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

const store = {
  get(k, d) {
    try { const v = localStorage.getItem('nav.' + k); return v === null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) { try { localStorage.setItem('nav.' + k, JSON.stringify(v)); } catch {} },
};

// Kolor aplikacji = punktualność: zielony (na czas), żółty (lekkie opóźnienie), czerwony (duże)
const ACCENTS = {
  green:  { name: 'Na czas', c: '#30d158', light: '#b9f5c8' },
  yellow: { name: 'Lekkie opóźnienie', c: '#ffcc00', light: '#fff0a6' },
  red:    { name: 'Duże opóźnienie', c: '#ff453a', light: '#ffc0bb' },
};
// „3 t. 4” (PKP PLK) -> „peron 3, tor 4”
function fmtTrack(t, cap) {
  if (!t) return '';
  const m = String(t).match(/^\s*(\w+)\s*t\.\s*(\w+)\s*$/);
  const s = m ? `peron ${m[1]}, tor ${m[2]}` : `peron/tor ${t}`;
  return cap ? s[0].toUpperCase() + s.slice(1) : s;
}
function delayLevel(min) { return min == null || min <= 1 ? 'green' : min <= 5 ? 'yellow' : 'red'; }

const settings = {
  accent: 'green',
  voice: store.get('voice', true),
  notif: store.get('notif', false),
  view: store.get('view2', 'map'),
};
const accent = () => ACCENTS[settings.accent];

const ROUTERS = {
  car: 'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
  bike: 'https://routing.openstreetmap.de/routed-bike/route/v1/driving/',
  foot: 'https://routing.openstreetmap.de/routed-foot/route/v1/driving/',
};
const NOMINATIM = 'https://nominatim.openstreetmap.org/';
const STYLES = {
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
};
const DEFAULT_CENTER = { lat: 52.2297, lon: 21.0122 }; // Warszawa

const state = {
  here: null,     // {lat, lon, acc, heading, speed}
  dest: null,     // {name, sub, lat, lon}
  from: null,     // null = moja lokalizacja
  pick: 'to',     // które pole wybieramy
  mode: store.get('mode', 'transit'),
  filter: 'all',  // filtr komunikacji
  when: null,     // null = teraz, inaczej Date
  arriveBy: false,
  trip: null,     // wybrane połączenie komunikacji
  route: null,
  nav: null,
  map: null,
  mapReady: false,
  follow: false,
  meMarker: null,
  destMarker: null,
  routeReq: 0,
};

/* ---------------- Formatowanie ---------------- */

function fmtDist(m) {
  if (m < 995) {
    const r = m < 100 ? Math.max(0, Math.round(m / 5) * 5) : Math.round(m / 10) * 10;
    return { v: String(r), u: 'm', s: `${r} m` };
  }
  const km = m / 1000;
  const v = (km < 10 ? km.toFixed(1) : km.toFixed(0)).replace('.', ',');
  return { v, u: 'km', s: `${v} km` };
}

function fmtDur(sec) {
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return { v: String(min), u: 'min', s: `${min} min` };
  const h = Math.floor(min / 60), m = min % 60;
  return { v: `${h}:${String(m).padStart(2, '0')}`, u: 'godz.', s: m ? `${h} godz. ${m} min` : `${h} godz.` };
}

function fmtClock(date) {
  return date.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
}

function sayDist(m) {
  if (m < 1000) {
    const r = m >= 200 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10;
    return `${r} metrów`;
  }
  const half = Math.round(m / 500) / 2;
  if (Number.isInteger(half)) {
    if (half === 1) return 'kilometr';
    if (half >= 2 && half <= 4) return `${half} kilometry`;
    return `${half} kilometrów`;
  }
  return `${String(half).replace('.', ',')} kilometra`;
}

function haversine(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function angDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/* ---------------- Ikony ---------------- */

const ICONS = {
  straight: '<path d="M12 20.5V4.5M6.5 10 12 4.5 17.5 10"/>',
  right: '<path d="M7 20.5v-8a5 5 0 0 1 5-5h7.5M15 3l4.5 4.5L15 12"/>',
  left: '<path d="M17 20.5v-8a5 5 0 0 0-5-5H4.5M9 3 4.5 7.5 9 12"/>',
  'slight right': '<path d="M8 20.5v-6.5L16.5 5.5M10.5 5h6.5v6.5"/>',
  'slight left': '<path d="M16 20.5v-6.5L7.5 5.5M13.5 5H7v6.5"/>',
  'sharp right': '<path d="M8 3.5v12l8.5-8.5M16.5 13.5V7H10"/>',
  'sharp left': '<path d="M16 3.5v12L7.5 7M7.5 13.5V7H14"/>',
  uturn: '<path d="M16.5 20.5V10a4.5 4.5 0 0 0-9 0v6.5M3.5 12.5l4 4 4-4"/>',
  roundabout: '<circle cx="12" cy="10" r="4"/><path d="M12 21v-7M14.9 7.2 19 3M14.5 3H19v4.5"/>',
  arrive: '<path d="M12 21.5s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10.5" r="2.3"/>',
  merge: '<path d="M8 20.5V15l8-6V4M12 4h4v4M16 20.5V15l-2.5-1.9"/>',
  fork: '<path d="M12 20.5V13l-5-6M12 13l5-6M4.5 8V4.5H8M19.5 8V4.5H16"/>',
  tram: '<rect x="6" y="5" width="12" height="13" rx="3"/><path d="M6 12h12M9 18l-2 3M15 18l2 3M9 2.5h6M12 2.5V5"/>',
  bus: '<rect x="5" y="3.5" width="14" height="15" rx="3"/><path d="M5 11h14M8 18.5V21M16 18.5V21M8.5 15h.5M15 15h.5"/>',
  metro: '<circle cx="12" cy="12" r="8.5"/><path d="M8.2 16V8.2l3.8 5 3.8-5V16"/>',
  rail: '<rect x="6" y="3" width="12" height="14.5" rx="3.5"/><path d="M6 10.5h12M9 17.5 7 21M15 17.5l2 3.5M9.5 14h.5M14 14h.5"/>',
  walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="M10 21l2.2-6.5L15 17v4M12.2 14.5 11 9.5l-3.5 2V15M11 9.5l3.2-1.5L16 11.5l2.5 1"/>',
  alight: '<path d="M9 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H9M13 8l4 4-4 4M17 12H9"/>',
};
// Gładka ścieżka przez punkty (krzywe przez środki odcinków)
function smoothPath(c, pts) {
  c.beginPath();
  if (!pts.length) return;
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    c.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const l = pts[pts.length - 1];
  c.lineTo(l[0], l[1]);
}

const svgIcon = (k) => `<svg viewBox="0 0 24 24">${ICONS[k] || ICONS.straight}</svg>`;

const UI_ICONS = {
  pin: '<path d="M12 21s-6-5.5-6-10.5a6 6 0 0 1 12 0C18 15.5 12 21 12 21z"/><circle cx="12" cy="10.5" r="2" class="fill"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  voiceOn: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  voiceOff: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  map: '<path d="M9 4.5 3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z"/><path d="M9 4.5v13M15 6.5v13"/>',
  focus: '<path d="M12 3.5 19 20l-7-3.5L5 20z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
};
const uiIcon = (k) => `<svg viewBox="0 0 24 24">${UI_ICONS[k]}</svg>`;

/* ---------------- Toast ---------------- */

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ---------------- Akcent ---------------- */

function applyAccent() {
  const a = accent();
  document.documentElement.style.setProperty('--accent', a.c);
  document.documentElement.style.setProperty('--accent-light', a.light);
  // ciemny napis na zielonym/żółtym, biały na czerwonym – zawsze czytelny
  document.documentElement.style.setProperty('--on-accent', settings.accent === 'red' ? '#ffffff' : settings.accent === 'yellow' ? '#1d1600' : '#04140a');
  if (state.mapReady && state.map.getLayer('route-line')) {
    state.map.setPaintProperty('route-glow', 'line-color', a.c);
    state.map.setPaintProperty('route-line', 'line-color', a.c);
    state.map.setPaintProperty('route-core', 'line-color', a.light);
  }
  if (state.mapReady && state.map.getLayer('lane-target')) {
    for (const [id, prop] of [['lane-target', 'fill-color']]) state.map.setPaintProperty(id, prop, a.c);
  }
}

/* ---------------- Mapa ---------------- */


async function initMap() {
  if (!window.maplibregl) { console.warn('MapLibre niedostępne'); return; }
  let style = STYLES.dark;
  try { style = await loadNightStyle(); } catch (e) { console.warn('Styl nocny niedostępny, używam zapasowego', e); }
  let map;
  try {
    map = new maplibregl.Map({
      container: 'map',
      style,
      center: [DEFAULT_CENTER.lon, DEFAULT_CENTER.lat],
      zoom: 12,
      attributionControl: { compact: true },
      maxPitch: 82,
    });
  } catch (e) {
    console.warn('Mapa nie wystartowała', e);
    return;
  }
  state.map = map;
  if (typeof attachPoiIcons === 'function') attachPoiIcons(map);
  if (state.here) { map.jumpTo({ center: [state.here.lon, state.here.lat], zoom: 15 }); updateMeMarker(); if (!state.route) setFollow(true); }
  map.on('pitchend', () => $('#btn-3d').classList.toggle('active', map.getPitch() > 10));
  map.on('style.load', () => {
    state.mapReady = true;
    addRouteLayers();
    if (typeof addTransitLayers === 'function') addTransitLayers();
    decorateStyle();
    if (state.route) setRouteOnMap(state.route);
  });
  map.on('error', (e) => console.warn('map:', e && e.error ? e.error.message : e));
  map.on('dragstart', () => setFollow(false));
  setupLongPress(map);
  // iOS ustala ostateczny rozmiar ekranu chwilę po starcie aplikacji z ekranu głównego
  const fit = () => map.resize();
  [100, 400, 1200].forEach((t) => setTimeout(fit, t));
  addEventListener('orientationchange', () => setTimeout(fit, 300));
  addEventListener('pageshow', fit);
  window.visualViewport?.addEventListener('resize', fit);
}

function addRouteLayers() {
  const map = state.map, a = accent();
  if (map.getSource('route')) return;
  map.addSource('route', { type: 'geojson', data: emptyFC() });
  map.addLayer({
    id: 'route-glow', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': a.c, 'line-width': 18, 'line-blur': 12, 'line-opacity': 0.55 },
  });
  map.addLayer({
    id: 'route-line', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': a.c, 'line-width': 7 },
  });
  map.addLayer({
    id: 'route-core', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': a.light, 'line-width': 2, 'line-opacity': 0.9 },
  });
}

// Nocny klimat: granatowe tło, budynki 3D, niebo
function decorateStyle() {
  const map = state.map;
  try {
    const st = map.getStyle();
    const layers = st.layers || [];
    const own = st.metadata && st.metadata.nawigacja;
    if (!own) for (const l of layers) {
      if (l.type === 'background') map.setPaintProperty(l.id, 'background-color', '#121827');
      if (l['source-layer'] === 'water' && l.type === 'fill') map.setPaintProperty(l.id, 'fill-color', '#0b1220');
    }
    const bl = layers.find((l) => l['source-layer'] === 'building');
    const firstSymbol = layers.find((l) => l.type === 'symbol');
    if (bl && !map.getLayer('buildings-3d')) {
      map.addLayer({
        id: 'buildings-3d', type: 'fill-extrusion', source: bl.source, 'source-layer': 'building', minzoom: 14,
        paint: {
          'fill-extrusion-color': own
            ? ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], ['get', 'height'], 12], 0, '#4a4468', 80, '#5d5688']
            : ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], ['get', 'height'], 12], 0, '#1f2638', 60, '#2c3550'],
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, ['coalesce', ['get', 'render_height'], ['get', 'height'], 12]],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
          'fill-extrusion-opacity': 0.92,
        },
      }, firstSymbol ? firstSymbol.id : undefined);
    }
  } catch (e) { console.warn('styl', e); }
  try {
    map.setSky?.({
      'sky-color': '#0a1022', 'horizon-color': '#3a4258', 'fog-color': '#2c3242',
      'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.35,
    });
  } catch {}
}

const emptyFC = () => ({ type: 'FeatureCollection', features: [] });

function setRouteOnMap(route) {
  if (!state.mapReady) return;
  const src = state.map.getSource('route');
  if (!src) return;
  src.setData(route ? { type: 'Feature', geometry: { type: 'LineString', coordinates: route.coords }, properties: {} } : emptyFC());
}

function fitRoute(route) {
  if (!state.map) return;
  const b = new maplibregl.LngLatBounds();
  route.coords.forEach((c) => b.extend(c));
  const sheet = $('#sheet-route');
  const wide = innerWidth >= 700;
  state.map.fitBounds(b, {
    padding: {
      top: typeof topPad === 'function' ? topPad() : 80,
      bottom: wide ? 60 : (sheet.offsetHeight || 300) + 40,
      left: wide ? 440 : 40,
      right: 70,
    },
    duration: 900, pitch: 0, bearing: 0, maxZoom: 16,
  });
}

function updateMeMarker() {
  if (!state.map || !state.here) return;
  if (!state.meMarker) {
    const el = document.createElement('div');
    el.className = 'me-wrap';
    el.innerHTML = '<div class="me-cone"></div><div class="me-dot"></div>';
    state.meMarker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([state.here.lon, state.here.lat]).addTo(state.map);
  } else if (!cam.active) {
    state.meMarker.setLngLat([state.here.lon, state.here.lat]);
  }
  updateHeadingCone();
}

/* ---------------- Kamera „za kierunkiem” (mapa obraca się jak jedziesz) ---------------- */

const cam = {
  headingUp: store.get('headingUp', true),
  gps: null, compass: null, course: null, lastFix: null,
  tLat: 0, tLon: 0, pLat: 0, pLon: 0, active: false, raf: 0,
};
const normDeg = (a) => ((a % 360) + 360) % 360;
const degDiff = (a, b) => ((b - a + 540) % 360) - 180;
// kierunek: kurs z GPS w ruchu, z kompasu na postoju, ostatecznie z dwóch kolejnych pozycji
function currentHeading() {
  const h = state.here;
  if (h && h.speed != null && h.speed > 1.4 && cam.gps != null) return cam.gps;
  if (h && h.speed != null && h.speed > 1.4 && cam.course != null) return cam.course;
  if (cam.compass != null) return cam.compass;
  return cam.gps ?? cam.course;
}
function onFixHeading(p) {
  const c = p.coords;
  cam.gps = c.heading != null && !Number.isNaN(c.heading) && c.speed > 1.4 ? c.heading : null;
  const now = { lat: c.latitude, lon: c.longitude };
  if (cam.lastFix) {
    const d = haversine(cam.lastFix, now);
    if (d > 8) {
      const y = Math.sin((now.lon - cam.lastFix.lon) * Math.PI / 180) * Math.cos(now.lat * Math.PI / 180);
      const x = Math.cos(cam.lastFix.lat * Math.PI / 180) * Math.sin(now.lat * Math.PI / 180) - Math.sin(cam.lastFix.lat * Math.PI / 180) * Math.cos(now.lat * Math.PI / 180) * Math.cos((now.lon - cam.lastFix.lon) * Math.PI / 180);
      cam.course = normDeg(Math.atan2(y, x) * 180 / Math.PI);
      cam.lastFix = now;
    }
  } else cam.lastFix = now;
  cam.tLat = now.lat; cam.tLon = now.lon;
  if (!cam.pLat) { cam.pLat = now.lat; cam.pLon = now.lon; }
}
function updateHeadingCone() {
  const m = state.meMarker;
  if (!m) return;
  const h = currentHeading();
  m.getElement().classList.toggle('has-heading', h != null && !state.nav);
  if (h != null) m.setRotation(h);
}
function camFollowing() {
  return state.follow && state.map && state.here && !state.nav && !state.route && !document.body.classList.contains('planning');
}
function camLoop() {
  cam.raf = requestAnimationFrame(camLoop);
  const map = state.map;
  cam.active = camFollowing();
  if (!cam.active || !cam.tLat) return;
  if (map.isMoving() || map.isEasing?.()) { cam.pLat = cam.tLat; cam.pLon = cam.tLon; return; }
  // płynne dojście do nowej pozycji i obrotu
  cam.pLat += (cam.tLat - cam.pLat) * 0.12;
  cam.pLon += (cam.tLon - cam.pLon) * 0.12;
  const h = cam.headingUp ? currentHeading() : null;
  const b0 = map.getBearing();
  const target = h != null ? h : cam.headingUp ? b0 : 0;
  const db = degDiff(b0, target);
  const c = map.getCenter();
  const dc = Math.abs(c.lat - cam.pLat) + Math.abs(c.lng - cam.pLon);
  if (Math.abs(db) < 0.4 && dc < 2e-7) return;
  const bearing = Math.abs(db) < 0.4 ? target : b0 + db * 0.14;
  map.jumpTo({ center: [cam.pLon, cam.pLat], bearing });
  state.meMarker?.setLngLat([cam.pLon, cam.pLat]);
}
function onCompass(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
  else if (e.absolute && typeof e.alpha === 'number') h = 360 - e.alpha;
  if (h == null) return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  h = normDeg(h + so);
  // wygładzanie drgań kompasu
  cam.compass = cam.compass == null ? h : normDeg(cam.compass + degDiff(cam.compass, h) * 0.25);
  updateHeadingCone();
}
let compassOn = false;
function startCompass() {
  if (compassOn) return;
  const go = () => {
    compassOn = true;
    addEventListener('deviceorientationabsolute', onCompass);
    addEventListener('deviceorientation', onCompass);
  };
  // iPhone pyta o zgodę na kompas – tylko po stuknięciu
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then((r) => { if (r === 'granted') go(); }).catch(() => {});
  } else go();
}
function setLocateIcon() {
  $('#btn-locate').classList.toggle('heading', state.follow && cam.headingUp);
}

function setDestMarker(p) {
  if (!state.map) return;
  if (state.destMarker) { state.destMarker.remove(); state.destMarker = null; }
  if (!p) return;
  const el = document.createElement('div');
  el.className = 'dest-pin';
  state.destMarker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] }).setLngLat([p.lon, p.lat]).addTo(state.map);
}

function setFollow(on) {
  state.follow = on;
  $('#btn-locate').classList.toggle('following', on);
  if (typeof setLocateIcon === 'function') setLocateIcon();
}

function setupLongPress(map) {
  let timer = null, start = null;
  const canvas = map.getCanvasContainer();
  const cancel = () => { clearTimeout(timer); timer = null; };
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || state.nav) return cancel();
    const t = e.touches[0];
    const r = canvas.getBoundingClientRect();
    start = { x: t.clientX, y: t.clientY, px: t.clientX - r.left, py: t.clientY - r.top };
    cancel();
    timer = setTimeout(() => {
      const ll = map.unproject([start.px, start.py]);
      navigator.vibrate?.(10);
      pickPoint(ll.lat, ll.lng);
    }, 550);
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (!timer || !start) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) cancel();
  }, { passive: true });
  canvas.addEventListener('touchend', cancel);
  map.on('contextmenu', (e) => { if (!state.nav) pickPoint(e.lngLat.lat, e.lngLat.lng); });
}

async function pickPoint(lat, lon) {
  const place = { name: 'Wybrane miejsce', sub: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon };
  selectDest(place, false);
  try {
    const p = new URLSearchParams({ format: 'jsonv2', lat, lon, zoom: 18, addressdetails: 1, 'accept-language': 'pl' });
    const r = await fetch(NOMINATIM + 'reverse?' + p);
    const data = await r.json();
    if (data && data.display_name && state.dest === place) {
      const f = fromNominatim(data);
      place.name = f.name; place.sub = f.sub;
      $('#dest-name').textContent = place.name;
      $('#dest-addr').textContent = place.sub;
      updatePlanner();
    }
  } catch {}
}

/* ---------------- Geolokalizacja ---------------- */

let geoWatch = null, geoWarned = false;
function startGeo() {
  if (!('geolocation' in navigator) || geoWatch !== null) return;
  geoWatch = navigator.geolocation.watchPosition(
    (p) => {
      const first = !state.here;
      state.here = {
        lat: p.coords.latitude, lon: p.coords.longitude,
        acc: p.coords.accuracy, heading: p.coords.heading, speed: p.coords.speed,
      };
      onFixHeading(p);
      updateMeMarker();
      updateWeather();
      if (first && !$('#sheet-home').hidden) renderHome();
      if (first && state.map && !state.route) {
        state.map.flyTo({ center: [state.here.lon, state.here.lat], zoom: 15, duration: 1200 });
        setFollow(true);
      }
      onNavFix();
    },
    (err) => {
      if (!geoWarned) {
        geoWarned = true;
        toast(err.code === 1 ? 'Brak dostępu do lokalizacji — włącz go w ustawieniach' : 'Nie udało się ustalić lokalizacji');
      }
      if (err.code === 1) { navigator.geolocation.clearWatch(geoWatch); geoWatch = null; }
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
  );
}

function origin() {
  if (state.from) return state.from;
  if (state.here) return state.here;
  if (state.map) { const c = state.map.getCenter(); return { lat: c.lat, lon: c.lng, approx: true }; }
  return { ...DEFAULT_CENTER, approx: true };
}

/* ---------------- Wyszukiwanie ---------------- */

const searchInput = $('#search-input');
let searchTimer, searchAbort;

function fromNominatim(r) {
  const parts = (r.display_name || '').split(', ');
  const a = r.address || {};
  const name = r.name || [a.road, a.house_number].filter(Boolean).join(' ') || parts[0];
  const city = a.city || a.town || a.village || a.municipality || a.county || '';
  const street = [a.road, a.house_number].filter(Boolean).join(' ');
  let sub = [street !== name ? street : '', city].filter(Boolean).join(', ');
  if (!sub) sub = parts.slice(1, 3).join(', ');
  // miasto/miejscowość (nie konkretny adres) – komunikacja kończy się wtedy na dworcu
  const settle = ['city', 'town', 'village', 'municipality', 'hamlet'].includes(r.addresstype)
    || (r.category === 'place' || r.class === 'place') && ['city', 'town', 'village', 'hamlet'].includes(r.type)
    || (r.type === 'administrative' && !a.road)
    || (!a.road && !a.house_number && name === city);
  return { name, sub, lat: +r.lat, lon: +r.lon, settle: !!settle };
}

function getRecents() { return store.get('recents', []); }
function addRecent(p) {
  const list = getRecents().filter((r) => !(Math.abs(r.lat - p.lat) < 1e-5 && Math.abs(r.lon - p.lon) < 1e-5));
  list.unshift({ name: p.name, sub: p.sub, lat: p.lat, lon: p.lon, settle: p.settle || undefined });
  store.set('recents', list.slice(0, 8));
}

function resultItem(p, recent) {
  const b = document.createElement('button');
  b.className = 'result';
  const d = state.here ? fmtDist(haversine(state.here, p)).s : '';
  b.innerHTML = `
    <span class="r-icon ${recent ? 'recent' : ''}">${uiIcon(recent ? 'clock' : 'pin')}</span>
    <span class="r-text"><span class="r-main"><div class="r-name"></div><div class="r-sub"></div></span><span class="r-dist">${d}</span></span>`;
  b.querySelector('.r-name').textContent = p.name;
  b.querySelector('.r-sub').textContent = p.sub || '';
  b.addEventListener('click', () => { searchInput.blur(); choosePlace(p); });
  return b;
}

function renderRecents() {
  const box = $('#results');
  box.innerHTML = '';
  if (state.pick === 'from') {
    const me = document.createElement('button');
    me.className = 'result';
    me.innerHTML = `<span class="r-icon me">${uiIcon('focus')}</span><span class="r-text"><span class="r-main"><div class="r-name">Moja lokalizacja</div><div class="r-sub">${state.here ? 'GPS' : 'Brak sygnału GPS'}</div></span></span>`;
    me.addEventListener('click', () => { searchInput.blur(); choosePlace(null); });
    box.appendChild(me);
  }
  const rec = getRecents();
  if (!rec.length) return;
  const t = document.createElement('div');
  t.className = 'section-title';
  t.textContent = 'Ostatnie';
  box.appendChild(t);
  rec.forEach((p) => box.appendChild(resultItem(p, true)));
}

function renderResults(list, msg) {
  const box = $('#results');
  box.innerHTML = '';
  box.classList.remove('has-recents');
  if (!list.length) {
    box.innerHTML = `<div class="empty">${msg || 'Brak wyników'}</div>`;
    return;
  }
  list.forEach((p) => box.appendChild(resultItem(p, false)));
}

// OSM ma ten sam dworzec kilka razy (punkt stacji, budynek, peron) – zostaw jeden
function dedupePlaces(list) {
  const out = [];
  for (const p of list) {
    const key = p.name.toLowerCase();
    if (!out.some((o) => o.name.toLowerCase() === key && haversine(o, p) < 400)) out.push(p);
  }
  return out;
}

async function search(q) {
  searchAbort?.abort();
  searchAbort = new AbortController();
  const c = state.here || origin();
  const p = new URLSearchParams({ q, format: 'jsonv2', addressdetails: 1, limit: 8, 'accept-language': 'pl' });
  p.set('viewbox', [c.lon - 0.6, c.lat + 0.4, c.lon + 0.6, c.lat - 0.4].join(','));
  try {
    const r = await fetch(NOMINATIM + 'search?' + p, { signal: searchAbort.signal });
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    renderResults(dedupePlaces(data.map(fromNominatim)));
  } catch (e) {
    if (e.name !== 'AbortError') renderResults([], 'Brak połączenia z wyszukiwarką');
  }
}

let sheetBeforePicker = null;
function openPicker(which) {
  state.pick = which;
  sheetBeforePicker = visibleSheet();
  searchInput.value = '';
  $('#search-clear').hidden = true;
  searchInput.placeholder = which === 'from' ? 'Skąd?' : which === 'to' ? 'Szukaj miejsc i adresów' : which === 'fav:home' ? 'Adres domu' : which === 'fav:work' ? 'Adres pracy' : 'Dodaj ulubione miejsce';
  renderRecents();
  showSheet('#sheet-search');
  document.body.classList.add('picking');
  setTimeout(() => searchInput.focus(), 50);
}
function closePicker() {
  document.body.classList.remove('picking');
  searchInput.blur();
  showSheet(sheetBeforePicker);
}
function choosePlace(p) {
  document.body.classList.remove('picking');
  if (state.pick.startsWith('fav:')) {
    if (p) saveFav(state.pick.slice(4), p);
    showSheet(null);
    return;
  }
  if (p) addRecent(p);
  if (state.pick === 'from') state.from = p;
  else state.dest = p;
  updatePlanner();
  showSheet(null);
  plan();
}
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  $('#search-clear').hidden = !q;
  if (q.length < 3) { searchAbort?.abort(); renderRecents(); return; }
  searchTimer = setTimeout(() => search(q), 380);
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { clearTimeout(searchTimer); const q = searchInput.value.trim(); if (q) search(q); }
});
$('#search-clear').addEventListener('click', () => {
  searchInput.value = ''; $('#search-clear').hidden = true; renderRecents(); searchInput.focus();
});
$('#search-cancel').addEventListener('click', closePicker);

/* ---------------- Arkusze ---------------- */

const SHEETS = ['#sheet-home', '#sheet-search', '#sheet-route', '#sheet-settings', '#sheet-time', '#sheet-transit', '#sheet-trip', '#sheet-stops', '#sheet-board', '#sheet-shops'];
function showSheet(id) {
  if (!id && !state.nav) id = '#sheet-home';
  SHEETS.forEach((s) => { $(s).hidden = s !== id; });
  document.body.classList.toggle('has-sheet', !!id && id !== '#sheet-search');
  if (id === '#sheet-home') renderHome();
  requestAnimationFrame(updateSheetVar);
}
function updateSheetVar() {
  const v = visibleSheet();
  const h = v && v !== '#sheet-search' ? $(v).getBoundingClientRect().height : 0;
  document.documentElement.style.setProperty('--sheet-h', h + 'px');
  // przyciski mapy nie mogą wjeżdżać na panel planowania ani na wyspę u góry
  const fab = $('.fab-stack');
  if (fab) {
    const pl = document.body.classList.contains('planning') ? $('.planner') : null;
    const pr = pl && pl.getBoundingClientRect();
    const top = pr && pr.height ? pr.bottom : 60;
    const sheetTop = innerHeight - h;
    fab.classList.toggle('squeezed', !!pl && sheetTop - top < fab.offsetHeight + 30);
  }
}
addEventListener('resize', () => requestAnimationFrame(updateSheetVar));
if ('ResizeObserver' in window) {
  const ro = new ResizeObserver(updateSheetVar);
  SHEETS.forEach((s) => ro.observe($(s)));
}
function visibleSheet() { return SHEETS.find((s) => !$(s).hidden) || null; }

/* ---------------- Panel startowy ---------------- */

const FAV_ICONS = {
  home: '<path d="M4 11.2 12 4.5l8 6.7V20h-5.6v-5.2H9.6V20H4z" class="fill"/>',
  work: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.6" class="fill"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5"/>',
  extra: '<path d="M12 4l2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z" class="fill"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
};
function getFavs() { return Object.assign({ home: null, work: null, extra: [] }, store.get('favs', {})); }
function saveFav(key, p) {
  const f = getFavs();
  const v = { name: p.name, sub: p.sub, lat: p.lat, lon: p.lon, settle: p.settle || undefined };
  if (key === 'home' || key === 'work') f[key] = v;
  else if (key === 'new') f.extra = [...f.extra, v].slice(-6);
  else if (key.startsWith('x')) f.extra[+key.slice(1)] = v;
  store.set('favs', f);
  toast('Zapisano w ulubionych', 1500);
}
const etaCache = new Map();
async function favEta(p, el) {
  if (!state.here) return;
  const key = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  if (etaCache.has(key)) { el.textContent = etaCache.get(key); return; }
  try {
    const url = `${ROUTERS.car}${state.here.lon},${state.here.lat};${p.lon},${p.lat}?overview=false`;
    const d = await (await fetch(url)).json();
    const sec = d.routes && d.routes[0] ? d.routes[0].duration : null;
    if (sec == null) return;
    const m = Math.max(1, Math.round(sec / 60));
    const txt = m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
    etaCache.set(key, txt);
    el.textContent = txt;
  } catch {}
}

function favButton(cls, label, sub, icon, onTap, onHold) {
  const b = document.createElement('button');
  b.className = 'fav ' + cls;
  b.innerHTML = `<span class="fav-c"><svg viewBox="0 0 24 24">${icon}</svg></span><span class="fav-n"></span><span class="fav-s"></span>`;
  b.querySelector('.fav-n').textContent = label;
  b.querySelector('.fav-s').textContent = sub;
  let t = null, held = false;
  const start = () => { held = false; t = setTimeout(() => { held = true; navigator.vibrate?.(10); onHold && onHold(); }, 600); };
  const end = () => clearTimeout(t);
  b.addEventListener('touchstart', start, { passive: true });
  b.addEventListener('touchend', end);
  b.addEventListener('touchmove', end, { passive: true });
  b.addEventListener('contextmenu', (e) => { e.preventDefault(); onHold && onHold(); held = true; });
  b.addEventListener('click', () => { if (!held) onTap(); held = false; });
  return b;
}

const favHue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
// „Warszawa Centralna, Aleje Jerozolimskie 54” -> „Warszawa Centralna”
const shortName = (s) => String(s || '').split(',')[0].trim();
function renderHome() {
  const f = getFavs();
  const box = $('#favs');
  box.innerHTML = '';
  // podpis od razu z odległością – czas dojazdu podmieni go, gdy przyjdzie
  const add = (key, cls, label, icon, p) => {
    const b = favButton(cls, label, p ? (state.here ? fmtDist(haversine(state.here, p)).s : '') : 'Dodaj', icon,
      () => (p ? selectDest(p, false) : openPicker('fav:' + key)),
      () => openPicker('fav:' + key));
    box.appendChild(b);
    if (p) favEta(p, b.querySelector('.fav-s'));
  };
  add('home', 'home', 'Dom', FAV_ICONS.home, f.home);
  add('work', 'work', 'Praca', FAV_ICONS.work, f.work);
  f.extra.forEach((p, i) => {
    if (!p) return;
    add('x' + i, 'extra c' + (favHue(p.name) % 5), shortName(p.name), FAV_ICONS.extra, p);
    const c = box.lastChild.querySelector('.fav-c');
    c.innerHTML = `<b class="fav-l">${(shortName(p.name).match(/[\p{L}\d]/u) || ['★'])[0].toUpperCase()}</b>`;
  });
  box.appendChild(favButton('add', 'Dodaj', '', FAV_ICONS.add, () => openPicker('fav:new')));

  const rec = getRecents();
  const list = $('#home-recents');
  list.innerHTML = '';
  $('#home-recents-wrap').hidden = !rec.length;
  const n = $('#sheet-home').classList.contains('expanded') ? 8 : 3;
  rec.slice(0, n).forEach((p) => {
    const b = document.createElement('button');
    b.className = 'row-item';
    const d = state.here ? fmtDist(haversine(state.here, p)).s : '';
    b.innerHTML = `<span class="ri-icon">${uiIcon('clock')}</span><span class="ri-t"><b></b><small></small></span><span class="ri-d">${d}</span>`;
    b.querySelector('b').textContent = p.name;
    b.querySelector('small').textContent = p.sub || '';
    b.addEventListener('click', () => selectDest(p, true));
    list.appendChild(b);
  });
}

$('#home-search').addEventListener('click', () => openPicker('to'));
(() => {
  const sh = $('#sheet-home');
  let y0 = null;
  const area = [$('#home-grab'), sh.querySelector('.home-search')];
  area.forEach((el) => {
    el.addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (y0 == null) return;
      const dy = e.changedTouches[0].clientY - y0; y0 = null;
      if (dy > 30) { if (sh.classList.contains('expanded')) sh.classList.remove('expanded'); else sh.classList.add('collapsed'); renderHome(); }
      else if (dy < -30) { if (sh.classList.contains('collapsed')) sh.classList.remove('collapsed'); else sh.classList.add('expanded'); renderHome(); }
    });
  });
  $('#home-grab').addEventListener('click', () => { sh.classList.toggle('collapsed'); sh.classList.remove('expanded'); });
})();

// Pogoda (Open-Meteo)
function weatherEmoji(code, day) {
  if (code === 0) return day ? '☀️' : '🌙';
  if (code <= 2) return day ? '🌤️' : '☁️';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if (code >= 51 && code <= 57) return '🌦️';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return '🌧️';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '🌨️';
  if (code >= 95) return '⛈️';
  return '🌡️';
}
let weatherAt = 0;
async function updateWeather() {
  if (!state.here || Date.now() - weatherAt < 15 * 60000) return;
  weatherAt = Date.now();
  try {
    const p = new URLSearchParams({ latitude: state.here.lat.toFixed(3), longitude: state.here.lon.toFixed(3), current: 'temperature_2m,weather_code,is_day', timezone: 'auto' });
    const d = await (await fetch('https://api.open-meteo.com/v1/forecast?' + p)).json();
    const c = d.current;
    if (!c) return;
    $('#weather-i').textContent = weatherEmoji(c.weather_code, c.is_day);
    $('#weather-t').textContent = `${Math.round(c.temperature_2m)}°`;
    $('#weather').hidden = false;
  } catch { weatherAt = 0; }
}

$('#btn-3d').addEventListener('click', () => {
  const m = state.map; if (!m) return;
  const on = m.getPitch() < 10;
  m.easeTo({ pitch: on ? 60 : 0, zoom: on ? Math.max(m.getZoom(), 16) : m.getZoom(), duration: 700 });
  $('#btn-3d').classList.toggle('active', on);
});

/* ---------------- Planer ---------------- */

function updatePlanner() {
  const f = $('#pl-from-v'), t = $('#pl-to-v');
  f.textContent = state.from ? state.from.name : 'Moja lokalizacja';
  f.classList.toggle('me', !state.from);
  t.textContent = state.dest ? state.dest.name : 'Wybierz cel podróży';
  t.classList.toggle('ph', !state.dest);
  document.querySelectorAll('#pl-modes button').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.mode));
  $('#pl-opts').hidden = state.mode !== 'transit';
  document.querySelectorAll('#pl-filter .chip').forEach((b) => b.classList.toggle('active', b.dataset.f === state.filter));
  const w = state.when;
  $('#pl-time-v').textContent = !w ? 'Teraz'
    : `${state.arriveBy ? 'Przyjazd do' : 'Od'} ${w.toDateString() === new Date().toDateString() ? '' : w.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }) + ' '}${fmtClock(w)}`;
  $('#pl-time').classList.toggle('active', !!w);
  document.body.classList.toggle('planning', !!state.dest);
  requestAnimationFrame(() => {
    const h = $('#planner').getBoundingClientRect().bottom;
    document.documentElement.style.setProperty('--planner-b', h + 'px');
  });
}

function clearPlan() {
  state.route = null; state.trip = null; state.routeReq++;
  setRouteOnMap(null);
  if (typeof setTransitOnMap === 'function') setTransitOnMap(null);
}

function plan() {
  clearPlan();
  if (!state.dest) { showSheet(null); setDestMarker(null); return; }
  setDestMarker(state.dest);
  setFollow(false);
  if (state.mode === 'transit') { planTransit(); return; }
  $('#dest-name').textContent = state.dest.name;
  $('#dest-addr').textContent = state.dest.sub || '';
  showSheet('#sheet-route');
  computeRoute();
}

$('#pl-from').addEventListener('click', () => openPicker('from'));
$('#pl-to').addEventListener('click', () => openPicker('to'));
$('#pl-swap').addEventListener('click', () => {
  if (!state.dest && !state.from) return;
  const me = state.here ? { name: 'Moja lokalizacja', sub: '', lat: state.here.lat, lon: state.here.lon } : null;
  const a = state.from || me, b = state.dest;
  state.from = b && b.name !== 'Moja lokalizacja' ? b : null;
  state.dest = a;
  updatePlanner();
  plan();
});
document.querySelectorAll('#pl-modes button').forEach((b) => b.addEventListener('click', () => {
  if (state.mode === b.dataset.mode) return;
  state.mode = b.dataset.mode; store.set('mode', state.mode);
  updatePlanner();
  if (state.dest) plan();
}));
document.querySelectorAll('#pl-filter .chip').forEach((b) => b.addEventListener('click', () => {
  state.filter = b.dataset.f;
  updatePlanner();
  if (state.dest) plan();
}));

// Wybór godziny
function toLocalInput(d) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 16);
}
let timeKind = 'dep', sheetBeforeTime = null;
function setTimeKind(k) {
  timeKind = k;
  $('#time-hint').textContent = k === 'arr' ? 'Pokażę połączenia, którymi zdążysz na tę godzinę' : 'Pokażę połączenia od tej godziny i późniejsze';
  const btns = [...document.querySelectorAll('#time-kind button')];
  btns.forEach((b) => b.classList.toggle('active', b.dataset.k === k));
  $('#time-kind .seg-thumb').style.transform = `translateX(${k === 'arr' ? 100 : 0}%)`;
}
// Wybór pory: dzień (dziś/jutro/…) + godzina; wyszukiwanie „od tej godziny”
let timeDay = 0;
const DAY_N = ['Dziś', 'Jutro', 'Pojutrze'];
function renderTimeDays() {
  const box = $('#time-days');
  box.innerHTML = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i);
    const n = DAY_N[i] || d.toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric' });
    return `<button class="chip${i === timeDay ? ' active' : ''}" data-d="${i}">${n}</button>`;
  }).join('');
  box.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => { timeDay = +b.dataset.d; renderTimeDays(); }));
}
function renderTimeQuick() {
  const q = [['Za 15 min', 15], ['Za 30 min', 30], ['Za 1 h', 60], ['Za 2 h', 120], ['6:00', '06:00'], ['8:00', '08:00'], ['12:00', '12:00'], ['16:00', '16:00'], ['20:00', '20:00']];
  $('#time-quick').innerHTML = q.map(([n, v]) => `<button class="chip" data-v="${v}">${n}</button>`).join('');
  $('#time-quick').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.v;
    if (v.includes(':')) { $('#time-input').value = v; if (timeDay === 0 && v < `${pad2t(new Date().getHours())}:${pad2t(new Date().getMinutes())}`) { timeDay = 1; renderTimeDays(); } }
    else { const d = new Date(Date.now() + +v * 60000); timeDay = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000); $('#time-input').value = `${pad2t(d.getHours())}:${pad2t(d.getMinutes())}`; renderTimeDays(); }
  }));
}
const pad2t = (n) => String(n).padStart(2, '0');
function pickedTime() {
  const v = $('#time-input').value;
  if (!v) return null;
  const [h, m] = v.split(':').map(Number);
  const d = new Date(); d.setDate(d.getDate() + timeDay); d.setHours(h, m || 0, 0, 0);
  return d;
}
$('#pl-time').addEventListener('click', () => {
  sheetBeforeTime = visibleSheet();
  setTimeKind(state.arriveBy ? 'arr' : 'dep');
  const w = state.when || new Date();
  timeDay = Math.max(0, Math.round((new Date(w).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000));
  $('#time-input').value = `${pad2t(w.getHours())}:${pad2t(w.getMinutes())}`;
  renderTimeDays(); renderTimeQuick();
  showSheet('#sheet-time');
});
document.querySelectorAll('#time-kind button').forEach((b) => b.addEventListener('click', () => setTimeKind(b.dataset.k)));
$('#time-now').addEventListener('click', () => {
  state.when = null; state.arriveBy = false;
  updatePlanner();
  if (state.dest) plan(); else showSheet(sheetBeforeTime);
});
$('#time-ok').addEventListener('click', () => {
  state.when = pickedTime();
  state.arriveBy = timeKind === 'arr' && !!state.when;
  updatePlanner();
  if (state.dest) plan(); else showSheet(sheetBeforeTime);
});

/* ---------------- Trasa ---------------- */

function selectDest(p, remember = true) {
  state.dest = p;
  if (remember) addRecent(p);
  updatePlanner();
  plan();
}

async function fetchRoute(from, to, mode) {
  const url = `${ROUTERS[mode]}${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&steps=true`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const data = await r.json();
  if (data.code !== 'Ok' || !data.routes || !data.routes.length) throw new Error(data.message || 'Brak trasy');
  return buildRoute(data.routes[0], mode);
}

async function computeRoute() {
  const req = ++state.routeReq;
  const from = origin();
  const to = state.dest;
  $('#btn-go').disabled = true;
  $('#btn-sim').disabled = true;
  $('#route-time').textContent = '—';
  $('#route-meta').textContent = 'Wyznaczam trasę…';
  if (from.approx) toast('Brak GPS — trasa od środka mapy');
  if (!to) return;
  try {
    const route = await fetchRoute(from, to, state.mode);
    if (req !== state.routeReq) return;
    state.route = route;
    const t = fmtDur(route.duration), d = fmtDist(route.total);
    $('#route-time').innerHTML = `${t.v}<small>${t.u === 'min' ? ' min' : ' godz.'}</small>`;
    $('#route-meta').textContent = `${d.s} · przyjazd ${fmtClock(new Date(Date.now() + route.duration * 1000))}`;
    $('#btn-go').disabled = false;
    $('#btn-sim').disabled = false;
    setRouteOnMap(route);
    fitRoute(route);
  } catch (e) {
    if (req !== state.routeReq) return;
    console.warn(e);
    state.route = null;
    setRouteOnMap(null);
    $('#route-meta').textContent = 'Nie udało się wyznaczyć trasy';
    $('#btn-sim').disabled = true;
  }
}

function closeTrip() {
  state.dest = null;
  clearPlan();
  setDestMarker(null);
  updatePlanner();
  showSheet(null);
}
$('#route-close').addEventListener('click', () => {
  closeTrip();
  if (state.here && state.map) state.map.flyTo({ center: [state.here.lon, state.here.lat], zoom: 15, pitch: 0, bearing: 0 });
});

/* ---------- Geometria trasy (w metrach, układ lokalny) ---------- */

function buildRoute(r, mode) {
  const route = buildGeom(r.geometry.coordinates, mode);
  route.duration = r.duration;
  const xy = route.xy;
  let idx = 0;
  for (const leg of r.legs) {
    for (const s of leg.steps) {
      const m = s.maneuver;
      const [px, py] = route.toXY(m.location[0], m.location[1]);
      const nr = nearest(route, px, py, idx, Math.min(xy.length - 1, idx + 4000));
      idx = nr.i;
      route.steps.push({
        type: m.type, mod: m.modifier, exit: m.exit,
        name: s.name || '', ref: s.ref || '',
        rotary: s.rotary_name || '',
        lanes: laneInfo(s, m.type),
        at: nr.d, dur: s.duration, dist: s.distance,
        bIn: m.bearing_before, bOut: m.bearing_after,
        roads: (s.intersections && s.intersections[0] && s.intersections[0].bearings) || [],
      });
    }
  }
  // Ostatni manewr to zawsze przyjazd na koniec trasy
  const last = route.steps[route.steps.length - 1];
  if (last) last.at = Math.max(last.at, route.total);
  return route;
}

function buildGeom(raw, mode) {
  const lon0 = raw[0][0], lat0 = raw[0][1];
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
  const toXY = (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky];
  const fromXY = (x, y) => [x / kx + lon0, y / ky + lat0];

  const coords = [], xy = [], cum = [];
  for (const c of raw) {
    const p = toXY(c[0], c[1]);
    if (xy.length) {
      const q = xy[xy.length - 1];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < 0.3) continue;
      cum.push(cum[cum.length - 1] + d);
    } else cum.push(0);
    xy.push(p); coords.push(c);
  }
  if (xy.length < 2) { xy.push([xy[0][0], xy[0][1] + 1]); coords.push(raw[raw.length - 1]); cum.push(1); }

  return { mode, coords, xy, cum, total: cum[cum.length - 1], duration: 0, toXY, fromXY, steps: [] };
}

// Pasy ruchu z OSRM (intersections[0].lanes = pasy przed manewrem tego kroku)
function laneInfo(s, type) {
  if (type === 'depart' || type === 'arrive') return null;
  const ls = s.intersections && s.intersections[0] && s.intersections[0].lanes;
  if (!ls || ls.length < 2 || ls.length > 8) return null;
  const lanes = ls.map((l) => ({ ind: l.indications || ['none'], valid: !!l.valid }));
  if (!lanes.some((l) => l.valid) || lanes.every((l) => l.valid)) return lanes.some((l) => l.valid) ? lanes : null;
  return lanes;
}

// Strefa pasów wokół odległości s: waga przejścia, liczba pasów, pozycja właściwych pasów
const LANE_W = 6.5;      // stylizowana szerokość pasa (m)
const LANE_BEFORE = 280; // od ilu metrów przed manewrem pokazujemy pasy
function laneZoneAt(route, s) {
  for (const st of route.steps) {
    if (!st.lanes) continue;
    if (s < st.at - LANE_BEFORE || s > st.at + 18) continue;
    const w = s <= st.at ? clamp((s - (st.at - LANE_BEFORE)) / 110, 0, 1) : clamp(1 - (s - st.at) / 18, 0, 1);
    const n = st.lanes.length;
    const valid = st.lanes.map((l, i) => (l.valid ? i : -1)).filter((i) => i >= 0);
    const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
    const p = (mean + 0.5) * LANE_W - (n * LANE_W) / 2; // + = na prawo od środka jezdni
    return { w, n, p, lanes: st.lanes };
  }
  return null;
}

function laneIconKey(lane, step) {
  const ind = lane.ind.filter((x) => x !== 'none');
  if (!ind.length) return 'straight';
  if (lane.valid && step.mod && ind.includes(step.mod)) return step.mod;
  const k = ind[0];
  return ICONS[k] ? k : 'straight';
}

// Opis pasów słowami: { say: do głosu, cap: podpis pod strzałkami }
const ORD_N = ['Pierwszy', 'Drugi', 'Trzeci', 'Czwarty', 'Piąty', 'Szósty', 'Siódmy', 'Ósmy'];
const NUM_GEN = ['', 'jednego', 'dwóch', 'trzech', 'czterech', 'pięciu', 'sześciu', 'siedmiu'];
function laneHint(lanes) {
  if (!lanes || !lanes.length) return null;
  const n = lanes.length;
  const v = lanes.map((l, i) => (l.valid ? i : -1)).filter((i) => i >= 0);
  if (!v.length || v.length === n) return null;
  const k = v.length, a = v[0], b = v[k - 1];
  if (b - a + 1 !== k) return { say: 'Zwróć uwagę na wskazane pasy', cap: 'Wskazane pasy' };
  const plural = (side) => (k <= 4 ? `Zajmij ${k} ${side}e pasy` : `Zajmij ${k} ${side}ych pasów`);
  if (b === n - 1) return k === 1
    ? { say: 'Trzymaj się prawego pasa', cap: 'Zajmij prawy pas' }
    : { say: `Jedź jednym z ${NUM_GEN[k] || k} prawych pasów`, cap: plural('praw') };
  if (a === 0) return k === 1
    ? { say: 'Trzymaj się lewego pasa', cap: 'Zajmij lewy pas' }
    : { say: `Jedź jednym z ${NUM_GEN[k] || k} lewych pasów`, cap: plural('lew') };
  if (k === 1) return n % 2 === 1 && a === (n - 1) / 2
    ? { say: 'Jedź środkowym pasem', cap: 'Zajmij środkowy pas' }
    : { say: `Jedź ${ORD[a]} pasem od lewej`, cap: `${ORD_N[a]} pas od lewej` };
  return { say: 'Jedź środkowymi pasami', cap: 'Zajmij środkowe pasy' };
}

function nearest(route, x, y, i0 = 0, i1 = route.xy.length - 1) {
  const xy = route.xy;
  let best = { off: Infinity, d: 0, i: 0 };
  i0 = clamp(i0, 0, xy.length - 2); i1 = clamp(i1, 1, xy.length - 1);
  for (let i = i0; i < i1; i++) {
    const a = xy[i], b = xy[i + 1];
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const L2 = vx * vx + vy * vy || 1;
    const t = clamp(((x - a[0]) * vx + (y - a[1]) * vy) / L2, 0, 1);
    const qx = a[0] + vx * t, qy = a[1] + vy * t;
    const off = Math.hypot(x - qx, y - qy);
    if (off < best.off) best = { off, d: route.cum[i] + Math.sqrt(L2) * t, i };
  }
  return best;
}

function segIndex(route, d) {
  const c = route.cum;
  let lo = 0, hi = c.length - 1;
  if (d <= 0) return 0;
  if (d >= c[hi]) return hi - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= d) lo = m; else hi = m; }
  return lo;
}

function pointAt(route, d) {
  const i = segIndex(route, d);
  const a = route.xy[i], b = route.xy[i + 1];
  const L = route.cum[i + 1] - route.cum[i] || 1;
  const t = clamp((d - route.cum[i]) / L, 0, 1);
  return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, i };
}

function bearingAt(route, d1, d2) {
  const a = pointAt(route, clamp(d1, 0, route.total)), b = pointAt(route, clamp(d2, 0, route.total));
  if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) {
    const i = segIndex(route, d1), p = route.xy[i], q = route.xy[i + 1];
    return Math.atan2(q[0] - p[0], q[1] - p[1]);
  }
  return Math.atan2(b.x - a.x, b.y - a.y); // zgodnie z ruchem wskazówek od północy
}

/* ---------------- Opisy manewrów (PL) ---------------- */

const DIR = {
  left: 'w lewo', right: 'w prawo',
  'slight left': 'lekko w lewo', 'slight right': 'lekko w prawo',
  'sharp left': 'ostro w lewo', 'sharp right': 'ostro w prawo',
};
const VEH = {
  tram: { n: 'Tramwaj', d: 'tramwaju', i: 'tram' },
  bus: { n: 'Autobus', d: 'autobusu', i: 'bus' },
  metro: { n: 'Metro', d: 'metra', i: 'metro' },
  rail: { n: 'Pociąg', d: 'pociągu', i: 'rail' },
  ferry: { n: 'Prom', d: 'promu', i: 'bus' },
};
const ORD = ['pierwszym', 'drugim', 'trzecim', 'czwartym', 'piątym', 'szóstym', 'siódmym', 'ósmym', 'dziewiątym'];

function turnVerb(mod) {
  if (!mod || mod === 'straight') return 'Jedź prosto';
  if (mod === 'uturn') return 'Zawróć';
  return 'Skręć ' + DIR[mod];
}

function iconFor(s) {
  if (s.type === 'arrive') return 'arrive';
  if (s.type === 'roundabout' || s.type === 'rotary' || s.type === 'roundabout turn') return 'roundabout';
  if (s.type === 'merge') return 'merge';
  if (s.type === 'fork' && (!s.mod || s.mod === 'straight')) return 'fork';
  return ICONS[s.mod] ? s.mod : 'straight';
}

// Schemat ronda: wjazd od dołu, zjazdy w kierunku jazdy (przeciwnie do wskazówek zegara)
function roundaboutSvg(route, j) {
  const st = route.steps[j];
  const next = route.steps[j + 1];
  const entry = bearingAt(route, st.at - 25, st.at - 3);
  const exitAt = next && next.type && next.type.startsWith('exit') ? next.at : st.at + 40;
  const exitB = bearingAt(route, exitAt + 3, exitAt + 25);
  let rel = (angDiff(entry, exitB) * 180) / Math.PI;        // + = w prawo
  let travel = 180 - rel;                                   // kąt przejechany po rondzie
  if (travel <= 15) travel += 360;
  if (travel > 350) travel = 350;
  const n = Math.max(1, st.exit || 1);
  const c = 24, r = 10.5, R = 22;
  const pt = (a, rad) => [c + rad * Math.sin((a * Math.PI) / 180), c - rad * Math.cos((a * Math.PI) / 180)];
  let spokes = '';
  for (let k = 1; k < n; k++) {
    const a = 180 - (travel * k) / n;
    const [x1, y1] = pt(a, r + 2), [x2, y2] = pt(a, R - 3);
    spokes += `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}" class="rb-other"/>`;
  }
  const aEx = 180 - travel;
  const [ex1, ey1] = pt(aEx, r), [ex2, ey2] = pt(aEx, R);
  const [sx, sy] = pt(180, r);
  const large = travel > 180 ? 1 : 0;
  const head = (() => {
    const a = (aEx * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a), px = -uy, py = ux;
    const hx = ex2, hy = ey2, b = 5;
    return `M${(hx - ux * b + px * b).toFixed(1)} ${(hy - uy * b + py * b).toFixed(1)}L${hx.toFixed(1)} ${hy.toFixed(1)}L${(hx - ux * b - px * b).toFixed(1)} ${(hy - uy * b - py * b).toFixed(1)}`;
  })();
  return `<svg viewBox="0 0 48 48" class="rb-svg">
    <circle cx="${c}" cy="${c}" r="${r}" class="rb-ring"/>
    ${spokes}
    <path d="M${c} 46.5V${(c + r).toFixed(1)}A${r} ${r} 0 ${large} 0 ${ex1.toFixed(1)} ${ey1.toFixed(1)}L${ex2.toFixed(1)} ${ey2.toFixed(1)}" class="rb-path"/>
    <path d="${head}" class="rb-path"/>
    <text x="${c}" y="${c + 4.2}" class="rb-n">${n}</text>
  </svg>`;
}

function describe(s) {
  const name = s.name || s.ref || '';
  let verb, joinW = false;
  switch (s.type) {
    case 'board':
      return {
        verb: `Wsiądź do ${VEH[s.veh]?.d || 'pojazdu'}`,
        label: `Wsiądź do ${VEH[s.veh]?.d || 'pojazdu'}`,
        title: [s.track ? fmtTrack(s.track, true) : '', s.headsign ? '→ ' + s.headsign : s.name].filter(Boolean).join(' · ') || 'Przystanek',
        say: `Wsiądź do ${VEH[s.veh]?.d || 'pojazdu'} ${s.line || ''}${s.headsign ? ', kierunek ' + s.headsign : ''}`,
        icon: VEH[s.veh]?.i || 'bus', badge: s.line || '', badgeColor: s.color,
      };
    case 'alight':
      return { verb: 'Wysiądź', label: 'Wysiądź', title: s.name || 'Przystanek', say: `Wysiądź na przystanku ${s.name || ''}`, icon: 'alight', badge: s.line || '', badgeColor: s.color };
    case 'arrive':
      return { verb: 'Cel podróży', label: 'Cel podróży', title: state.trip?.station || state.dest?.name || 'Cel', say: 'Jesteś u celu', icon: 'arrive' };
    case 'depart':
      verb = 'Ruszaj'; joinW = !!name;
      return { verb: name ? 'Jedź ulicą' : 'Ruszaj', label: name ? 'Jedź ulicą' : 'Start', title: name || 'Ruszaj', say: name ? `Jedź ${streetPhrase(name, 'ins')}` : 'Ruszaj', icon: 'straight' };
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
      verb = s.exit ? `Na rondzie zjedź ${ORD[s.exit - 1] || s.exit + '.'} zjazdem` : 'Wjedź na rondo';
      break;
    case 'exit roundabout':
    case 'exit rotary':
      verb = 'Zjedź z ronda'; joinW = true; break;
    case 'merge':
      verb = 'Włącz się do ruchu'; break;
    case 'on ramp':
      verb = DIR[s.mod] ? `Wjedź na łącznicę ${DIR[s.mod]}` : 'Wjedź na łącznicę'; break;
    case 'off ramp':
      verb = DIR[s.mod] ? `Zjedź ${DIR[s.mod]}` : 'Zjedź'; joinW = true; break;
    case 'fork':
      verb = s.mod && s.mod.includes('left') ? 'Na rozwidleniu trzymaj się lewej'
        : s.mod && s.mod.includes('right') ? 'Na rozwidleniu trzymaj się prawej' : 'Na rozwidleniu jedź prosto';
      break;
    case 'end of road':
      verb = 'Na końcu drogi ' + turnVerb(s.mod).toLowerCase(); joinW = true; break;
    case 'continue':
    case 'new name':
      verb = s.mod && s.mod !== 'straight' ? turnVerb(s.mod) : 'Jedź dalej'; joinW = true; break;
    default:
      verb = turnVerb(s.mod); joinW = true;
  }
  const badge = s.type === 'off ramp' ? 'ZJAZD'
    : (s.type === 'roundabout' || s.type === 'rotary' || s.type === 'roundabout turn') && s.exit ? `${s.exit}. ZJAZD` : '';
  const isRb = s.type === 'roundabout' || s.type === 'rotary' || s.type === 'roundabout turn';
  const short = isRb ? (s.exit ? 'Na rondzie' : 'Wjedź na rondo') : verb;
  if (!name) return { verb: short, label: 'Następny manewr', title: isRb ? '' : verb, say: verb, icon: iconFor(s), badge };
  return {
    verb: short,
    label: joinW ? `${verb} w` : verb,
    title: name,
    say: joinW || isRb ? `${verb} ${streetPhrase(name, 'acc')}` : `${verb}, ${name}`,
    icon: iconFor(s),
    badge,
  };
}

/* ---------------- Głos ---------------- */

let plVoice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices();
  plVoice = vs.find((v) => v.lang === 'pl-PL' && /Zosia|Ewa|Premium|Enhanced/i.test(v.name)) || vs.find((v) => v.lang && v.lang.startsWith('pl')) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.addEventListener?.('voiceschanged', pickVoice); }

function speak(text) {
  if (!settings.voice || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'pl-PL';
    if (plVoice) u.voice = plVoice;
    u.rate = 1.02;
    speechSynthesis.speak(u);
  } catch {}
}

const VOICE_LEVELS = { car: [600, 180, 35], bike: [250, 70, 15], foot: [120, 40, 10] };

/* ---------------- Nawigacja ---------------- */

let wakeLock = null;
async function requestWake() {
  try { if ('wakeLock' in navigator && state.nav) wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.nav) requestWake(); });

const SIM_SPEED = { car: 16, bike: 5.5, foot: 1.6 }; // m/s
// widoki kamery w nawigacji: pochylenie i przybliżenie względem podstawowego
const NAV_VIEWS = {
  drive: { pitch: 77, dz: 1.15, ic: '3D+', n: 'Za autem', t: 'Widok za autem' },
  '3d': { pitch: 62, dz: 0, ic: '3D', n: 'Widok 3D', t: 'Widok 3D' },
  '2d': { pitch: 0, dz: -0.6, ic: '2D', n: 'Z góry', t: 'Widok z góry' },
};
function navZoomBy(dz) {
  const n = state.nav; if (!n) return;
  n.zoomOff = clamp(n.zoomOff + dz, -3, 2);
  store.set('navZoom', n.zoomOff);
}
// ekran nawigacji leży nad mapą – szczypanie i kółko obsługujemy sami
{
  const navEl = $('#nav');
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  navEl.addEventListener('touchstart', (e) => { if (e.touches.length === 2 && state.nav) pinch = { d: dist(e.touches), z: state.nav.zoomOff }; }, { passive: true });
  navEl.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2 || !state.nav) return;
    state.nav.zoomOff = clamp(pinch.z + Math.log2(dist(e.touches) / pinch.d), -3, 2);
    e.preventDefault();
  }, { passive: false });
  navEl.addEventListener('touchend', () => { if (pinch && state.nav) store.set('navZoom', state.nav.zoomOff); pinch = null; });
  navEl.addEventListener('wheel', (e) => { if (!state.nav || e.target.closest('.nav-card, .island, .nav-bottom')) return; navZoomBy(-e.deltaY / 400); }, { passive: true });
}
$('#nav-zoom-in')?.addEventListener('click', () => navZoomBy(0.5));
$('#nav-zoom-out')?.addEventListener('click', () => navZoomBy(-0.5));
setTimeout(function hookNavPinch() {
  if (!state.map) return setTimeout(hookNavPinch, 300);
  // szczypanie w czasie jazdy zmienia przybliżenie kamery (a nie wyłącza prowadzenia)
  state.map.on('zoom', (e) => {
    const n = state.nav;
    if (!n || !e.originalEvent) return;
    n.zoomOff = clamp(state.map.getZoom() - n.baseZoom, -3, 2);
    store.set('navZoom', n.zoomOff);
  });
}, 300);
const SIM_MULS = [1, 3, 10];

function startNav(sim) {
  const route = state.route;
  if (!route) return;
  // „Odblokuj” syntezę mowy w geście użytkownika (iOS)
  if (settings.voice && 'speechSynthesis' in window) { try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch {} }

  let d0 = 0;
  if (!sim && state.here) {
    const [x, y] = route.toXY(state.here.lon, state.here.lat);
    d0 = nearest(route, x, y).d;
  }
  const h0 = bearingAt(route, d0, d0 + 30);
  state.nav = {
    view: store.get('navView', 'drive'), pitch: NAV_VIEWS[store.get('navView', 'drive')]?.pitch ?? 76, zoomOff: store.get('navZoom', 0), baseZoom: 17, overviewUntil: 0, lastSlice: 0,
    sim, d: d0, est: d0, measured: d0, speed: 0,
    simMul: SIM_MULS[0], simSpeed: 0,
    camH: h0, arrowH: h0, idx: segIndex(route, d0),
    stepIdx: -1, announced: new Set(), offCount: 0, rerouting: false,
    arrived: false, lastUi: 0, lastT: performance.now(), lastFixT: performance.now(),
  };

  document.body.classList.add('navigating');
  settings.view = state.map ? 'map' : 'focus';
  const nav = $('#nav');
  nav.hidden = false;
  nav.classList.remove('arrived');
  nav.classList.toggle('map-view', settings.view === 'map');
  $('#fabs').hidden = true;
  $('#planner').hidden = true;
  showSheet(null);
  $('#nav-sim-speed').hidden = !sim;
  $('#nav-sim-speed .ic').textContent = '1×';
  updateNavButtons();
  if (settings.view === 'map') { enterMapNav(); setNavTheme(true); }
  requestWake();

  const first = route.steps[0];
  if (first) speak(describe(first).say);
  requestAnimationFrame(navFrame);
}

function stopNav() {
  state.nav = null;
  if (typeof stopRealtime === 'function') stopRealtime();
  setIsland(false);
  setTimeout(updateStatus, 0);
  document.body.classList.remove('navigating');
  $('#nav').hidden = true;
  $('#fabs').hidden = false;
  $('#planner').hidden = false;
  try { speechSynthesis.cancel(); } catch {}
  try { wakeLock?.release(); } catch {}
  wakeLock = null;
  setNavTheme(false);
  clearLaneMap();
  if (state.route && state.route.mode !== 'transit') setRouteOnMap(state.route);
  if (state.map) {
    state.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    state.map.resize();
  }
  if (state.trip) { showSheet('#sheet-trip'); fitTrip(state.trip); }
  else { showSheet('#sheet-route'); if (state.route) fitRoute(state.route); }
}

function enterMapNav() {
  if (!state.map) return;
  placePuck();
}

function updateNavButtons() {
  $('#nav-voice .ic').innerHTML = uiIcon(settings.voice ? 'voiceOn' : 'voiceOff');
  $('#nav-voice small').textContent = settings.voice ? 'Głos' : 'Wyciszony';
  const v = NAV_VIEWS[state.nav?.view] || NAV_VIEWS.drive;
  $('#nav-view .ic').textContent = v.ic;
  $('#nav-view small').textContent = v.n;
  $('#nav-view').hidden = !state.map;
}

$('#btn-go').addEventListener('click', () => startNav(false));
$('#btn-sim').addEventListener('click', () => startNav(true));
$('#nav-end').addEventListener('click', () => stopNav());
$('#nav-voice').addEventListener('click', () => {
  settings.voice = !settings.voice; store.set('voice', settings.voice);
  if (!settings.voice) try { speechSynthesis.cancel(); } catch {}
  updateNavButtons();
  toast(settings.voice ? 'Głos włączony' : 'Głos wyciszony', 1400);
});
$('#nav-view').addEventListener('click', () => {
  const n = state.nav; if (!n) return;
  const keys = Object.keys(NAV_VIEWS);
  n.view = keys[(keys.indexOf(n.view) + 1) % keys.length];
  n.pitch = NAV_VIEWS[n.view].pitch;
  store.set('navView', n.view);
  toast(NAV_VIEWS[n.view].t, 1400);
  updateNavButtons();
});
$('#nav-overview').addEventListener('click', () => {
  const n = state.nav; if (!n || !state.map) return;
  if (n.overviewUntil > performance.now()) { n.overviewUntil = 0; return; }
  n.overviewUntil = performance.now() + 7000;
  const route = state.route, b = new maplibregl.LngLatBounds();
  for (let i = segIndex(route, n.d); i < route.coords.length; i++) b.extend(route.coords[i]);
  state.map.fitBounds(b, { padding: { top: 60, bottom: 220, left: 50, right: 80 }, pitch: 0, bearing: 0, duration: 800, maxZoom: 16 });
});
$('#nav-sim-speed').addEventListener('click', () => {
  const n = state.nav; if (!n) return;
  const i = (SIM_MULS.indexOf(n.simMul) + 1) % SIM_MULS.length;
  n.simMul = SIM_MULS[i];
  $('#nav-sim-speed .ic').textContent = n.simMul + '×';
});

function onNavFix() {
  const nav = state.nav, route = state.route;
  if (!nav || nav.sim || !route || !state.here) return;
  const [x, y] = route.toXY(state.here.lon, state.here.lat);
  let nr = nearest(route, x, y, nav.idx - 30, nav.idx + 400);
  if (nr.off > 60) nr = nearest(route, x, y);
  const now = performance.now();
  const tol = Math.max(35, (state.here.acc || 0) * 1.2);
  if (nr.off > tol) {
    nav.offCount++;
    if (nav.offCount >= 4 && !nav.rerouting && route.mode !== 'transit') reroute();
    return;
  }
  nav.offCount = 0;
  const dt = (now - nav.lastFixT) / 1000;
  const sp = state.here.speed;
  if (sp != null && sp >= 0) nav.speed = sp;
  else if (dt > 0.2) nav.speed = clamp((nr.d - nav.measured) / dt, 0, 60);
  if (nav.speed < 0.6) nav.speed = 0;
  nav.measured = nr.d;
  nav.idx = nr.i;
  nav.lastFixT = now;
}

async function reroute() {
  const nav = state.nav;
  nav.rerouting = true;
  toast('Zmieniam trasę…', 1800);
  try {
    const route = await fetchRoute(state.here, state.dest, state.route.mode);
    if (state.nav !== nav) return;
    state.route = route;
    setRouteOnMap(route);
    Object.assign(nav, { d: 0, est: 0, measured: 0, idx: 0, stepIdx: -1, announced: new Set(), offCount: 0 });
    nav.camH = nav.arrowH = bearingAt(route, 0, 30);
    speak('Trasa zmieniona');
  } catch {
    toast('Nie udało się zmienić trasy');
  } finally {
    nav.rerouting = false;
  }
}

function navFrame(t) {
  const nav = state.nav;
  if (!nav) return;
  const route = state.route;
  const dt = clamp((t - nav.lastT) / 1000, 0, 0.1);
  nav.lastT = t;

  if (nav.sim && !nav.arrived) {
    // Zwolnij przed zakrętem
    const a1 = bearingAt(route, nav.d, nav.d + 12), a2 = bearingAt(route, nav.d + 12, nav.d + 30);
    const turn = Math.abs(angDiff(a1, a2));
    let target;
    if (route.mode === 'transit') {
      const k = Math.max(0, route.steps.findIndex((s, i) => i > 0 && s.at > nav.d) - 1);
      target = route.steps[k]?.speed || 1.4;
    } else {
      const base = SIM_SPEED[route.mode] || 14;
      target = base * (turn > 0.9 ? 0.35 : turn > 0.45 ? 0.6 : 1);
    }
    nav.simSpeed += (target - nav.simSpeed) * Math.min(1, dt * 1.2);
    nav.d = Math.min(route.total, nav.d + nav.simSpeed * nav.simMul * dt);
    nav.speed = nav.simSpeed * nav.simMul;
  } else if (!nav.sim) {
    nav.est += nav.speed * dt;
    nav.est += (nav.measured - nav.est) * Math.min(1, dt * 1.6);
    nav.d = clamp(nav.est, 0, route.total);
  }

  // Kamera: wygładzony kierunek z wyprzedzeniem
  const look = bearingAt(route, nav.d - 4, nav.d + 35);
  nav.camH += angDiff(nav.camH, look) * Math.min(1, dt * 1.8);
  const seg = bearingAt(route, nav.d - 1, nav.d + 6);
  nav.arrowH += angDiff(nav.arrowH, seg) * Math.min(1, dt * 6);

  if (t - nav.lastUi > 120) { nav.lastUi = t; updateNavUi(); }

  if (settings.view === 'map') renderMapNav();
  else renderFocus(t);

  requestAnimationFrame(navFrame);
}

function updateNavUi() {
  const nav = state.nav, route = state.route, steps = route.steps;
  const d = nav.d;

  let j = steps.findIndex((s, k) => k > 0 && s.at > d + 2);
  if (j < 0) j = steps.length - 1;
  const step = steps[j];
  const prevAt = j > 0 ? steps[j - 1].at : 0;
  const distTo = Math.max(0, step.at - d);
  const legLen = Math.max(1, step.at - prevAt);
  const remaining = Math.max(0, route.total - d);

  if (j !== nav.stepIdx) {
    nav.stepIdx = j;
    const desc = describe(step);
    const instr = desc.verb || desc.label;
    $('#nav-instr').textContent = instr;
    $('#nav-street').textContent = desc.title !== instr ? desc.title : '';
    $('#nav-badge').hidden = !desc.badge;
    $('#nav-badge').textContent = desc.badge || '';
    $('#nav-badge').style.background = desc.badgeColor || '';
    const ic = $('#nav-icon');
    const isRb = ['roundabout', 'rotary', 'roundabout turn'].includes(step.type);
    ic.innerHTML = isRb ? roundaboutSvg(route, j) : svgIcon(desc.icon);
    ic.classList.toggle('rb', isRb);
    ic.classList.remove('pop'); void ic.offsetWidth; ic.classList.add('pop');
    const next = steps[j + 1];
    if (next && next.at - step.at < 160 && step.type !== 'arrive') {
      $('#nav-then').hidden = false;
      $('#nav-then-icon').innerHTML = svgIcon(iconFor(next));
    } else $('#nav-then').hidden = true;
    const lb = $('#nav-lanes');
    if (step.lanes && route.mode === 'car') {
      const hint = laneHint(step.lanes);
      lb.innerHTML = step.lanes.map((l) => `<span class="lane ${l.valid ? 'ok' : ''}">${svgIcon(laneIconKey(l, step))}</span>`).join('')
        + (hint ? `<div class="lane-cap">${hint.cap}</div>` : '');
    } else lb.innerHTML = '';
  }

  $('#nav-lanes').hidden = !($('#nav-lanes').innerHTML && distTo < 1200);
  const cur = $('#nav-current'), prev = steps[j - 1];
  let curTxt = '';
  if (route.mode === 'transit') {
    curTxt = prev && prev.type === 'board'
      ? `${VEH[prev.veh]?.n || 'Linia'} ${prev.line || ''}${prev.headsign ? ' → ' + prev.headsign : ''}`
      : step.type === 'board' ? `Pieszo → ${step.name}` : 'Pieszo do celu';
  } else curTxt = (prev && prev.name) || '';
  if (cur.textContent !== curTxt) cur.textContent = curTxt;
  cur.classList.toggle('off', !curTxt || nav.arrived);
  const dd = fmtDist(distTo);
  $('#nav-dist-v').textContent = dd.v;
  $('#nav-dist-u').textContent = dd.u;

  // Pozostały czas wg czasów odcinków
  let rem = 0;
  if (j > 0) rem += (steps[j - 1].dur || 0) * clamp(distTo / legLen, 0, 1);
  for (let k = j; k < steps.length; k++) rem += steps[k].dur || 0;
  if (!isFinite(rem) || rem <= 0) rem = route.duration * (remaining / route.total);
  if (nav.sim && nav.simMul > 1) rem /= nav.simMul;
  if (route.endTime && !nav.sim) rem = Math.max(0, (route.endTime - Date.now()) / 1000);
  if (step.type === 'alight' && step.stopsAt) {
    const left = step.stopsAt.filter((a) => a > d + 15).length;
    $('#nav-instr').textContent = 'Wysiądź za';
    $('#nav-street').textContent = step.name;
    $('#nav-badge').hidden = false;
    $('#nav-dist-v').textContent = String(Math.max(1, left));
    $('#nav-dist-u').textContent = left === 1 ? 'przystanek' : left >= 2 && left <= 4 ? 'przystanki' : 'przystanków';
    if (left === 1 && !nav.announced.has(j + ':last')) { nav.announced.add(j + ':last'); speak(`Następny przystanek: ${step.name}. Przygotuj się do wysiadania.`); }
  }
  const rt = fmtDur(rem), rd = fmtDist(remaining);
  const etaMs = Date.now() + rem * 1000;
  if (!nav.sim && route.mode !== 'transit') { if (!nav.eta0) nav.eta0 = etaMs; nav.etaNow = etaMs; }
  $('#nav-eta').textContent = fmtClock(new Date(etaMs));
  $('#nav-rtime').textContent = rt.v; $('#nav-rtime-u').textContent = rt.u;
  $('#nav-rdist').textContent = rd.v; $('#nav-rdist-u').textContent = rd.u;

  updateIsland(j);
  updateStatus();
  checkNotify(j);
  if (typeof updateSpeed === 'function') updateSpeed();

  // Komunikaty głosowe
  if (step.type !== 'alight' && (step.type !== 'arrive' || distTo > 0)) {
    const levels = VOICE_LEVELS[route.mode === 'transit' ? 'foot' : route.mode] || VOICE_LEVELS.car;
    for (let li = 0; li < levels.length; li++) {
      const lv = levels[li], key = j + ':' + li;
      if (distTo <= lv && !nav.announced.has(key)) {
        for (let k = 0; k <= li; k++) nav.announced.add(j + ':' + k);
        const desc = describe(step);
        const isNow = li === levels.length - 1;
        if (!isNow && legLen < lv * 1.15) continue; // odcinek za krótki na zapowiedź
        if (step.type === 'board' && !isNow) { speak(`Za ${sayDist(distTo)} przystanek ${step.name}. ${desc.say}`); break; }
        if (step.type === 'arrive') speak(isNow ? 'Jesteś u celu' : `Za ${sayDist(distTo)} cel podróży`);
        else {
          const lh = route.mode === 'car' && !isNow ? laneHint(step.lanes) : null;
          const msg = isNow ? desc.say : `Za ${sayDist(distTo)} ${desc.say.charAt(0).toLowerCase()}${desc.say.slice(1)}`;
          speak(lh ? `${msg}. ${lh.say}` : msg);
        }
        break;
      }
    }
  }

  if (remaining < 12 && !nav.arrived) {
    nav.arrived = true;
    $('#nav').classList.add('arrived');
    $('#nav-dist-v').textContent = 'Na miejscu';
    $('#nav-dist-u').textContent = '';
    if (!nav.announced.has('arrive')) {
      nav.announced.add('arrive'); speak('Jesteś u celu');
      if (!nav.sim && typeof clearActive === 'function') clearActive();
      notify('Jesteś u celu', state.trip?.station || state.dest?.name || '');
    }
  }
}

/* ---------- Widok mapy 3D podczas jazdy ---------- */

// Ciemny motyw mapy na czas jazdy (jak na ekranach nawigacji)
const NAV_PAINT = {
  background: ['background-color', '#111114'],
  landuse: ['fill-color', '#16161a'],
  landcover: ['fill-color', '#151a17'],
  park: ['fill-color', '#151c18'],
  water: ['fill-color', '#0e131b'],
  building: ['fill-color', '#232328'],
  // asfalt ciemny, chodniki jaśniejsze – jak prawdziwa ulica nocą
  'road-service': ['line-color', '#2a2a30'], 'road-minor': ['line-color', '#2b2b31'],
  'road-secondary': ['line-color', '#2d2d33'], 'road-primary': ['line-color', '#2f2f36'], 'road-motorway': ['line-color', '#313138'],
  'road-service-casing': ['line-color', '#3a3a42'], 'road-minor-casing': ['line-color', '#41414a'],
  'road-secondary-casing': ['line-color', '#44444d'], 'road-primary-casing': ['line-color', '#46464f'], 'road-motorway-casing': ['line-color', '#2b2b31'],
  'street-name': ['text-color', '#8d8d96'], 'place-small': ['text-color', '#77777f'],
  'buildings-3d': ['fill-extrusion-color', ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 12], 0, '#232329', 80, '#303038']],
};
const navSaved = {};
function setNavTheme(on) {
  const map = state.map;
  if (!map || !state.mapReady) return;
  for (const [id, [prop, val]] of Object.entries(NAV_PAINT)) {
    if (!map.getLayer(id)) continue;
    try {
      if (on) { if (!(id in navSaved)) navSaved[id] = map.getPaintProperty(id, prop); map.setPaintProperty(id, prop, val); }
      else if (id in navSaved) { map.setPaintProperty(id, prop, navSaved[id]); delete navSaved[id]; }
    } catch {}
  }
  for (const id of ['poi', 'tram-stop-name', 'water-name', 'water-name-line', 'waterway-name']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
  }
  // Szeroka, świecąca wstęga trasy
  const zw = (a) => ['interpolate', ['exponential', 1.6], ['zoom'], ...a];
  // Podczas jazdy wstęga ma szerokość pasa ruchu (w metrach), więc leży na jezdni jak w rzeczywistości
  const mw = (m, minPx) => ['interpolate', ['exponential', 2], ['zoom'], 12, minPx, 15, Math.max(minPx, m / mPerPx(15)), 21, m / mPerPx(21)];
  const W = on
    ? { glow: mw(8, 14), line: mw(2.8, 7), core: mw(0.8, 2) }
    : { glow: zw([12, 18, 18, 18]), line: zw([12, 7, 18, 7]), core: zw([12, 2, 18, 2]) };
  if (map.getLayer('route-glow')) {
    map.setPaintProperty('route-glow', 'line-width', W.glow);
    map.setPaintProperty('route-glow', 'line-blur', on ? mw(4, 8) : 12);
    map.setPaintProperty('route-glow', 'line-opacity', on ? 0.6 : 0.55);
    map.setPaintProperty('route-line', 'line-width', W.line);
    map.setPaintProperty('route-core', 'line-width', W.core);
    map.setPaintProperty('route-core', 'line-opacity', on ? 0.7 : 0.9);
  }
  if (map.getLayer('tr-line')) {
    map.setPaintProperty('tr-line', 'line-width', on ? zw([12, 6, 18, 22]) : 6);
    map.setPaintProperty('tr-glow', 'line-width', on ? zw([12, 16, 18, 56]) : 16);
    map.setPaintProperty('tr-casing', 'line-width', on ? zw([12, 9, 18, 28]) : 10);
    map.setPaintProperty('tr-walk', 'line-width', on ? zw([12, 5, 18, 11]) : 3.5);
    map.setPaintProperty('tr-walk', 'line-color', on ? '#ffffff' : '#c7c7d1');
  }
}

// Pozostała część trasy (przejechana znika)
function routeAhead(route, d) {
  const i = segIndex(route, d), p = pointAt(route, d);
  return [route.fromXY(p.x, p.y), ...route.coords.slice(i + 1)];
}

/* ---------- Pasy ruchu na mapie przed skrzyżowaniem ---------- */

const LM_BEFORE = 260;   // długość odcinka z pasami przed manewrem (m)
const LM_RAMP = 80;      // na jakiej długości samochód zjeżdża na właściwy pas
let laneImgs = false;

function mppExpr(route, metres, minPx = 0) {
  // wielkość w metrach -> piksele (skala zależna od zoomu)
  const lat = route.coords[0][1] * Math.PI / 180;
  const px = (z) => Math.max(minPx, metres / (40075016 * Math.cos(lat) / (512 * 2 ** z)));
  return ['interpolate', ['exponential', 2], ['zoom'], 13, px(13), 21, px(21)];
}

// Strzałki jak malowane na jezdni: długi trzon + wypełniony grot (pole 32×56)
const ROAD_ARROWS = {
  straight: { body: 'M16 54V20', tip: [16, 3], a: -90 },
  right: { body: 'M12 54V30Q12 19 23 19', tip: [31, 19], a: 0 },
  left: { body: 'M20 54V30Q20 19 9 19', tip: [1, 19], a: 180 },
  'slight right': { body: 'M13 54V36L22 21', tip: [28, 10], a: -60 },
  'slight left': { body: 'M19 54V36L10 21', tip: [4, 10], a: -120 },
  'sharp right': { body: 'M11 54V24L22 34', tip: [29, 41], a: 45 },
  'sharp left': { body: 'M21 54V24L10 34', tip: [3, 41], a: 135 },
  uturn: { body: 'M23 54V20Q23 8 15 8Q8 8 8 20V30', tip: [8, 44], a: 90 },
};
const ARROW_KEYS = Object.keys(ROAD_ARROWS);
function laneArrowImage(key) {
  const A = ROAD_ARROWS[key] || ROAD_ARROWS.straight, k = 3;
  const c = document.createElement('canvas');
  c.width = 32 * k; c.height = 56 * k;
  const g = c.getContext('2d');
  g.scale(k, k);
  g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 5; g.lineCap = 'butt'; g.lineJoin = 'round';
  g.stroke(new Path2D(A.body));
  const r = (A.a * Math.PI) / 180, [tx, ty] = A.tip, L = 13, Wd = 8;
  const bx = tx - Math.cos(r) * L, by = ty - Math.sin(r) * L;
  g.beginPath();
  g.moveTo(tx, ty);
  g.lineTo(bx - Math.sin(r) * Wd, by + Math.cos(r) * Wd);
  g.lineTo(bx + Math.sin(r) * Wd, by - Math.cos(r) * Wd);
  g.closePath(); g.fill();
  return g.getImageData(0, 0, c.width, c.height);
}

function ensureLaneLayers(route) {
  const map = state.map;
  if (!map || !state.mapReady) return false;
  if (map.getSource('lanes')) return true;
  if (!laneImgs) {
    for (const k of ARROW_KEYS) if (!map.hasImage('lane-' + k)) map.addImage('lane-' + k, laneArrowImage(k), { sdf: true, pixelRatio: 3 });
    laneImgs = true;
  }
  const a = accent();
  const before = map.getLayer('route-glow') ? 'route-glow' : undefined;
  map.addSource('lanes', { type: 'geojson', data: emptyFC() });
  map.addSource('lane-arrows', { type: 'geojson', data: emptyFC() });
  map.addLayer({ id: 'lane-band', type: 'fill', source: 'lanes', filter: ['==', ['get', 'k'], 'band'],
    paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 1 } }, before);
  map.addLayer({ id: 'lane-target', type: 'fill', source: 'lanes', filter: ['==', ['get', 'k'], 'target'],
    paint: { 'fill-color': a.c, 'fill-opacity': 0.13 } }, before);
  map.addLayer({ id: 'lane-zebra', type: 'fill', source: 'lanes', filter: ['==', ['get', 'k'], 'zebra'],
    paint: { 'fill-color': '#d9d9e0', 'fill-opacity': 0.7 } }, before);
  const paintLine = (m, min, extra = {}) => ({ 'line-color': '#e2e2e8', 'line-width': mppExpr(route, m, min), 'line-opacity': 0.85, ...extra });
  map.addLayer({ id: 'lane-div', type: 'line', source: 'lanes', filter: ['==', ['get', 'k'], 'div'],
    paint: paintLine(0.15, 1.2, { 'line-dasharray': [6, 8] }) }, before);
  map.addLayer({ id: 'lane-solid', type: 'line', source: 'lanes', filter: ['==', ['get', 'k'], 'solid'],
    layout: { 'line-join': 'round' }, paint: paintLine(0.15, 1.2) }, before);
  map.addLayer({ id: 'lane-stop', type: 'line', source: 'lanes', filter: ['==', ['get', 'k'], 'stop'],
    paint: paintLine(0.5, 2) }, before);
  map.addLayer({ id: 'lane-arrow', type: 'symbol', source: 'lane-arrows',
    layout: {
      'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'rot'],
      'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
      'icon-allow-overlap': true, 'icon-ignore-placement': true,
      'icon-size': mppExpr(route, 7.5 / 56),
    },
    paint: { 'icon-color': ['case', ['get', 'ok'], '#ffffff', '#8a8a94'], 'icon-opacity': ['case', ['get', 'ok'], 0.95, 0.75] } });
  return true;
}

const lateral = (route, s, o) => {
  const p = pointAt(route, s), h = bearingAt(route, s - 3, s + 3);
  return route.fromXY(p.x + Math.cos(h) * o, p.y - Math.sin(h) * o);
};
// Linia równoległa do trasy, przesunięta w bok o off(s) metrów (+ = w prawo)
function offsetLine(route, s0, s1, off, step = 4) {
  const out = [], n = Math.max(1, Math.ceil((s1 - s0) / step));
  for (let i = 0; i <= n; i++) { const s = s0 + ((s1 - s0) * i) / n; out.push(lateral(route, s, off(s))); }
  return out;
}

// Jaka naprawdę jest ulica w danym miejscu trasy (klasa, jednokierunkowa?) – z kafelków mapy
const ROAD_IDS = ['road-motorway', 'road-primary', 'road-secondary', 'road-minor', 'road-service'];
function roadAt(route, s) {
  const map = state.map;
  const ids = ROAD_IDS.filter((id) => map.getLayer(id));
  if (!ids.length || typeof ROAD_M === 'undefined') return null; // styl zapasowy – brak danych
  const pt = map.project(lateral(route, s, 0));
  if (pt.x < 0 || pt.y < 0 || pt.x > innerWidth || pt.y > innerHeight) return undefined;
  const fs = map.queryRenderedFeatures([[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]], { layers: ids });
  const f = fs.find((x) => ROAD_CLASS[x.properties.class]);
  if (!f) return undefined;
  const ow = f.properties.oneway;
  const k = ROAD_CLASS[f.properties.class];
  return { k, oneway: ow === 1 || ow === -1 || ow === '1' || ow === '-1', color: (NAV_PAINT['road-' + k] || [])[1] || '#2d2d33' };
}

function laneGeometry(route, j, road, ti) {
  const st = route.steps[j], n = st.lanes.length;
  const prevAt = j > 0 ? route.steps[j - 1].at : 0;
  // Kolejność jak na prawdziwym wlocie: pasy -> linia zatrzymania -> przejście -> jezdnia poprzeczna
  const zEnd = st.at - ti.crossHalf - 1, zStart = zEnd - 4, stop = zStart - 1.5;
  const s0 = Math.max(prevAt + 5, st.at - LM_BEFORE);
  if (stop - s0 < 40) return null;
  const R = road && ROAD_M[road.k];
  const twoWay = !!(R && !road.oneway);
  // Szerokość pasa z prawdziwej szerokości jezdni (jak się nie mieści – jezdnia się poszerza, jak przed skrzyżowaniami)
  const W = R ? clamp((twoWay ? R.tw / 2 : R.ow) / n, 2.8, 3.5) : 3.2;
  const base = twoWay ? 0.35 : -(n * W) / 2; // dwukierunkowa: nasze pasy na prawej połowie, za osią
  const x = (i) => base + i * W;
  const feats = [];
  const F = (k, geometry, extra) => feats.push({ type: 'Feature', properties: { k, ...extra }, geometry });
  const line = (k, off, a = s0, b = stop) => F(k, { type: 'LineString', coordinates: offsetLine(route, a, b, () => off) });
  const poly = (k, o1, o2, a, b, extra) => {
    const L = offsetLine(route, a, b, () => o1, 2), Rr = offsetLine(route, a, b, () => o2, 2).reverse();
    F(k, { type: 'Polygon', coordinates: [[...L, ...Rr, L[0]]] }, extra);
  };
  // Nawierzchnia naszych pasów (przykrywa ogólne linie z mapy)
  poly('band', x(0) - 0.1, x(n) + 0.1, s0, stop, { c: road ? road.color : '#2d2d33' });
  const v = st.lanes.map((l, i) => (l.valid ? i : -1)).filter((i) => i >= 0);
  const allOk = v.length === n;
  if (!allOk) poly('target', x(v[0]) + 0.3, x(v[v.length - 1] + 1) - 0.3, s0 + LM_RAMP, stop);
  // Linie między pasami: przerywane, ostatnie 25 m przed skrzyżowaniem ciągłe
  const solidFrom = Math.max(s0, stop - 25);
  for (let i = 1; i < n; i++) { line('div', x(i), s0, solidFrom); line('solid', x(i), solidFrom, stop); }
  // Środek skrzyżowania bez linii (na prawdziwych skrzyżowaniach ich nie ma)
  const ourHalf = R ? (twoWay ? R.tw : R.ow) / 2 + 0.3 : x(n) + 0.3;
  {
    const h = bearingAt(route, st.at - 15, st.at - 2), c = pointAt(route, st.at);
    const ux = Math.sin(h), uy = Math.cos(h), rx = Math.cos(h), ry = -Math.sin(h);
    const pt = (a, o) => route.fromXY(c.x + ux * a + rx * o, c.y + uy * a + ry * o);
    const a0 = -ti.crossHalf - 0.5, a1 = ti.crossHalf + 0.5;
    F('band', { type: 'Polygon', coordinates: [[pt(a0, -ourHalf), pt(a1, -ourHalf), pt(a1, ourHalf), pt(a0, ourHalf), pt(a0, -ourHalf)]] }, { c: road ? road.color : '#2d2d33' });
  }
  // Linia zatrzymania i przejście dla pieszych
  F('stop', { type: 'LineString', coordinates: [lateral(route, stop, x(0)), lateral(route, stop, x(n))] });
  const zl = twoWay ? -R.tw / 2 : x(0), zr = x(n);
  for (let o = zl + 0.3; o + 0.5 <= zr; o += 1) poly('zebra', o, o + 0.5, zStart, zEnd);

  // Strzałki namalowane na jezdni (dwa rzędy)
  const arrows = [];
  for (const back of [7, 45]) {
    const s = stop - back;
    if (s < s0 + 10) continue;
    const h = bearingAt(route, s - 10, s);
    st.lanes.forEach((l, i) => {
      const key = ROAD_ARROWS[laneIconKey(l, st)] ? laneIconKey(l, st) : 'straight';
      arrows.push({ type: 'Feature', properties: { icon: 'lane-' + key, rot: (h * 180) / Math.PI, ok: !!l.valid },
        geometry: { type: 'Point', coordinates: lateral(route, s, x(i) + W / 2) } });
    });
  }
  // Pas docelowy: najbliższy właściwy pas po stronie manewru
  const mod = st.mod || '';
  const side = (list) => (/right/.test(mod) ? list[list.length - 1] : /left|uturn/.test(mod) ? list[0] : list[Math.floor((list.length - 1) / 2)]);
  const pick = allOk && !twoWay ? null : side(v);
  const target = pick == null ? 0 : x(pick) + W / 2;
  return { j, s0, s1: stop, at: st.at, target, lanes: { type: 'FeatureCollection', features: feats }, arrows: { type: 'FeatureCollection', features: arrows } };
}

// Ulica, w którą skręcamy: jej szerokość (gdzie stanąć) i prawa połowa (gdzie wjechać)
function turnInfo(route, j, nav) {
  nav.turns = nav.turns || {};
  if (nav.turns[j]) return nav.turns[j];
  const st = route.steps[j];
  const cross = roadAt(route, Math.min(route.total, st.at + 25));
  nav.turnTries = nav.turnKey === j ? (nav.turnTries || 0) + 1 : 1;
  nav.turnKey = j;
  if (cross === undefined && nav.turnTries < 10) return null;
  const R = cross && ROAD_M[cross.k];
  const t = {
    crossHalf: R ? (cross.oneway ? R.ow : R.tw) / 2 + 0.5 : 5,
    off2: R && !cross.oneway ? R.tw / 4 : 0,
  };
  return (nav.turns[j] = t);
}

// Boczne przesunięcie samochodu/trasy w strefie pasów
function laneOffset(lg, s) {
  if (!lg || s <= lg.s0 || s >= lg.at) return 0;
  const t = clamp((s - lg.s0) / LM_RAMP, 0, 1);
  return lg.target * t * t * (3 - 2 * t);
}

function clearLaneMap() {
  const map = state.map;
  if (!map || !map.getSource('lanes')) return;
  map.getSource('lanes').setData(emptyFC());
  map.getSource('lane-arrows').setData(emptyFC());
}

function currentLaneGeo(route, nav) {
  const map = state.map, d = nav.d;
  if (route.mode !== 'car' || !ensureLaneLayers(route)) return null;
  const j = route.steps.findIndex((s, k) => k > 0 && s.at > d + 2);
  const st = route.steps[j];
  if (st && st.lanes && st.at - d < LM_BEFORE + 60) {
    if (!nav.laneGeo || nav.laneGeo.j !== j || nav.laneGeo.route !== route) {
      // sprawdź na mapie, jaka to ulica (kilka prób, aż fragment będzie widoczny)
      const key = route.steps.indexOf(st);
      nav.roadTries = nav.roadKey === key ? (nav.roadTries || 0) + 1 : 1;
      nav.roadKey = key;
      const road = roadAt(route, Math.max(d + 15, st.at - 45));
      const ti = turnInfo(route, j, nav);
      if ((road === undefined || !ti) && nav.roadTries < 10) return null;
      nav.laneGeo = laneGeometry(route, j, road || null, ti || { crossHalf: 5, off2: 0 }) || { j, none: true };
      nav.laneGeo.route = route;
      if (nav.laneGeo.none) clearLaneMap();
      else { map.getSource('lanes').setData(nav.laneGeo.lanes); map.getSource('lane-arrows').setData(nav.laneGeo.arrows); }
    }
    return nav.laneGeo.none ? null : nav.laneGeo;
  }
  if (nav.laneGeo) { nav.laneGeo = null; clearLaneMap(); }
  return null;
}

function updateLaneMap(route, nav) {
  const map = state.map, d = nav.d;
  const lg = currentLaneGeo(route, nav);
  nav.lane = lg;
  // Prawy pas ruchu: na ulicy dwukierunkowej jedziemy prawą połową jezdni, nie po osi
  if (route.mode === 'car' && performance.now() - (nav.roadT || 0) > 500) {
    nav.roadT = performance.now();
    const r = roadAt(route, d + 4);
    if (r !== undefined) {
      nav.driveTarget = r && !r.oneway ? ROAD_M[r.k].tw / 4 : 0;
      nav.curHalf = r ? (r.oneway ? ROAD_M[r.k].ow : ROAD_M[r.k].tw) / 2 : 4;
    }
  }
  if (route.mode !== 'car') nav.driveTarget = 0;
  nav.driveOff = (nav.driveOff || 0) + ((nav.driveTarget || 0) - (nav.driveOff || 0)) * 0.35;
  const base = nav.driveOff;

  const j = route.steps.findIndex((st, k) => k > 0 && st.at > d + 2);
  const st = j > 0 ? route.steps[j] : null;
  const turnAt = st ? st.at : route.total;
  const h1 = bearingAt(route, turnAt - 15, turnAt - 2), h2 = bearingAt(route, turnAt + 2, turnAt + 15);
  const turning = !!st && st.type !== 'arrive' && Math.abs(angDiff(h1, h2)) > 0.45 && route.mode === 'car';
  const T = (turning && turnInfo(route, j, nav)) || { crossHalf: 5, off2: 0 };
  const stopAt = lg ? lg.s1 : turnAt - T.crossHalf - 2;
  const exitS = Math.min(route.total, turnAt + (nav.curHalf || 4) + 1);
  const nextAt = route.steps[j + 1] ? route.steps[j + 1].at : route.total;

  const offIn = (s) => {
    if (!lg) return base;
    const t = clamp((s - lg.s0) / LM_RAMP, 0, 1);
    return base + (lg.target - base) * t * t * (3 - 2 * t);
  };
  const offOut = (s) => T.off2 * clamp((nextAt - 25 - s) / 20, 0, 1);
  const offAt = (s) => {
    if (s <= stopAt) return offIn(s);
    if (!turning) return offIn(stopAt) * clamp((turnAt - s) / Math.max(1, turnAt - stopAt), 0, 1);
    if (s >= exitS) return offOut(s);
    const t = (s - stopAt) / Math.max(1, exitS - stopAt);
    return offIn(stopAt) + (offOut(exitS) - offIn(stopAt)) * t;
  };
  nav.offAt = offAt;

  let coords;
  if (!turning && Math.abs(base) < 0.3 && !lg) coords = routeAhead(route, d);
  else if (!turning) {
    coords = offsetLine(route, d, Math.min(turnAt, d + 600), offAt, 3);
    const after = Math.min(route.total, turnAt + 1), pa = pointAt(route, after);
    coords.push(route.fromXY(pa.x, pa.y), ...route.coords.slice(segIndex(route, after) + 1));
  } else {
    // dojazd właściwym pasem do linii zatrzymania
    coords = d < stopAt ? offsetLine(route, d, stopAt, offAt, 3) : [];
    // łuk skrętu: z pasu prosto na prawą połowę nowej ulicy
    const sA = Math.max(d, stopAt);
    const pA = pointAt(route, sA), oA = offAt(sA);
    const A = [pA.x + Math.cos(h1) * oA, pA.y - Math.sin(h1) * oA];
    const pB = pointAt(route, exitS), oB = offOut(exitS);
    const B = [pB.x + Math.cos(h2) * oB, pB.y - Math.sin(h2) * oB];
    const u1 = [Math.sin(h1), Math.cos(h1)], u2 = [Math.sin(h2), Math.cos(h2)];
    const cr = u1[0] * u2[1] - u1[1] * u2[0];
    let Cp = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    if (Math.abs(cr) > 0.1) {
      const t = ((B[0] - A[0]) * u2[1] - (B[1] - A[1]) * u2[0]) / cr;
      const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (t > 0 && t < L * 1.5) Cp = [A[0] + u1[0] * t, A[1] + u1[1] * t];
    }
    for (let i = coords.length ? 1 : 0; i <= 12; i++) {
      const t = i / 12, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
      coords.push(route.fromXY(a * A[0] + b * Cp[0] + c * B[0], a * A[1] + b * Cp[1] + c * B[1]));
    }
    // dalej prawą połową nowej ulicy, potem oś trasy
    const outEnd = Math.min(route.total, nextAt - 5, exitS + 300);
    if (outEnd > exitS + 3) coords.push(...offsetLine(route, exitS + 3, outEnd, offOut, 4).slice(1));
    const after = Math.min(route.total, Math.max(outEnd, exitS) + 1), pa = pointAt(route, after);
    coords.push(route.fromXY(pa.x, pa.y), ...route.coords.slice(segIndex(route, after) + 1));
  }
  map.getSource('route').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
}

// Pozycja strzałki na ekranie: zawsze nad dolnymi kartami
function placePuck() {
  const map = state.map, nav = $('#nav');
  if (!map || nav.hidden) return;
  const nb = $('.nav-bottom').getBoundingClientRect();
  const H = innerHeight;
  const y = clamp(nb.top - 64, H * 0.5, H * 0.8);
  nav.style.setProperty('--puck-y', y + 'px');
  map.setPadding({ top: Math.max(0, 2 * y - H), bottom: 0, left: 0, right: 0 });
}
addEventListener('resize', () => { if (state.nav) placePuck(); });

function renderMapNav() {
  const nav = state.nav, route = state.route, map = state.map;
  if (!map) return;
  const now = performance.now();
  if (route.mode !== 'transit' && now - nav.lastSlice > 250 && state.mapReady && map.getSource('route')) {
    nav.lastSlice = now;
    updateLaneMap(route, nav);
  }
  // Samochód jedzie właściwym pasem (płynnie zjeżdża razem ze wstęgą)
  const off = route.mode === 'car' && nav.offAt ? nav.offAt(nav.d) : 0;
  const ll = lateral(route, nav.d, off);
  const kmh = nav.speed * 3.6;
  // widok „za autem”: kamera nisko i blisko, widać pasy jak w samochodzie
  const V = NAV_VIEWS[nav.view] || NAV_VIEWS.drive;
  const base = (kmh > 90 ? 16.2 : kmh > 50 ? 16.8 : 17.4) + V.dz;
  nav.baseZoom = base;
  const zoom = clamp(base + nav.zoomOff, 13, 20.5);
  const over = nav.overviewUntil > now;
  $('#nav').classList.toggle('overview', over);
  if (over) return;
  if (nav.overviewUntil) { nav.overviewUntil = 0; }
  map.jumpTo({ center: ll, bearing: (nav.camH * 180) / Math.PI, pitch: nav.pitch, zoom });
  // strzałka/auto leży „na jezdni” – pochylone razem z kamerą
  const rot = `rotate(${angDiff(nav.camH, nav.arrowH).toFixed(3)}rad)`;
  $('.puck-arrow').style.transform = `perspective(420px) rotateX(${(nav.pitch * 0.7).toFixed(1)}deg) ${rot}`;
  $('.puck-car').style.transform = `perspective(500px) rotateX(${(nav.pitch * 0.55).toFixed(1)}deg) ${rot}`;
  $('#nav').classList.toggle('drive-view', nav.view === 'drive');
}

/* ---------- Widok Fokus (świecąca trasa na ciemnym tle) ---------- */

const cv = $('#focus');
const ctx = cv.getContext('2d');

function renderFocus() {
  const nav = state.nav, route = state.route, A = accent();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  if (!W || !H) return;

  // Tło
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#0a0a0c';
  ctx.fillRect(0, 0, W, H);
  const top = ctx.createLinearGradient(0, 0, 0, H);
  top.addColorStop(0, '#19181f'); top.addColorStop(0.45, '#0e0d13'); top.addColorStop(1, '#0c0b12');
  ctx.fillStyle = top; ctx.fillRect(0, 0, W, H);

  // Poświata od dołu
  const g = ctx.createRadialGradient(W / 2, H * 1.12, 0, W / 2, H * 1.12, H * 0.85);
  g.addColorStop(0, hexA(A.c, 0.95));
  g.addColorStop(0.22, hexA(A.c, 0.55));
  g.addColorStop(0.45, hexA(A.c, 0.18));
  g.addColorStop(0.7, hexA(A.c, 0.05));
  g.addColorStop(1, hexA(A.c, 0));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  const p = pointAt(route, nav.d);
  const sh = Math.sin(nav.camH), ch = Math.cos(nav.camH);
  const cx = W / 2, cy = H * 0.63, hy = H * 0.2;
  const S = Math.min(W, H * 0.62) / 46; // px na metr przy pozycji użytkownika
  const Dp = 95;                      // siła perspektywy

  const proj = (x, y) => {
    const dx = x - p.x, dy = y - p.y;
    const f = dx * sh + dy * ch, r = dx * ch - dy * sh;
    const k = Dp / (Dp + Math.max(f, -0.62 * Dp));
    return [cx + r * S * k, hy + (cy - hy) * k, k];
  };

  // Próbkowanie trasy wokół pozycji
  const from = Math.max(0, nav.d - 140), to = Math.min(route.total, nav.d + 900);
  const samples = [];
  for (let s = from; s <= to; ) {
    const q = pointAt(route, s);
    samples.push({ s, x: q.x, y: q.y });
    if (s === to) break;
    s = Math.min(to, s + 2.5 + Math.max(0, s - nav.d) * 0.02);
  }
  if (samples.length < 2) return;
  // Zaokrąglenie zakrętów (średnia ruchoma w metrach), jak łuk drogi
  for (let pass = 0; pass < 4; pass++) {
    const src = samples.map((q) => [q.x, q.y]);
    for (let i = 1; i < samples.length - 1; i++) {
      let sx = 0, sy = 0, n = 0;
      for (let k = -2; k <= 2; k++) {
        const q = src[clamp(i + k, 0, src.length - 1)];
        sx += q[0]; sy += q[1]; n++;
      }
      samples[i].x = sx / n; samples[i].y = sy / n;
    }
  }

  // Krawędzie i pasy drogi (przesunięte w metrach, więc zwężają się z perspektywą)
  const defN = route.mode === 'car' ? 2 : 1;
  const halfFor = (n) => (n * LANE_W) / 2 + 2.2;
  const L = [], R = [], C = [], geo = [];
  for (let i = 0; i < samples.length; i++) {
    const a = samples[Math.max(0, i - 1)], b = samples[Math.min(samples.length - 1, i + 1)];
    let nx = -(b.y - a.y), ny = b.x - a.x; // normalna w lewo
    const n = Math.hypot(nx, ny) || 1; nx /= n; ny /= n;
    const sm = samples[i];
    const z = route.mode === 'car' ? laneZoneAt(route, sm.s) : null;
    const w = z ? z.w : 0;
    const half = halfFor(defN) + ((z ? halfFor(z.n) : halfFor(defN)) - halfFor(defN)) * w;
    const cOff = z ? z.p * w : 0;            // środek jezdni względem trasy (w lewo)
    const nEff = z && w > 0.5 ? z.n : defN;
    const at = (q) => proj(sm.x + nx * (cOff - q), sm.y + ny * (cOff - q)); // q: + = w prawo od środka
    geo.push({ at, half, nEff, z, w, s: sm.s });
    L.push(at(-half));
    R.push(at(half));
    C.push(proj(sm.x, sm.y).concat(sm.s));
  }

  // Nawierzchnia
  smoothPath(ctx, L.concat(R.slice().reverse()));
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  ctx.fill();

  // Podświetlenie właściwych pasów przed manewrem
  const zoneIdx = geo.map((g, i) => (g.z && g.w > 0.5 ? i : -1)).filter((i) => i >= 0);
  if (zoneIdx.length > 1) {
    const g0 = geo[zoneIdx[0]];
    const laneW = (2 * g0.half - 4.4) / g0.nEff;
    g0.z.lanes.forEach((ln, li) => {
      if (!ln.valid) return;
      const band = (side) => zoneIdx.map((i) => {
        const g = geo[i], lw = (2 * g.half - 4.4) / g.nEff;
        return g.at(-g.half + 2.2 + (li + side) * lw);
      });
      void laneW;
      const left = band(0.06), right = band(0.94);
      smoothPath(ctx, left.concat(right.reverse()));
      ctx.closePath();
      const gr = ctx.createLinearGradient(0, hy, 0, cy);
      gr.addColorStop(0, hexA(A.c, 0));
      gr.addColorStop(1, hexA(A.c, 0.16));
      ctx.fillStyle = gr;
      ctx.fill();
    });
  }

  // Linie krawędzi
  const edgeGrad = ctx.createLinearGradient(0, hy, 0, H);
  edgeGrad.addColorStop(0, 'rgba(255,255,255,0)');
  edgeGrad.addColorStop(0.25, 'rgba(255,255,255,0.17)');
  edgeGrad.addColorStop(1, 'rgba(255,255,255,0.11)');
  ctx.strokeStyle = edgeGrad;
  ctx.lineWidth = 1.3 * dpr;
  for (const E of [L, R]) {
    smoothPath(ctx, E);
    ctx.stroke();
  }

  // Przerywane linie między pasami (kreski „przesuwają się” razem z jazdą)
  const DASH = 4, GAP = 7;
  ctx.lineCap = 'butt';
  for (let i = 0; i < geo.length - 1; i++) {
    const g = geo[i], h = geo[i + 1];
    if (g.s > nav.d + 420 || g.nEff < 2 || h.nEff !== g.nEff) continue;
    const ph = ((g.s % (DASH + GAP)) + DASH + GAP) % (DASH + GAP);
    if (ph > DASH) continue;
    const lw = (2 * g.half - 4.4) / g.nEff, lw2 = (2 * h.half - 4.4) / h.nEff;
    for (let j = 1; j < g.nEff; j++) {
      const a = g.at(-g.half + 2.2 + j * lw), b = h.at(-h.half + 2.2 + j * lw2);
      const fade = clamp((a[1] - hy) / ((cy - hy) * 0.6), 0, 1);
      if (fade < 0.02) continue;
      ctx.strokeStyle = `rgba(255,255,255,${0.28 * fade})`;
      ctx.lineWidth = 1.6 * dpr * Math.min(a[2], 1.6);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
  }

  // Świecąca trasa — osobno odcinek przed i za użytkownikiem, każdy jedną ścieżką
  const ahead = C.filter((q) => q[3] >= nav.d - 0.5);
  const behind = C.filter((q) => q[3] <= nav.d + 0.5);
  ahead.unshift([cx, cy, 1, nav.d]); behind.push([cx, cy, 1, nav.d]);
  const path = (pts) => smoothPath(ctx, pts);
  const passes = [
    { w: 13, c: A.c, a: 0.55, blur: 34 },
    { w: 6.5, c: A.c, a: 1, blur: 10 },
    { w: 2.4, c: A.light, a: 0.95, blur: 0 },
  ];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const ps of passes) {
    const ga = ctx.createLinearGradient(0, hy + (cy - hy) * 0.1, 0, cy);
    ga.addColorStop(0, hexA(ps.c, 0)); ga.addColorStop(0.45, hexA(ps.c, ps.a * 0.8)); ga.addColorStop(1, hexA(ps.c, ps.a));
    const gb = ctx.createLinearGradient(0, cy, 0, H);
    gb.addColorStop(0, hexA(ps.c, ps.a)); gb.addColorStop(1, hexA(ps.c, ps.a * 0.45));
    ctx.shadowColor = ps.blur ? hexA(A.c, 0.9) : 'transparent';
    ctx.shadowBlur = ps.blur * dpr;
    ctx.lineWidth = ps.w * dpr;
    if (ahead.length > 1) { ctx.strokeStyle = ga; path(ahead); ctx.stroke(); }
    if (behind.length > 1) { ctx.strokeStyle = gb; ctx.lineWidth = ps.w * dpr * 1.25; path(behind); ctx.stroke(); }
  }
  ctx.shadowBlur = 0;

  // Wygaszenie przy horyzoncie (pod nagłówkiem)
  const fadeTop = ctx.createLinearGradient(0, 0, 0, hy + H * 0.16);
  fadeTop.addColorStop(0, 'rgba(18,18,22,1)');
  fadeTop.addColorStop(0.55, 'rgba(14,14,17,0.92)');
  fadeTop.addColorStop(1, 'rgba(12,12,14,0)');
  ctx.fillStyle = fadeTop;
  ctx.fillRect(0, 0, W, hy + H * 0.16);

  // Strzałka
  const rel = angDiff(nav.camH, nav.arrowH);
  const s = 24 * dpr;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rel);
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.82, s * 0.74);
  ctx.quadraticCurveTo(0, s * 0.46, -s * 0.82, s * 0.74);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.shadowColor = A.c;
  ctx.shadowBlur = 26 * dpr;
  const fill = ctx.createLinearGradient(0, -s, 0, s);
  fill.addColorStop(0, '#ffffff');
  fill.addColorStop(0.35, '#f4f2ff');
  fill.addColorStop(1, A.light);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 5 * dpr;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.restore();
}

/* ---------------- Status i wyspa ---------------- */

/* ---------------- Status punktualności (kolor aplikacji) ---------------- */

function currentDelay() {
  const n = state.nav;
  if (n && state.route && state.route.mode === 'transit') return tripDelay(state.trip);
  if (n) return n.eta0 && n.etaNow ? Math.round((n.etaNow - n.eta0) / 60000) : null;
  return state.trip ? tripDelay(state.trip) : null;
}
function updateStatus() {
  const lv = delayLevel(currentDelay());
  if (lv !== settings.accent) { settings.accent = lv; applyAccent(); }
}
setInterval(updateStatus, 5000);

/* ---------------- Wyspa (wszystkie funkcje w jednym miejscu) ---------------- */

const island = $('#island');
function setIsland(open) {
  island.classList.toggle('open', open);
  if (open) renderIslandList(true);
}
$('#isl-pill').addEventListener('click', () => setIsland(true));
$('#isl-close').addEventListener('click', () => setIsland(false));
$('#nav').addEventListener('pointerdown', (e) => {
  if (island.classList.contains('open') && !island.contains(e.target)) setIsland(false);
});
$('#nav-share').addEventListener('click', async () => {
  const eta = $('#nav-eta').textContent;
  const where = state.trip?.station || state.dest?.name || 'na miejscu';
  const text = `Będę ${where === 'na miejscu' ? 'na miejscu' : 'w: ' + where} o ${eta}.`;
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast('Skopiowano: ' + text); }
  } catch {}
});

const fmtIn = (m) => (m == null ? '' : m <= 0 ? 'teraz' : m < 60 ? `za ${m} min` : `za ${Math.floor(m / 60)} h ${m % 60} min`);

// Minuty do punktu trasy (w symulacji z prędkości odcinków, w realu z rozkładu na żywo)
function simMinTo(at) {
  const n = state.nav, steps = state.route.steps;
  let t = 0, d = n.d;
  for (let k = 0; k < steps.length - 1 && d < at; k++) {
    const a = steps[k].at, b = steps[k + 1].at;
    if (b <= d) continue;
    t += (Math.min(b, at) - Math.max(a, d)) / (steps[k].speed || 1.4);
    d = Math.min(b, at);
  }
  return Math.round(t / 60 / (n.simMul || 1));
}

function delayText(d) { return d == null ? '' : d <= 0 ? 'na czas' : `+${d} min`; }

function updateIsland(j) {
  const n = state.nav, route = state.route, steps = route.steps, step = steps[j];
  const d = currentDelay();
  let text;
  if (route.mode === 'transit' && state.trip) {
    const l = step.leg != null ? state.trip.legs[step.leg] : null;
    if (step.type === 'board' && l) {
      const m = n.sim ? simMinTo(step.at) : minsUntil(l.start);
      text = `${VEH[l.mode]?.n || 'Odjazd'} ${l.line} · ${fmtIn(m)}`;
    } else if (step.type === 'alight' && l) {
      const idx = step.stopsAt.findIndex((a) => a > n.d + 15);
      const name = idx >= 0 && idx < l.stops.length ? l.stops[idx].name : l.to.name;
      const m = n.sim ? simMinTo(step.stopsAt[Math.max(0, idx)]) : minsUntil(idx >= 0 && idx < l.stops.length ? l.stops[idx].time : l.end);
      text = `${name} · ${fmtIn(m)}`;
    } else text = `Przyjazd ${$('#nav-eta').textContent}`;
  } else text = `Przyjazd ${$('#nav-eta').textContent} · ${$('#nav-rdist').textContent} ${$('#nav-rdist-u').textContent}`;
  if ($('#isl-text').textContent !== text) $('#isl-text').textContent = text;
  $('#isl-badge').textContent = delayText(d);
  const lv = delayLevel(d);
  $('#isl-status').textContent = d == null ? (route.mode === 'transit' ? 'Wg rozkładu (brak danych na żywo)' : 'Bez opóźnień') : lv === 'green' ? 'Na czas' : `${lv === 'yellow' ? 'Lekkie' : 'Duże'} opóźnienie · +${d} min`;
  $('#isl-eta').textContent = `Przyjazd ${$('#nav-eta').textContent} · zostało ${$('#nav-rtime').textContent} ${$('#nav-rtime-u').textContent}`;
  if (island.classList.contains('open')) renderIslandList();
}

let islListT = 0;
function renderIslandList(force) {
  const n = state.nav;
  if (!n) return;
  const now = performance.now();
  if (!force && now - islListT < 1000) return;
  islListT = now;
  const route = state.route, box = $('#isl-list');
  if (route.mode === 'transit' && state.trip) {
    $('#isl-sec-title').textContent = 'Stacje i opóźnienia';
    const rows = [];
    state.trip.legs.forEach((l, i) => {
      if (l.walk) return;
      const bs = route.steps.find((s) => s.type === 'board' && s.leg === i);
      const as = route.steps.find((s) => s.type === 'alight' && s.leg === i);
      if (!bs || !as) return;
      rows.push(`<div class="st-head">${lineBadge(l)}<span>→ ${escapeHtml(l.headsign || l.to.name)}</span>${l.realtime ? `<span class="rt ${delayLevel(l.delayEnd)}">${delayText(Math.max(l.delay, l.delayEnd))}</span>` : ''}</div>`);
      const pts = [
        { name: l.from.name, time: l.start, sched: l.sched, at: bs.at, kind: 'board' },
        ...l.stops.map((st, k) => ({ name: st.name, time: st.time, sched: st.sched, at: as.stopsAt[k] })),
        { name: l.to.name, time: l.end, sched: l.endSched, at: as.at, kind: 'alight' },
      ];
      let nextMarked = false;
      for (const p of pts) {
        const passed = n.d > p.at + 8;
        const isNext = !passed && !nextMarked; if (isNext) nextMarked = true;
        const late = Math.round((p.time - p.sched) / 60000);
        const m = passed ? null : n.sim ? simMinTo(p.at) : minsUntil(p.time);
        rows.push(`<div class="st-row${passed ? ' passed' : ''}${isNext ? ' next' : ''}${p.kind ? ' ' + p.kind : ''}">
          <i></i>
          <div class="st-name"><b>${escapeHtml(p.name)}</b>${p.kind === 'board' ? '<small>Wsiadasz</small>' : p.kind === 'alight' ? '<small>Wysiadasz</small>' : ''}</div>
          <div class="st-time">${late > 0 ? `<s>${fmtClock(p.sched)}</s> ` : ''}<b class="${late > 0 ? 'rt ' + delayLevel(late) : ''}">${fmtClock(p.time)}</b><small>${passed ? 'minięta' : fmtIn(m)}</small></div>
        </div>`);
      }
    });
    box.innerHTML = rows.join('') || '<div class="muted">Brak danych o stacjach</div>';
    box.querySelector('.st-row.next')?.scrollIntoView({ block: 'nearest' });
  } else {
    $('#isl-sec-title').textContent = 'Następne manewry';
    const j = route.steps.findIndex((s, k) => k > 0 && s.at > n.d + 2);
    box.innerHTML = route.steps.slice(Math.max(1, j), Math.max(1, j) + 6).map((s) => {
      const desc = describe(s), dd = fmtDist(Math.max(0, s.at - n.d));
      return `<div class="mv-row">${svgIcon(desc.icon)}<div><b>${escapeHtml(desc.verb || desc.label)}</b><small>${desc.title && desc.title !== (desc.verb || desc.label) ? escapeHtml(desc.title) : ''}</small></div><span>${dd.v} ${dd.u}</span></div>`;
    }).join('');
  }
}

/* ---------------- Powiadomienia o podróży ---------------- */

const notifSupported = () => 'Notification' in window;
async function notify(title, body, tag = 'trip') {
  if (!settings.notif || !notifSupported() || Notification.permission !== 'granted') return;
  const opt = { body, tag, renotify: true, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', lang: 'pl' };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) await reg.showNotification(title, opt);
    else new Notification(title, opt);
  } catch {}
}
async function setNotif(on) {
  if (on) {
    if (!notifSupported()) {
      toast(/iPhone|iPad/.test(navigator.userAgent) ? 'Dodaj aplikację do ekranu głównego (Udostępnij → Do ekranu początkowego), potem włącz powiadomienia' : 'Ta przeglądarka nie obsługuje powiadomień', 4200);
      on = false;
    } else {
      let perm = Notification.permission;
      if (perm === 'default') { try { perm = await Notification.requestPermission(); } catch { perm = 'denied'; } }
      if (perm !== 'granted') { toast('Powiadomienia zablokowane – zezwól w Ustawieniach iPhone’a', 3500); on = false; }
    }
  }
  settings.notif = on; store.set('notif', on);
  $('#set-notif').checked = on;
  $('#nav-notif').classList.toggle('on', on);
  $('#nav-notif small').textContent = on ? 'Powiadom. wł.' : 'Powiadom.';
  if (on) notify('Powiadomienia włączone', 'Dam znać o odjeździe, wysiadaniu i opóźnieniach.', 'info');
}
$('#set-notif').addEventListener('change', (e) => setNotif(e.target.checked));
$('#nav-notif').addEventListener('click', () => setNotif(!settings.notif));
$('#nav-notif').classList.toggle('on', settings.notif);

// Zdarzenia podczas jazdy -> powiadomienia (każde tylko raz)
function checkNotify(j) {
  const n = state.nav, route = state.route;
  if (!n || !settings.notif) return;
  const now = performance.now();
  if (now - (n.notifT || 0) < 1000) return;
  n.notifT = now;
  n.notified = n.notified || new Set();
  const once = (key, title, body) => { if (!n.notified.has(key)) { n.notified.add(key); notify(title, body); } };
  const step = route.steps[j];
  const eta = $('#nav-eta').textContent;
  if (route.mode === 'transit' && state.trip && step && step.leg != null) {
    const l = state.trip.legs[step.leg];
    const veh = `${VEH[l.mode]?.n || 'Linia'} ${l.line}`;
    if (step.type === 'board') {
      const m = n.sim ? simMinTo(step.at) : minsUntil(l.start);
      if (m <= 5) once('dep' + step.leg, `Odjazd za ${Math.max(0, m)} min · ${veh}`,
        `${l.track ? fmtTrack(l.track, true) + ' · ' : ''}${l.from.name} → ${l.headsign || l.to.name}`);
    } else if (step.type === 'alight') {
      const dl = l.realtime && l.delayEnd > 0 ? ` (+${l.delayEnd} min)` : '';
      once('on' + step.leg, `Jedziesz: ${veh}`, `Wysiadasz: ${l.to.name} o ${fmtClock(l.end)}${dl}`);
      const left = step.stopsAt.filter((a) => a > n.d + 15).length;
      if (left === 2) once('s2' + step.leg, 'Za 2 stacje wysiadasz', `${l.to.name} · ${fmtClock(l.end)}${dl}`);
      if (left === 1) once('s1' + step.leg, `Następna stacja: ${l.to.name}`, 'Przygotuj się do wysiadania');
    }
  }
  // Zmiana opóźnienia o co najmniej 2 min
  const d = currentDelay();
  if (d != null) {
    if (n.notifDelay == null) {
      n.notifDelay = d;
      if (d > 1) notify(`Opóźnienie +${d} min`, `Przewidywany przyjazd ${eta}`);
    } else if (Math.abs(d - n.notifDelay) >= 2) {
      notify(d > n.notifDelay ? `Opóźnienie rośnie: +${d} min` : d > 1 ? `Opóźnienie maleje: +${d} min` : 'Znów na czas', `Przewidywany przyjazd ${eta}`);
      n.notifDelay = d;
    }
  }
}

/* ---------------- Ustawienia ---------------- */

let sheetBeforeSettings = '#sheet-search';
$('#btn-settings').addEventListener('click', () => {
  if (!$('#sheet-settings').hidden) { showSheet(sheetBeforeSettings); return; }
  sheetBeforeSettings = visibleSheet() === '#sheet-settings' ? null : visibleSheet();
  $('#set-voice').checked = settings.voice;
  $('#set-notif').checked = settings.notif;
  showSheet('#sheet-settings');
});
$('#settings-close').addEventListener('click', () => showSheet(sheetBeforeSettings));
$('#set-voice').addEventListener('change', (e) => { settings.voice = e.target.checked; store.set('voice', settings.voice); });

$('#btn-locate').addEventListener('click', () => {
  startGeo();
  if (!state.here) { toast('Szukam lokalizacji…'); return; }
  startCompass();
  // 1. stuknięcie: śledzenie z obrotem w kierunku jazdy · kolejne: przełącza obrót / północ u góry
  if (state.follow) {
    cam.headingUp = !cam.headingUp;
    store.set('headingUp', cam.headingUp);
    toast(cam.headingUp ? 'Mapa obraca się w kierunku jazdy' : 'Północ u góry', 1500);
  }
  setFollow(true);
  const h = cam.headingUp ? currentHeading() : null;
  cam.pLat = state.here.lat; cam.pLon = state.here.lon; cam.tLat = state.here.lat; cam.tLon = state.here.lon;
  state.map?.flyTo({ center: [state.here.lon, state.here.lat], zoom: Math.max(15, state.map.getZoom()), bearing: h != null ? h : 0, duration: 900 });
});
camLoop();
// obrót mapy dwoma palcami = koniec śledzenia
setTimeout(function hookRotate() {
  if (!state.map) return setTimeout(hookRotate, 300);
  state.map.on('rotatestart', (e) => { if (e.originalEvent) setFollow(false); });
}, 300);

/* ---------------- Start ---------------- */

applyAccent();
updatePlanner();
addEventListener('resize', updatePlanner);
showSheet(null);
initMap();
startGeo();

// Automatyczna aktualizacja: po powrocie do aplikacji sprawdź, czy jest nowa wersja
const APP_VERSION = '28';
async function checkUpdate() {
  if (state.nav || location.protocol !== 'https:') return; // nie przerywaj jazdy
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const v = (await r.json()).v;
    if (v && v !== APP_VERSION) {
      // zabezpieczenie przed pętlą przeładowań, gdy przeglądarka poda jeszcze stary plik
      const key = 'upd-' + v, last = +sessionStorage.getItem(key) || 0;
      if (Date.now() - last < 10 * 60000) return;
      sessionStorage.setItem(key, Date.now());
      try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch {}
      location.reload();
    }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
setTimeout(checkUpdate, 4000);
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Do testów i debugowania
window.__nav = { state, buildRoute, startNav, stopNav, describe };
