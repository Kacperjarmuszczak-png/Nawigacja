'use strict';

/* =========================================================
   Idziesz inną drogą niż wyznaczona: dojście liczy się od nowa z miejsca,
   w którym jesteś, i w stronę, w którą idziesz. Bez pytania i bez klikania.
   ========================================================= */

const WR = { off: 0, busy: false, next: 0, told: 0, trail: [], it: null };

// kierunek marszu ze śladu ostatnich metrów (kompas w kieszeni bywa błędny)
function wrTrail(h) {
  const L = WR.trail, last = L[L.length - 1];
  if (!last || haversine(last, h) > 6) L.push({ lat: h.lat, lon: h.lon, t: Date.now() });
  while (L.length > 12 || (L.length && Date.now() - L[0].t > 90000)) L.shift();
}
function wrHeading(h) {
  const a = WR.trail.slice().reverse().find((p) => haversine(p, h) > 18);
  if (a) {
    const y = h.lat - a.lat, x = (h.lon - a.lon) * Math.cos(h.lat * Math.PI / 180);
    return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
  }
  return h.speed > 0.7 && h.heading != null && !isNaN(h.heading) ? h.heading : null;
}

// Możesz nie zdążyć (także bez zmiany drogi, gdy idziesz wolniej): mówimy raz,
// a na karcie ostrzeżenie zostaje, dopóki brakuje czasu.
function wrLateTxt(l) { return `Możesz nie zdążyć na ${l.line} o ${fmtClock(l.start)}.`; }
function wrLate(ph) {
  const by = tfShort(ph, TRK.d, trkNow());
  if (by == null || by <= 0) { WR.lateT = 0; if (by == null || by < -2) WR.late = false; return; }
  if (!WR.lateT) WR.lateT = Date.now();
  if (WR.late || WR.busy || ph.leg.start.getTime() < trkNow() || Date.now() - WR.lateT < 6000) return;
  WR.late = true;
  speak(wrLateTxt(ph.leg));
}

async function wrFetch(h, to, dir) {
  const p = new URLSearchParams({ overview: 'full', geometries: 'geojson' });
  if (dir != null) p.set('bearings', `${Math.round(dir) % 360},50;`);
  const c = new AbortController(), t = setTimeout(() => c.abort(), 9000);
  try {
    const r = await fetch(`${ROUTERS.foot}${h.lon.toFixed(6)},${h.lat.toFixed(6)};${to.lon},${to.lat}?${p}`, { signal: c.signal });
    const d = await r.json();
    if (d.code !== 'Ok' || !d.routes || !d.routes[0]) throw new Error(d.code || 'HTTP ' + r.status);
    return d.routes[0];
  } finally { clearTimeout(t); }
}

// odcinek pieszy, którym teraz idziesz: na przystanek (przed wsiadaniem) albo do celu
function wrLeg(ph) {
  const L = TRK.it.legs, k = ph.kind === 'walk' ? ph.board.leg - 1 : ph.kind === 'final' ? L.length - 1 : -1;
  return k >= 0 && L[k].walk ? k : -1;
}

function wrWatch() {
  if (!TRK.on || TRK.sim || document.hidden || !trkGps()) { WR.off = 0; return; }
  if (WR.it !== TRK.it) Object.assign(WR, { it: TRK.it, off: 0, next: 0, told: 0, trail: [], late: false, lateT: 0 });
  const h = state.here;
  wrTrail(h);
  const ph = trkPhase(TRK.d, trkNow()), k = wrLeg(ph);
  wrLate(ph);
  // przy samym przystanku GPS i drogi na peron są zbyt niedokładne
  if (k < 0 || h.speed > 4 || haversine(h, TRK.it.legs[k].to) < 120) { WR.off = 0; return; }
  if (trnOff(h, TRK.it.legs[k].coords).off < Math.max(28, (h.acc || 0) * 1.3)) { WR.off = 0; return; }
  if (!WR.off) WR.off = Date.now();
  // kilka sekund poza trasą, żeby nie reagować na pojedynczy skok GPS
  if (Date.now() - WR.off > 4000 && !WR.busy && Date.now() > WR.next) wrReroute(k, h);
}

async function wrReroute(k, h) {
  const it = TRK.it, l = it.legs[k];
  WR.busy = true; WR.next = Date.now() + 12000;
  try {
    const dir = wrHeading(h);
    const [a, b] = await Promise.all([wrFetch(h, l.to, null).catch(() => null), dir == null ? null : wrFetch(h, l.to, dir).catch(() => null)]);
    // dalej w Twoją stronę, chyba że to wyraźnie dłuższa droga – wtedy najkrótsza
    const r = b && (!a || b.distance <= a.distance * 1.3 + 200) ? b : a;
    if (!r) throw new Error('brak trasy');
    if (!TRK.on || TRK.it !== it || wrLeg(trkPhase(TRK.d, trkNow())) !== k) return;
    const p0 = typeof tfProgress === 'function' ? tfProgress(TRK.d) : 0;
    const now = state.here || h, C = r.geometry.coordinates;
    // w trakcie liczenia poszedłeś dalej – początek trasy od obecnego miejsca
    const q = trnOff(now, C), rest = q.off < 60 ? C.slice(q.i + 1) : C;
    l.coords = [[now.lon, now.lat], ...rest, [l.to.lon, l.to.lat]];
    if (l.coords.length < 2) return;
    l.from = { ...l.from, lat: now.lat, lon: now.lon };
    l.dist = 0;
    for (let i = 1; i < l.coords.length; i++) l.dist += haversine({ lat: l.coords[i - 1][1], lon: l.coords[i - 1][0] }, { lat: l.coords[i][1], lon: l.coords[i][0] });
    l.dur = l.dist / TF_MPM * 60;
    it.legs.forEach((x) => { delete x.p0; });
    l.p0 = p0;
    l.start = new Date(); l.end = new Date(Date.now() + l.dur * 1000);
    if (k === it.legs.length - 1) { it.end = l.end; it.dur = (it.end - it.start) / 1000; }
    // nowa linia trasy i pozycja na niej
    TRK.route = buildTransitRoute(it);
    TRK.anchors = trkAnchors(it, TRK.route);
    const prev = TRK.route.steps.filter((s) => s.type === 'alight' && s.leg < k).pop();
    TRK.floor = prev ? prev.at + 1 : 0;
    TRK.d = TRK.floor; TRK.idx = segIndex(TRK.route, TRK.d); TRK.key = '';
    setTransitOnMap(it);
    const box = $('#tt-legs'); if (box) box.dataset.k = '';
    store.set('active', { ...(store.get('active', null) || {}), mode: 'transit', dest: state.trackDest, from: state.from, t: Date.now(), until: it.end.getTime() + 20 * 60000, trip: packTrip(it) });
    trkRender();
    wrTell(it, k, l);
    WR.off = 0;
  } catch (e) { console.warn('nowa trasa piesza', e); WR.next = Date.now() + 15000; }
  finally { WR.busy = false; }
}

function wrTell(it, k, l) {
  const f = fmtDist(l.dist), m = Math.max(1, Math.round(l.dist / TF_MPM)), ph = trkPhase(TRK.d, trkNow());
  const late = (tfShort(ph, TRK.d, trkNow()) || 0) > 0 && ph.leg.start.getTime() > trkNow();
  // kolejne drobne zmiany drogi – po cichu; ostrzeżenie o spóźnieniu zawsze
  if (Date.now() - WR.told < 90000 && !(late && !WR.late)) return;
  WR.told = Date.now();
  speak(`Nowa trasa: ${f.v} ${f.u}, ${m} min.${late && !WR.late ? ' ' + wrLateTxt(ph.leg) : ''}`);
  if (late) WR.late = true;
}

setInterval(() => { try { wrWatch(); } catch (e) { console.warn(e); } }, 1000);
