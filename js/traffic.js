'use strict';

/* =========================================================
   Ruch drogowy: korki (kolory na drogach), wypadki i utrudnienia
   Dane: TomTom Traffic (darmowy klucz użytkownika, trzymany tylko w telefonie)
   ========================================================= */

const TT = {
  key: store.get('tomtomKey', ''),
  on: store.get('traffic', false),
  inc: [], box: null, at: 0, busy: false, markers: [], popup: null, t: 0,
  route: null, routeInc: [], said: new Set(), routeAt: 0,
};
const TT_API = 'https://api.tomtom.com/traffic/services/5/incidentDetails';
const TT_FIELDS = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},startTime,endTime,from,to,length,delay,roadNumbers}}}';

// kategorie TomTom → nazwa, ikonka, kolor
const INC = {
  0: ['Utrudnienie', '⚠️', '#8e8e93'],
  1: ['Wypadek', '💥', '#ff375f'],
  2: ['Mgła', '🌫️', '#8e8e93'],
  3: ['Niebezpiecznie', '⚠️', '#ff9f0a'],
  4: ['Deszcz', '🌧️', '#64d2ff'],
  5: ['Gołoledź', '🧊', '#64d2ff'],
  6: ['Korek', '🚗', '#ff453a'],
  7: ['Zwężenie', '↘️', '#ff9f0a'],
  8: ['Droga zamknięta', '⛔', '#d70015'],
  9: ['Roboty drogowe', '🚧', '#ff9f0a'],
  10: ['Silny wiatr', '💨', '#8e8e93'],
  11: ['Zalanie', '🌊', '#0a84ff'],
  14: ['Zepsuty pojazd', '🛠️', '#ff9f0a'],
};
const MAG = ['#8e8e93', '#ffcc00', '#ff9f0a', '#ff453a', '#d70015'];
const incInfo = (p) => INC[p.iconCategory] || INC[0];

/* ---------------- Pobieranie ---------------- */

async function ttIncidents(bbox) {
  const p = new URLSearchParams({
    key: TT.key, bbox: bbox.map((v) => v.toFixed(5)).join(','), fields: TT_FIELDS,
    language: 'pl-PL', timeValidityFilter: 'present',
  });
  const r = await fetch(`${TT_API}?${p}`);
  if (r.status === 403 || r.status === 401) throw Object.assign(new Error('klucz'), { key: true });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  return (d.incidents || []).map((x) => {
    const g = x.geometry || {};
    const coords = g.type === 'Point' ? [g.coordinates] : g.coordinates || [];
    return { id: x.properties.id, p: x.properties, coords, type: g.type };
  }).filter((x) => x.coords.length);
}
// TomTom przyjmuje obszar do 10 000 km² – większy dzielimy
const bboxArea = (b) => {
  const lat = ((b[1] + b[3]) / 2) * Math.PI / 180;
  return (b[2] - b[0]) * 111.3 * Math.cos(lat) * (b[3] - b[1]) * 111.3;
};

async function loadTrafficView(force) {
  const map = state.map;
  if (!TT.on || !TT.key || !map || TT.busy) return;
  const b = map.getBounds();
  let box = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  const inBox = TT.box && box[0] >= TT.box[0] && box[1] >= TT.box[1] && box[2] <= TT.box[2] && box[3] <= TT.box[3];
  if (!force && inBox && Date.now() - TT.at < 120000) return;
  const dx = (box[2] - box[0]) * 0.25, dy = (box[3] - box[1]) * 0.25;
  box = [box[0] - dx, box[1] - dy, box[2] + dx, box[3] + dy];
  // przy dużym oddaleniu – tylko środek widoku
  while (bboxArea(box) > 9500) {
    const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
    box = [cx - (cx - box[0]) * 0.7, cy - (cy - box[1]) * 0.7, cx + (box[2] - cx) * 0.7, cy + (box[3] - cy) * 0.7];
  }
  TT.busy = true;
  try {
    TT.inc = await ttIncidents(box);
    TT.box = box; TT.at = Date.now();
    drawIncidents();
  } catch (e) {
    if (e.key) { toast('Klucz TomTom jest nieprawidłowy – sprawdź w ustawieniach'); setTraffic(false); }
    else console.warn('ruch', e);
  } finally { TT.busy = false; }
}

/* ---------------- Mapa ---------------- */

function addTrafficLayers() {
  const map = state.map;
  if (!map || !TT.key || map.getSource('tt-flow')) return;
  const before = map.getLayer('veh-halo') ? 'veh-halo' : map.getLayer('route-glow') ? 'route-glow' : undefined;
  map.addSource('tt-flow', {
    type: 'raster', tileSize: 256, maxzoom: 22,
    tiles: [`https://api.tomtom.com/traffic/map/4/tile/flow/relative0-dark/{z}/{x}/{y}.png?key=${encodeURIComponent(TT.key)}&thickness=8&tileSize=256`],
    attribution: '© TomTom',
  });
  map.addLayer({ id: 'tt-flow', type: 'raster', source: 'tt-flow', minzoom: 6, paint: { 'raster-opacity': 0.9 }, layout: { visibility: TT.on ? 'visible' : 'none' } }, before);
  map.addSource('tt-inc', { type: 'geojson', data: emptyFC() });
  map.addLayer({
    id: 'tt-inc-line', type: 'line', source: 'tt-inc',
    layout: { 'line-cap': 'round', 'line-join': 'round', visibility: TT.on ? 'visible' : 'none' },
    paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 16, 7], 'line-opacity': 0.85, 'line-dasharray': [1, 0.6] },
  }, before);
}

function clearIncidentMarkers() { TT.markers.forEach((m) => m.remove()); TT.markers = []; }
function drawIncidents() {
  const map = state.map;
  if (!map) return;
  addTrafficLayers();
  clearIncidentMarkers();
  const src = map.getSource('tt-inc');
  if (!TT.on) { src?.setData(emptyFC()); return; }
  const list = TT.inc.slice().sort((a, b) => (b.p.magnitudeOfDelay || 0) - (a.p.magnitudeOfDelay || 0));
  src?.setData({
    type: 'FeatureCollection',
    features: list.filter((x) => x.type === 'LineString' && x.p.iconCategory !== 6).map((x) => ({
      type: 'Feature', geometry: { type: 'LineString', coordinates: x.coords }, properties: { c: incInfo(x.p)[2] },
    })),
  });
  // ikonki: wszystkie wypadki i zamknięcia + najpoważniejsze pozostałe
  const shown = list.filter((x, i) => [1, 8, 14].includes(x.p.iconCategory) || i < 80).slice(0, 120);
  for (const x of shown) {
    const [name, emo] = incInfo(x.p);
    const el = document.createElement('button');
    el.className = `inc-pin cat${x.p.iconCategory}`;
    el.style.setProperty('--c', x.p.iconCategory === 6 ? MAG[x.p.magnitudeOfDelay || 0] : incInfo(x.p)[2]);
    el.textContent = emo;
    el.setAttribute('aria-label', name);
    el.addEventListener('click', (e) => { e.stopPropagation(); showIncident(x); });
    TT.markers.push(new maplibregl.Marker({ element: el }).setLngLat(x.coords[0]).addTo(map));
  }
}

function incText(x) {
  const p = x.p, [name] = incInfo(p);
  const ev = (p.events || []).map((e) => e.description).filter(Boolean);
  const title = ev[0] && !new RegExp('^' + name, 'i').test(ev[0]) && p.iconCategory !== 6 ? ev[0] : name;
  const extra = ev.slice(title === ev[0] ? 1 : 0).filter((e) => e !== title);
  const road = (p.roadNumbers || []).join(', ');
  const where = [p.from, p.to].filter(Boolean).join(' → ');
  const delay = p.delay ? `+${Math.max(1, Math.round(p.delay / 60))} min` : '';
  const len = p.length ? fmtDist(p.length).s : '';
  return { title, extra, road, where, delay, len };
}
function showIncident(x) {
  if (typeof closeVehicle === 'function') closeVehicle();
  TT.popup?.remove();
  const t = incText(x), [, emo] = incInfo(x.p);
  const el = document.createElement('div');
  el.className = 'veh-pop inc-pop';
  el.innerHTML = `<div class="vp-h"><span class="inc-emo">${emo}</span><b></b></div>
    ${t.road || t.where ? '<div class="vp-r ip-where"></div>' : ''}
    ${t.extra.length ? '<div class="vp-r ip-extra"></div>' : ''}
    <div class="vp-r">${[t.delay ? `<span class="rt red">${t.delay}</span>` : '', t.len ? `odcinek ${t.len}` : '', x.p.startTime ? 'od ' + fmtClock(new Date(x.p.startTime)) : ''].filter(Boolean).join(' · ')}</div>`;
  el.querySelector('b').textContent = t.title;
  if (el.querySelector('.ip-where')) el.querySelector('.ip-where').textContent = [t.road, t.where].filter(Boolean).join(' · ');
  if (el.querySelector('.ip-extra')) el.querySelector('.ip-extra').textContent = t.extra.join(' · ');
  TT.popup = new maplibregl.Popup({ closeButton: false, offset: 16, className: 'veh-popup', maxWidth: '280px' })
    .setLngLat(x.coords[0]).setDOMContent(el).addTo(state.map);
}

function setTraffic(on) {
  TT.on = on;
  store.set('traffic', on);
  $('#btn-traffic').classList.toggle('active', on);
  const map = state.map;
  if (on) addTrafficLayers();
  for (const id of ['tt-flow', 'tt-inc-line']) if (map?.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  if (on) loadTrafficView(true); else { clearIncidentMarkers(); TT.popup?.remove(); }
}

$('#btn-traffic').addEventListener('click', () => {
  if (!TT.key) {
    toast('Dodaj darmowy klucz TomTom w ustawieniach, żeby widzieć korki i wypadki', 3800);
    showSheet('#sheet-settings');
    setTimeout(() => $('#set-tomtom').scrollIntoView({ behavior: 'smooth', block: 'center' }), 300);
    return;
  }
  setTraffic(!TT.on);
  toast(TT.on ? 'Ruch drogowy: korki i wypadki włączone' : 'Ruch drogowy wyłączony', 1600);
});

/* ---------------- Utrudnienia na wyznaczonej trasie ---------------- */

async function routeIncidents(route) {
  if (!TT.key || !route || route.mode === 'transit' || route.mode === 'walk') return [];
  // prostokąty wzdłuż trasy, każdy poniżej limitu TomTom
  const boxes = [];
  let cur = null;
  for (const c of route.coords) {
    const nb = cur ? [Math.min(cur[0], c[0]), Math.min(cur[1], c[1]), Math.max(cur[2], c[0]), Math.max(cur[3], c[1])] : [c[0], c[1], c[0], c[1]];
    if (cur && bboxArea([nb[0] - 0.01, nb[1] - 0.01, nb[2] + 0.01, nb[3] + 0.01]) > 2500) { boxes.push(cur); cur = [c[0], c[1], c[0], c[1]]; }
    else cur = nb;
  }
  if (cur) boxes.push(cur);
  const all = new Map();
  for (const b of boxes.slice(0, 12)) {
    const list = await ttIncidents([b[0] - 0.01, b[1] - 0.01, b[2] + 0.01, b[3] + 0.01]);
    list.forEach((x) => all.set(x.id, x));
  }
  const out = [];
  for (const x of all.values()) {
    // utrudnienie leży na trasie, gdy jego punkty są przy linii trasy i w tę samą stronę
    const pts = x.coords.length > 6 ? x.coords.filter((_, i, a) => i % Math.ceil(a.length / 6) === 0 || i === a.length - 1) : x.coords;
    const hits = pts.map((c) => { const [px, py] = route.toXY(c[0], c[1]); return nearest(route, px, py); });
    const on = hits.filter((h) => h.off < 35);
    if (!on.length || on.length < Math.ceil(pts.length * 0.6)) continue;
    if (on.length > 1 && on[on.length - 1].d < on[0].d - 20) continue; // przeciwny kierunek
    out.push({ ...x, d: on[0].d });
  }
  return out.sort((a, b) => a.d - b.d);
}

function renderRouteTraffic(list) {
  const btn = $('#route-traffic'), box = $('#route-traffic-list');
  if (!list) { btn.hidden = true; box.hidden = true; return; }
  btn.hidden = false;
  if (!list.length) { btn.className = 'route-traffic ok'; btn.innerHTML = '✓ Bez wypadków i utrudnień na trasie'; box.hidden = true; return; }
  const cnt = {};
  list.forEach((x) => { const n = incInfo(x.p)[0]; cnt[n] = (cnt[n] || 0) + 1; });
  const delay = Math.round(list.reduce((s, x) => s + (x.p.delay || 0), 0) / 60);
  const worst = list.some((x) => [1, 8].includes(x.p.iconCategory)) || delay >= 10;
  btn.className = 'route-traffic ' + (worst ? 'bad' : 'warn');
  btn.innerHTML = `${list.some((x) => x.p.iconCategory === 1) ? '💥' : '⚠️'} Na trasie: ${Object.entries(cnt).map(([n, c]) => (c > 1 ? `${n.toLowerCase()} ×${c}` : n.toLowerCase())).join(', ')}${delay ? ` · <b>+${delay} min</b>` : ''} <span class="chev">›</span>`;
  box.innerHTML = list.map((x, i) => {
    const t = incText(x), [, emo] = incInfo(x.p);
    return `<button class="rt-item" data-i="${i}"><span class="inc-emo">${emo}</span><span class="rt-t"><b>${escapeHtml(t.title)}</b><small>${escapeHtml([t.road, t.where].filter(Boolean).join(' · '))}</small></span><span class="rt-d"><b>za ${fmtDist(x.d).s}</b>${t.delay ? `<small class="rt red">${t.delay}</small>` : ''}</span></button>`;
  }).join('');
  box.querySelectorAll('.rt-item').forEach((el) => el.addEventListener('click', () => {
    const x = list[+el.dataset.i];
    setFollow(false);
    state.map.flyTo({ center: x.coords[0], zoom: 15, duration: 800 });
    showIncident(x);
  }));
}
$('#route-traffic').addEventListener('click', () => {
  const box = $('#route-traffic-list');
  if (box.innerHTML) box.hidden = !box.hidden;
});

async function checkRouteTraffic(route) {
  TT.route = route; TT.routeInc = []; TT.said = new Set();
  renderRouteTraffic(null);
  if (!TT.key || !route || route.mode === 'transit' || route.mode === 'walk') return;
  try {
    const list = await routeIncidents(route);
    if (TT.route !== route) return;
    TT.routeInc = list; TT.routeAt = Date.now();
    renderRouteTraffic(list);
    const delay = Math.round(list.reduce((s, x) => s + (x.p.delay || 0), 0) / 60);
    if (delay > 0 && state.route === route) {
      $('#route-meta').textContent = `${fmtDist(route.total).s} · przyjazd ok. ${fmtClock(new Date(Date.now() + (route.duration + delay * 60) * 1000))} (z korkami)`;
    }
  } catch (e) { if (e.key) toast('Klucz TomTom jest nieprawidłowy'); }
}

// ostrzeżenia głosowe w czasie jazdy
function trafficNavTick() {
  const n = state.nav, r = state.route;
  if (!n || !r || r !== TT.route || !TT.routeInc.length) return;
  for (const x of TT.routeInc) {
    const ahead = x.d - n.d;
    if (ahead < -50 || TT.said.has(x.id)) continue;
    if (ahead < 2500) {
      TT.said.add(x.id);
      const [name] = incInfo(x.p);
      const dl = x.p.delay ? `, strata około ${Math.max(1, Math.round(x.p.delay / 60))} minut` : '';
      const msg = `Uwaga, ${ahead < 300 ? 'zaraz' : 'za ' + sayDist(Math.round(ahead / 100) * 100)} ${name.toLowerCase()}${dl}`;
      toast(`${incInfo(x.p)[1]} ${name} za ${fmtDist(Math.max(0, ahead)).s}${x.p.delay ? ' · +' + Math.round(x.p.delay / 60) + ' min' : ''}`, 5000);
      if (settings.voice) speak(msg);
      break;
    }
  }
  // co 4 minuty odświeżamy utrudnienia na trasie
  if (Date.now() - TT.routeAt > 240000 && !TT.busy) {
    TT.routeAt = Date.now();
    const said = TT.said;
    routeIncidents(r).then((list) => { if (TT.route === r) { TT.routeInc = list; TT.said = said; } }).catch(() => {});
  }
}

/* ---------------- Ustawienia ---------------- */

$('#set-tomtom').value = TT.key;
$('#set-tomtom').addEventListener('change', (e) => {
  const k = e.target.value.trim();
  TT.key = k;
  store.set('tomtomKey', k);
  // nowe kafelki z nowym kluczem
  const map = state.map;
  if (map) for (const id of ['tt-inc-line', 'tt-flow']) if (map.getLayer(id)) map.removeLayer(id);
  if (map) for (const id of ['tt-inc', 'tt-flow']) if (map.getSource(id)) map.removeSource(id);
  if (k) { setTraffic(true); } else setTraffic(false);
});
$('#set-tomtom-test').addEventListener('click', async () => {
  const st = $('#set-tomtom-status');
  const k = $('#set-tomtom').value.trim();
  if (!k) { st.textContent = '✗ Najpierw wklej klucz.'; return; }
  if (k !== TT.key) $('#set-tomtom').dispatchEvent(new Event('change'));
  st.textContent = 'Sprawdzam…';
  try {
    const list = await ttIncidents([20.85, 52.10, 21.25, 52.37]);
    const n = list.length, w = n === 1 ? 'utrudnienie' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'utrudnienia' : 'utrudnień';
    st.textContent = `✓ Klucz działa. Teraz w Warszawie: ${n} ${w}. Korki i wypadki są włączone na mapie.`;
  } catch (e) {
    st.textContent = e.key ? '✗ TomTom odrzucił klucz – sprawdź, czy skopiowałeś cały.' : '✗ Brak połączenia z TomTom.';
  }
});

/* ---------------- Podpięcie ---------------- */

{
  const baseCompute = computeRoute;
  computeRoute = async function () {
    renderRouteTraffic(null);
    await baseCompute();
    if (state.route && state.route.mode !== 'transit') checkRouteTraffic(state.route);
  };
  const baseNavUi = updateNavUi;
  updateNavUi = function () { baseNavUi(); try { trafficNavTick(); } catch (e) { console.warn(e); } };
}

(function initTraffic() {
  if (!state.map) { setTimeout(initTraffic, 200); return; }
  $('#btn-traffic').classList.toggle('active', TT.on && !!TT.key);
  const map = state.map;
  map.on('style.load', () => { TT.box = null; if (TT.key) { addTrafficLayers(); if (TT.on) loadTrafficView(true); } });
  if (state.mapReady && TT.key) { addTrafficLayers(); if (TT.on) loadTrafficView(true); }
  map.on('moveend', () => { clearTimeout(TT.t); TT.t = setTimeout(() => loadTrafficView(false), 500); });
  setInterval(() => { if (TT.on && !document.hidden) loadTrafficView(true); }, 180000);
})();
