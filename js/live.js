'use strict';

/* =========================================================
   Pojazdy na żywo na mapie: tramwaje, autobusy, metro, pociągi
   (Transitous / MOTIS: /map/trips – odcinki między przystankami z czasami)
   ========================================================= */

const LIVE = {
  on: store.get('liveVeh', true),
  modes: Object.assign({ rail: true, metro: true, tram: true, bus: true, ferry: true }, store.get('liveModes', {})),
  segs: [],          // odcinki: { id, coords, cum, len, t0, t1, ... }
  box: null, at: 0, busy: false, tick: 0, fetchT: 0, popup: null, sel: null,
  MINZ: 13,
};

function liveVisible() {
  const m = state.map;
  return LIVE.on && m && state.mapReady && !state.nav && !document.hidden && m.getZoom() >= LIVE.MINZ;
}

function addLiveLayers() {
  const map = state.map;
  if (!map || map.getSource('veh')) return;
  map.addSource('veh', { type: 'geojson', data: emptyFC() });
  const before = map.getLayer('route-glow') ? 'route-glow' : undefined;
  map.addLayer({
    id: 'veh-halo', type: 'circle', source: 'veh',
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 7, 17, 15], 'circle-color': ['get', 'c'], 'circle-opacity': 0.25, 'circle-blur': 0.6 },
  }, before);
  map.addLayer({
    id: 'veh', type: 'circle', source: 'veh',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 4.5, 15, 9, 17, 12],
      'circle-color': ['get', 'c'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['case', ['get', 'sel'], 3, 1.6],
    },
  }, before);
  map.addLayer({
    id: 'veh-label', type: 'symbol', source: 'veh', minzoom: 14.5,
    layout: {
      'text-field': ['get', 'l'], 'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 14.5, 9, 17, 12],
      'text-allow-overlap': true, 'text-ignore-placement': true,
    },
    paint: { 'text-color': '#ffffff' },
  }, before);
  if (LIVE.hooked) { fetchLive(true); return; }
  LIVE.hooked = true;
  map.on('click', 'veh', (e) => { const f = e.features && e.features[0]; if (f) showVehicle(f.properties.id); });
  map.on('mouseenter', 'veh', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'veh', () => { map.getCanvas().style.cursor = ''; });
  map.on('moveend', () => { clearTimeout(LIVE.fetchT); LIVE.fetchT = setTimeout(() => fetchLive(false), 350); });
  fetchLive(true);
}

function shortVeh(name) {
  const c = shortLine(name || '').code || '';
  return c.length > 7 ? c.replace(/\s.*/, '') : c;
}

async function fetchLive(force) {
  const map = state.map;
  if (!liveVisible()) { if (map && map.getSource('veh') && LIVE.segs.length) { LIVE.segs = []; map.getSource('veh').setData(emptyFC()); } return; }
  const b = map.getBounds();
  const inBox = LIVE.box && b.getWest() >= LIVE.box[0] && b.getSouth() >= LIVE.box[1] && b.getEast() <= LIVE.box[2] && b.getNorth() <= LIVE.box[3];
  if (!force && inBox && Date.now() - LIVE.at < 20000) return;
  if (LIVE.busy) return;
  LIVE.busy = true;
  // pobieramy z zapasem, by przesuwanie mapy nie wymagało nowego zapytania
  const dx = (b.getEast() - b.getWest()) * 0.3, dy = (b.getNorth() - b.getSouth()) * 0.3;
  const box = [b.getWest() - dx, b.getSouth() - dy, b.getEast() + dx, b.getNorth() + dy];
  const now = Date.now();
  const p = new URLSearchParams({
    min: `${box[1].toFixed(5)},${box[0].toFixed(5)}`, max: `${box[3].toFixed(5)},${box[2].toFixed(5)}`,
    startTime: new Date(now - 60000).toISOString(), endTime: new Date(now + 120000).toISOString(),
    zoom: String(Math.min(18, Math.round(map.getZoom()))),
  });
  try {
    const r = await fetch(`${TR_API}map/trips?${p}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    LIVE.segs = data.map((s, i) => {
      const coords = s.polyline ? decodePolyline(s.polyline, 5) : [];
      if (coords.length < 2) coords.splice(0, coords.length, [s.from.lon, s.from.lat], [s.to.lon, s.to.lat]);
      const cum = [0];
      for (let k = 1; k < coords.length; k++) cum.push(cum[k - 1] + haversine({ lat: coords[k - 1][1], lon: coords[k - 1][0] }, { lat: coords[k][1], lon: coords[k][0] }));
      const trip = (s.trips && s.trips[0]) || {};
      const mk = modeKey(s.mode);
      const t0 = new Date(s.departure).getTime(), t1 = new Date(s.arrival).getTime();
      return {
        id: trip.tripId || 'v' + i, coords, cum, len: cum[cum.length - 1], t0, t1, mk,
        late: s.scheduledDeparture ? Math.round((t0 - new Date(s.scheduledDeparture)) / 60000) : 0,
        rt: !!s.realTime, name: trip.routeShortName || '', line: shortVeh(trip.routeShortName),
        color: legColor(s, mk), from: s.from, to: s.to,
      };
    });
    LIVE.box = box; LIVE.at = Date.now();
    drawLive();
  } catch (e) { console.warn('pojazdy', e); }
  finally { LIVE.busy = false; }
}

// pozycja pojazdu teraz: na odcinku w trakcie przejazdu albo na przystanku w czasie postoju
function vehiclesNow() {
  const now = Date.now(), byTrip = new Map();
  for (const s of LIVE.segs) {
    let pos = null, phase = 0;
    if (now >= s.t0 && now <= s.t1) {
      const f = s.t1 > s.t0 ? (now - s.t0) / (s.t1 - s.t0) : 1;
      pos = alongSeg(s, f * s.len); phase = 2;
    } else if (now < s.t0 && s.t0 - now < 90000) { pos = s.coords[0]; phase = 1; }
    if (!pos) continue;
    const cur = byTrip.get(s.id);
    if (!cur || phase > cur.phase || (phase === cur.phase && s.t0 < cur.s.t0)) byTrip.set(s.id, { s, pos, phase });
  }
  return byTrip;
}
function alongSeg(s, d) {
  const { coords, cum } = s;
  let k = 1;
  while (k < cum.length - 1 && cum[k] < d) k++;
  const a = coords[k - 1], b = coords[k], seg = cum[k] - cum[k - 1];
  const t = seg > 0 ? Math.min(1, Math.max(0, (d - cum[k - 1]) / seg)) : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function drawLive() {
  const map = state.map, src = map && map.getSource('veh');
  if (!src) return;
  if (!liveVisible()) { src.setData(emptyFC()); return; }
  const v = vehiclesNow();
  const features = [];
  // pojazd, którym jedziesz, to niebieska kropka – bez drugiego znacznika z rozkładu obok
  const mine = typeof TRK !== 'undefined' && TRK.on && !TRK.sim && TRK.phKind === 'ride' ? trkPhase(TRK.d, trkNow()).leg?.tripId : null;
  for (const [id, { s, pos }] of v) {
    if (LIVE.modes[s.mk] === false || (mine && id === mine)) continue;
    features.push({
      type: 'Feature', geometry: { type: 'Point', coordinates: pos },
      // tramwaje na wierzchu, żeby nie ginęły pod autobusami
      properties: { id, c: s.color, l: s.line, sel: id === LIVE.sel, o: s.mk === 'tram' ? 2 : s.mk === 'bus' ? 0 : 1 },
    });
  }
  features.sort((a, b) => a.properties.o - b.properties.o);
  src.setData({ type: 'FeatureCollection', features });
  if (LIVE.popup && LIVE.sel) {
    const cur = v.get(LIVE.sel);
    if (cur) LIVE.popup.setLngLat(cur.pos); else closeVehicle();
  }
}

function closeVehicle() {
  LIVE.popup?.remove(); LIVE.popup = null; LIVE.sel = null;
}
async function showVehicle(id) {
  const cur = vehiclesNow().get(id);
  if (!cur) return;
  closeVehicle();
  LIVE.sel = id;
  const s = cur.s;
  const MODE_N = { tram: 'Tramwaj', bus: 'Autobus', metro: 'Metro', rail: 'Pociąg', ferry: 'Prom' };
  const el = document.createElement('div');
  el.className = 'veh-pop';
  const late = s.late > 0 ? `<span class="rt ${delayLevel(s.late)}">+${s.late} min</span>` : s.rt ? '<span class="rt green">na czas</span>' : '<span class="muted">wg rozkładu</span>';
  el.innerHTML = `<div class="vp-h">${lineBadge({ mode: s.mk, color: s.color, line: s.line })}<b class="vp-head">${MODE_N[s.mk] || 'Pojazd'}</b></div>
    <div class="vp-r">${cur.phase === 1 ? 'Na przystanku' : 'Następny'}: <b></b></div>
    <div class="vp-r">${late}</div>${s.mk === 'rail' && cur.s.id[0] !== 'v' ? trnBtn(id, 'btn secondary small vp-on') : ''}`;
  el.querySelector('.vp-r b').textContent = cur.phase === 1 ? s.from.name : s.to.name;
  LIVE.popup = new maplibregl.Popup({ closeButton: false, offset: 14, className: 'veh-popup', maxWidth: '260px' })
    .setLngLat(cur.pos).setDOMContent(el).addTo(state.map);
  LIVE.popup.on('close', () => { if (LIVE.sel === id) LIVE.sel = null; drawLive(); });
  drawLive();
  // kierunek jazdy z pełnego kursu
  try {
    const d = await fetchTrip(id);
    const leg = (d.legs || []).find((l) => l.tripId === id) || (d.legs || [])[0];
    const head = leg && headsignOf(leg, leg.to?.name);
    if (head && LIVE.sel === id) el.querySelector('.vp-head').textContent = '→ ' + head;
  } catch {}
}

/* ---------------- Cykl odświeżania ---------------- */

function liveLoop() {
  clearInterval(LIVE.tick);
  LIVE.tick = setInterval(() => {
    if (!state.map || !state.map.getSource('veh')) return;
    if (!liveVisible()) { if (LIVE.segs.length || LIVE.popup) { closeVehicle(); drawLive(); } return; }
    drawLive();
    if (Date.now() - LIVE.at > 20000) fetchLive(true);
    else if (!LIVE.segs.length && Date.now() - LIVE.at > 3000) fetchLive(true);
  }, 1000);
}

function setLiveOn(on) {
  LIVE.on = on;
  store.set('liveVeh', on);
  $('#set-live').checked = on;
  $('#lp-all').checked = on;
  $('#btn-live').classList.toggle('active', on);
  $('#lp-modes').classList.toggle('off', !on);
  if (on) fetchLive(true); else { closeVehicle(); drawLive(); }
}
$('#set-live').checked = LIVE.on;
$('#set-live').addEventListener('change', (e) => setLiveOn(e.target.checked));

/* ---------------- Filtr pojazdów: pociąg / metro / tramwaj / autobus ---------------- */

const LIVE_MODES = [['rail', 'Pociągi', '#2f7cf6'], ['metro', 'Metro', '#e0393e'], ['tram', 'Tramwaje', '#f2a516'], ['bus', 'Autobusy', '#7b5cf0']];
function renderLiveModes() {
  $('#lp-modes').innerHTML = LIVE_MODES.map(([k, n, c]) =>
    `<button class="lp-mode${LIVE.modes[k] !== false ? ' on' : ''}" data-k="${k}" style="--c:${c}" aria-pressed="${LIVE.modes[k] !== false}"><i>${svgIcon(k)}</i><span>${n}</span></button>`).join('');
  $('#lp-modes').querySelectorAll('.lp-mode').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.k;
    LIVE.modes[k] = LIVE.modes[k] === false;
    store.set('liveModes', LIVE.modes);
    if (!LIVE.on) setLiveOn(true);
    if (LIVE.sel && LIVE.modes[vehiclesNow().get(LIVE.sel)?.s.mk] === false) closeVehicle();
    renderLiveModes();
    drawLive();
  }));
}
function liveHint() {
  const z = state.map ? state.map.getZoom() : 0;
  $('#lp-hint').hidden = !LIVE.on || z >= LIVE.MINZ;
}
$('#btn-live').addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('#live-pop');
  const show = pop.hidden;
  if (show) { renderLiveModes(); liveHint(); }
  capLiveToggle(show);
});
$('#lp-all').addEventListener('change', (e) => { setLiveOn(e.target.checked); liveHint(); });
document.addEventListener('pointerdown', (e) => {
  const pop = $('#live-pop');
  if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('#btn-live')) capLiveToggle(false);
});
setLiveOn(LIVE.on);

(function initLive() {
  if (!state.map) { setTimeout(initLive, 200); return; }
  state.map.on('style.load', () => { LIVE.box = null; addLiveLayers(); });
  state.map.on('zoomend', () => { if (!$('#live-pop').hidden) liveHint(); });
  if (state.mapReady && state.map.getSource('route')) addLiveLayers();
  liveLoop();
})();
