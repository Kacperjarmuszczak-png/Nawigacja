'use strict';

/* =========================================================
   Komunikacja miejska — planer połączeń (Transitous / MOTIS)
   ========================================================= */

const TRANSITOUS = 'https://api.transitous.org/api/v1/plan';

const MODE_COLORS = {
  tram: '#ff453a',
  bus: '#0a84ff',
  metro: '#5e5ce6',
  rail: '#ff9f0a',
  ferry: '#64d2ff',
  walk: '#8e8e93',
};
const FILTER_MODES = { tram: 'TRAM', bus: 'BUS', metro: 'SUBWAY', rail: 'RAIL' };

function modeKey(m) {
  m = String(m || '').toUpperCase();
  if (m === 'WALK' || m === 'BIKE' || m === 'CAR') return 'walk';
  if (m === 'TRAM') return 'tram';
  if (m === 'SUBWAY' || m === 'METRO') return 'metro';
  if (m.includes('RAIL') || m === 'LONG_DISTANCE' || m === 'TRAIN') return 'rail';
  if (m === 'FERRY') return 'ferry';
  return 'bus';
}

// Kierunek kursu. Niektórzy przewoźnicy (np. MZK Ostrów) wpisują tu sam numer wariantu, np. „1” –
// wtedy bierzemy pętlę z kursu albo z nazwy „Kalisz- Ostrów Wlkp.”
function headsignOf(x, fallback) {
  const h = String(x.headsign || '').trim();
  if (h.length > 2 && !/^\d+[a-z]?$/i.test(h)) return h;
  if (x.tripTo && x.tripTo.name) return x.tripTo.name;
  const ts = String(x.tripShortName || '');
  const m = ts.split(/\s*[-–—]\s+|\s+[-–—]\s*/);
  if (m.length > 1 && m[m.length - 1].length > 2) return m[m.length - 1];
  return fallback || h;
}

function legColor(l, mk) {
  const c = String(l.routeColor || '').replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(c) && !/^(ffffff|000000)$/i.test(c)) return '#' + c;
  return MODE_COLORS[mk] || MODE_COLORS.bus;
}

// Zakodowana polilinia (format Google), z automatycznym wyborem precyzji
function decodePolyline(str, precision) {
  const f = Math.pow(10, precision);
  const out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, res = 0, b;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < str.length);
      const v = res & 1 ? ~(res >> 1) : res >> 1;
      if (k === 0) lat += v; else lon += v;
    }
    out.push([lon / f, lat / f]);
  }
  return out;
}

// Dojście piesze: kształt z MOTIS potrafi kluczyć po dworcu (przejścia, schody, okrążanie peronów).
// Ostatnie ~250 m przed peronem/przystankiem rysujemy prosto, a krótkie dojścia z dużym objazdem — w linii prostej.
function tidyWalk(c, from, to) {
  const P = (q) => ({ lon: q[0], lat: q[1] });
  const T = P(to), straight = haversine(P(from), T);
  let len = 0;
  for (let i = 1; i < c.length; i++) len += haversine(P(c[i - 1]), P(c[i]));
  if (straight < 500 && len > straight * 1.6) return [from, to];
  const R = Math.min(250, straight * 0.5);
  const k = c.findIndex((q) => haversine(P(q), T) < R);
  if (k > 0 && k < c.length - 1) return c.slice(0, k + 1).concat([to]);
  return c;
}

function legCoords(l) {
  const g = l.legGeometry;
  const from = [l.from.lon, l.from.lat];
  if (g && typeof g.points === 'string' && g.points.length) {
    const tries = g.precision ? [g.precision] : [7, 6, 5];
    for (const p of tries) {
      const c = decodePolyline(g.points, p);
      const last = c[c.length - 1], to = [l.to.lon, l.to.lat];
      const near = (a, b) => Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05;
      // cały kształt musi mieścić się w rozsądnym obszarze między początkiem a końcem odcinka
      const pad = 1.5, minX = Math.min(from[0], to[0]) - pad, maxX = Math.max(from[0], to[0]) + pad;
      const minY = Math.min(from[1], to[1]) - pad, maxY = Math.max(from[1], to[1]) + pad;
      const sane = c.every((q) => q[0] > minX && q[0] < maxX && q[1] > minY && q[1] < maxY);
      if (c.length > 1 && near(c[0], from) && near(last, to) && sane) return l.mode === 'WALK' ? tidyWalk(c, from, to) : c;
    }
  }
  const pts = [from];
  (l.intermediateStops || []).forEach((s) => pts.push([s.lon, s.lat]));
  pts.push([l.to.lon, l.to.lat]);
  return pts;
}

// „IC 56120/1 Słowacki (P84)” -> { code: 'IC 56120', name: 'Słowacki' }
function shortLine(raw) {
  const t = String(raw || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  // „KW P 17141” – pomijamy dodatkowe oznaczenie kategorii przed numerem
  const m = t.match(/^([A-ZĄĆĘŁŃÓŚŹŻ]{1,4})(?:\s[A-ZĄĆĘŁŃÓŚŹŻ]{1,2}(?=\s\d))?\s?(\d{1,6})/);
  if (m) return { code: `${m[1]}${/^\S+\s/.test(t) ? ' ' : ''}${m[2]}`, name: t.slice(m[0].length).replace(/^[\/\d\s-]+/, '').trim() };
  if (t.length <= 8) return { code: t, name: '' };
  const w = t.split(' ');
  return { code: w[0].slice(0, 8), name: w.slice(1).join(' ') };
}
const tdate = (...v) => { for (const x of v) if (x) return new Date(x); return null; };

function parseItinerary(it) {
  const legs = (it.legs || []).map((l, i, all) => {
    const mk = modeKey(l.mode);
    const placeName = (p, end) => {
      const n = p && p.name;
      if (!n || n === 'START' || n === 'END') {
        if (end && i === all.length - 1) return state.dest ? state.dest.name : 'Cel';
        if (!end && i === 0) return state.from ? state.from.name : 'Moja lokalizacja';
        return 'Punkt na trasie';
      }
      return n;
    };
    const start = new Date(l.startTime || l.from.departure);
    const end = new Date(l.endTime || l.to.arrival);
    const sched = tdate(l.scheduledStartTime, l.from.scheduledDeparture) || start;
    const endSched = tdate(l.scheduledEndTime, l.to.scheduledArrival) || end;
    const sl = shortLine(l.routeShortName || l.displayName || l.tripShortName || l.routeLongName || '');
    return {
      mode: mk,
      walk: mk === 'walk',
      from: { name: placeName(l.from, false), lat: l.from.lat, lon: l.from.lon },
      to: { name: placeName(l.to, true), lat: l.to.lat, lon: l.to.lon, id: l.to.stopId || null, track: l.to.track || l.to.scheduledTrack || '' },
      lvl: [l.from.level ?? null, l.to.level ?? null], stay: !!l.interlineWithPreviousLeg,
      start, end, sched, endSched,
      delay: Math.round((start - sched) / 60000),
      delayEnd: Math.round((end - endSched) / 60000),
      tripId: l.tripId || null,
      fromId: (l.from && l.from.stopId) || null,
      track: (l.from && (l.from.track || l.from.scheduledTrack)) || '',
      schedTrack: (l.from && l.from.scheduledTrack) || '',
      cancelled: mk !== 'walk' && !!(l.cancelled || l.tripCancelled || (l.from && l.from.cancelled)),
      agency: l.agencyName || '',
      lineName: sl.name,
      realtime: !!l.realTime,
      dur: (end - start) / 1000,
      line: sl.code,
      headsign: headsignOf(l, l.to && l.to.name),
      color: legColor(l, mk),
      dist: l.distance || 0,
      stops: (l.intermediateStops || []).map((s) => ({
        name: s.name, lat: s.lat, lon: s.lon,
        time: new Date(s.arrival || s.departure || s.scheduledArrival || start),
        sched: tdate(s.scheduledArrival, s.scheduledDeparture, s.arrival, s.departure) || start,
      })),
      coords: legCoords(l),
    };
  });
  // rozkład wpisuje na przejście 2 min nawet na 400 m – pokazujemy prawdziwy czas marszu
  legs.forEach((l, i) => {
    const b = legs[i + 1];
    if (!l.walk || !i || !b || b.walk) return;
    if (l.dist) l.dur = Math.max(60, l.dist / TF_MPM * 60);
    l.end = new Date(Math.min(+l.start + l.dur * 1000, Math.max(+l.start, +b.start)));
  });
  return finishItin(legs, it);
}

/* ---------------- Czy naprawdę zdążysz się przesiąść ---------------- */

const platOf = (t) => String(t || '').split(/\s*t\.\s*/)[0].trim().toLowerCase();
// ile minut trzeba na przejście z pojazdu a do pojazdu b (w = odcinki piesze między nimi)
function xferNeed(a, w, b) {
  if (b.stay || (a.tripId && a.tripId === b.tripId)) return 0; // zostajesz w tym samym pojeździe
  const rail = a.mode === 'rail', d0 = haversine(a.to, b.from), len = w.reduce((s, l) => s + (l.dist || 0), 0);
  const samePlat = platOf(a.to.track) && platOf(a.to.track) === platOf(b.track) && d0 < 250 && len < 60;
  if ((a.to.id && a.to.id === b.fromId) || samePlat) return rail ? 2 : 1; // ten sam peron lub przystanek
  // droga między peronami prowadzi schodami i tunelem, więc jest dłuższa niż w linii prostej
  const lv = w.some((l) => l.lvl && l.lvl[0] != null && l.lvl[1] != null && l.lvl[0] !== l.lvl[1]);
  const stairs = lv || a.mode === 'metro' || b.mode === 'metro' || (rail && b.mode === 'rail');
  return Math.max(len, d0 * 1.4) / TF_MPM + (rail ? 1 : 0.5) + (stairs ? 1 : 0);
}
// wszystkie przesiadki połączenia: ile masz i ile potrzebujesz (minuty)
function xferList(legs) {
  const out = [];
  let p = -1;
  legs.forEach((l, i) => {
    if (l.walk) return;
    if (p >= 0) out.push({ i, need: Math.ceil(xferNeed(legs[p], legs.slice(p + 1, i), l) - 0.05), have: Math.floor((l.start - legs[p].end) / 60000 + 0.01) });
    p = i;
  });
  return out;
}
const xferOk = (it) => xferList(it.legs).every((x) => x.have >= x.need);
// pytamy o połączenia; gdy na którąś przesiadkę nie da się zdążyć, pytamy jeszcze raz z większym zapasem.
// ask(min) – zapytanie z najkrótszą przesiadką min, build(d) – lista { legs, … }
async function xferFit(ask, build, part) {
  const all = [], ok = [];
  let first = null, m = 0;
  for (let k = 0; k < 3; k++) {
    let d;
    try { d = await ask(m); } catch (e) { if (!first) throw e; break; }
    first = first || d;
    const L = build(d), bad = L.filter((x) => !xferOk(x));
    all.push(...L); ok.push(...L.filter((x) => !bad.includes(x)));
    // drugie pytanie tylko wtedy, gdy zamiast odrzuconego nie ma podobnego, realnego połączenia
    const span = (x) => [+x.legs[0].start, +x.legs[x.legs.length - 1].end];
    const lost = bad.filter((x) => { const [s, e] = span(x); return !ok.some((y) => { const [ys, ye] = span(y); return ys >= s - 600000 && ye <= e + 1200000; }); });
    const need = Math.min(25, Math.max(0, ...lost.flatMap((x) => xferList(x.legs).filter((q) => q.have < q.need).map((q) => q.need))));
    if (need <= m) break;
    m = need;
    if (part && ok.length) part(ok, first); // to, co już pewne, pokazujemy od razu
  }
  return { d: first, list: ok.length ? ok : all, tight: !ok.length && all.length > 0 };
}

function finishItin(legs, it = {}) {
  const start = legs.length ? legs[0].start : new Date(it.startTime);
  const end = legs.length ? legs[legs.length - 1].end : new Date(it.endTime);
  const ride = legs.filter((l) => !l.walk);
  return {
    legs, start, end, station: it.station || null,
    walkLead: ride[0] ? ride[0].start - start : 0, // ile przed odjazdem trzeba wyjść
    dur: (end - start) / 1000,
    transfers: Math.max(0, ride.length - 1),
    firstRide: ride[0] || null,
    realtime: ride.some((l) => l.realtime),
  };
}

/* ---------------- Cel = miasto -> jego dworzec ---------------- */

// Gdy celem jest miasto (a nie konkretny adres), kończymy podróż na stacji w tym mieście,
// bez zbędnych przesiadek do „środka” miasta.
function snapToStation(it, dest, from) {
  const R = Math.min(10000, Math.max(1500, 0.4 * haversine(from, dest)));
  const k = it.legs.findIndex((l) => !l.walk && haversine(l.to, dest) < R);
  if (k < 0) return it;
  const legs = it.legs.slice(0, k + 1);
  return finishItin(legs, { station: legs[k].to.name });
}
// Miasto zamiast adresu (także dla miejsc zapisanych wcześniej w ostatnich/ulubionych)
function isSettlement(p) {
  if (!p) return false;
  if (p.settle) return true;
  const sub = String(p.sub || '').trim(), name = String(p.name || '').trim();
  return !/\d/.test(name) && (!sub || sub === name || /^(powiat|województwo|gmina|voivodeship|county)/i.test(sub) || /(powiat|województwo)/i.test(sub) && !/\d/.test(sub));
}
// Jak w Koleo: tylko najlepsze połączenia.
// 1) Odrzucamy połączenie, gdy jest inne, które startuje nie wcześniej, dojeżdża nie później
//    i ma co najwyżej jedną przesiadkę więcej (np. 02:50 → 08:04, gdy jest 03:21 → 07:55);
//    połączenia bez przesiadek zostają, chyba że jest inne bez przesiadek i lepsze.
// 2) Z tym samym pierwszym pociągiem/autobusem zostawiamy najszybszy wariant
//    i ten z najmniejszą liczbą przesiadek — bez kilku prawie identycznych.
// 3) Wariant, w którym idzie się wyraźnie krócej, a dojeżdża prawie tak samo szybko, zostaje
//    i stoi przed szybszym (np. tramwaj pod dom zamiast metra i 16 min pieszo).
const WALK_LESS = 8 * 60, WALK_LATER = 5 * 60000; // min. 8 min mniej chodzenia, najwyżej 5 min później
const walkSum = (it) => it.legs.reduce((a, l) => a + (l.walk ? l.dur : 0), 0);
const lessWalk = (a, b) => walkSum(b) - walkSum(a) >= WALK_LESS && a.end - b.end <= WALK_LATER && a.transfers <= b.transfers + 1;
const firstKey = (it) => (it.firstRide ? it.firstRide.line + '@' + it.firstRide.start.getTime() : 'walk' + it.start.getTime());
function bestItins(list) {
  const better = (b, a) => b.start >= a.start && b.end <= a.end && !(firstKey(a) === firstKey(b) && lessWalk(a, b)) && (
    (b.transfers <= a.transfers && (b.start > a.start || b.end < a.end || b.transfers < a.transfers))
    // jedna przesiadka więcej opłaca się tylko, gdy oszczędza min. 5 min (i nie zastępuje jazdy bez przesiadek)
    || (a.transfers > 0 && b.transfers === a.transfers + 1 && a.end - b.end >= 5 * 60000));
  let out = list.filter((a) => !list.some((b) => b !== a && better(b, a)));
  const groups = new Map();
  for (const it of out) {
    const k = firstKey(it);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  out = [];
  const comfy = new Map(); // szybszy wariant -> wygodniejszy, z krótszym dojściem
  for (const g of groups.values()) {
    // najszybszy, ale jeśli inny wariant jest najwyżej 5 min wolniejszy z mniejszą liczbą przesiadek — ten
    const t0 = Math.min(...g.map((x) => +x.end));
    const fast = g.filter((x) => x.end - t0 <= 5 * 60000).reduce((x, y) => (y.transfers < x.transfers || (y.transfers === x.transfers && y.end < x.end) ? y : x));
    const few = g.reduce((x, y) => (y.transfers < x.transfers || (y.transfers === x.transfers && y.end < x.end) ? y : x));
    out.push(fast);
    if (few !== fast) out.push(few);
    const near = g.filter((x) => x !== fast && lessWalk(x, fast));
    if (near.length) comfy.set(fast, near.reduce((x, y) => (y.transfers < x.transfers || (y.transfers === x.transfers && y.end < x.end) ? y : x)));
  }
  const soft = new Set(comfy.values());
  return out.filter((x) => !soft.has(x))
    .sort((a, b) => (state.arriveBy ? b.end - a.end : a.start - b.start) || a.end - b.end)
    .flatMap((x) => (comfy.has(x) ? [comfy.get(x), x] : [x]));
}
function dedupeItins(list) {
  const best = new Map();
  for (const it of list) {
    const key = it.legs.filter((l) => !l.walk).map((l) => l.line + '@' + l.start.getTime()).join('|') || 'walk' + it.start.getTime();
    const b = best.get(key);
    if (!b || it.end < b.end) best.set(key, it);
  }
  return [...best.values()].sort((a, b) => (state.arriveBy ? b.end - a.end : a.start - b.start));
}

// Opóźnienie podróży (min) – najgorsze z odcinków, które jeszcze przed nami
function tripDelay(it, now = Date.now()) {
  if (!it) return null;
  let worst = null;
  for (const l of it.legs) {
    if (l.walk || !l.realtime || l.end < now - 60000) continue;
    const d = l.start > now ? Math.max(l.delay, l.delayEnd) : l.delayEnd;
    worst = worst == null ? d : Math.max(worst, d);
  }
  return worst;
}

// Kiedy wyjść z domu: odjazd pierwszego pojazdu (z opóźnieniem) minus dojście
function leaveTime(it) {
  const fr = it.firstRide;
  return fr ? new Date(fr.start.getTime() - (it.walkLead || 0)) : it.start;
}

/* ---------------- Opóźnienia na żywo ---------------- */

const TRANSITOUS_TRIP = 'https://api.transitous.org/api/v1/trip';
let rtTimer = null;
async function refreshRealtime(it = state.trip) {
  if (!it) return;
  const now = Date.now();
  for (const l of it.legs) {
    if (l.walk || !l.tripId || l.end < now - 60000) continue;
    try {
      const r = await fetch(`${TRANSITOUS_TRIP}?${new URLSearchParams({ tripId: l.tripId })}`);
      if (!r.ok) continue;
      const data = await r.json();
      const tl = (data.legs || []).find((x) => x.tripId === l.tripId) || (data.legs || [])[0];
      if (!tl) continue;
      const places = [tl.from, ...(tl.intermediateStops || []), tl.to].filter(Boolean);
      const byName = new Map(places.map((p) => [p.name, p]));
      const upd = (obj, p, kind) => {
        if (!p) return;
        const t = tdate(kind === 'dep' ? p.departure : p.arrival, p.arrival, p.departure);
        if (t) obj.t = t;
      };
      const a = {}, b = {};
      const fp = byName.get(l.from.name);
      if (fp) {
        if (fp.track) l.track = fp.track;
        if (fp.scheduledTrack) l.schedTrack = fp.scheduledTrack;
        if (fp.cancelled) l.cancelled = true;
      }
      if (tl.cancelled || tl.tripCancelled) l.cancelled = true;
      upd(a, fp, 'dep');
      upd(b, byName.get(l.to.name), 'arr');
      if (a.t) l.start = a.t;
      if (b.t) l.end = b.t;
      l.stops.forEach((s) => { const p = byName.get(s.name); const t = p && tdate(p.arrival, p.departure); if (t) s.time = t; });
      l.delay = Math.round((l.start - l.sched) / 60000);
      l.delayEnd = Math.round((l.end - l.endSched) / 60000);
      l.realtime = l.realtime || !!tl.realTime;
    } catch {}
  }
  it.end = it.legs[it.legs.length - 1].end;
  if (it === state.trip && state.nav && state.route && state.route.mode === 'transit') state.route.endTime = it.end.getTime();
  if (typeof updateStatus === 'function') updateStatus();
}
function startRealtime() { stopRealtime(); rtTimer = setInterval(refreshRealtime, 60000); setTimeout(refreshRealtime, 3000); }
function stopRealtime() { if (rtTimer) clearInterval(rtTimer); rtTimer = null; }

/* ---------------- Pobieranie ---------------- */

let transitReq = 0;
let lastItins = [];

// walk: ile wolno dojść do przystanku (s). Domyślne 15 min w MOTIS gubi połączenia z przedmieść i wsi
async function fetchTransitOnce(time, walk, cursor, from, to, part) {
  const p = new URLSearchParams({
    fromPlace: `${from.lat},${from.lon}`,
    toPlace: `${to.lat},${to.lon}`,
    time: time.toISOString(),
    arriveBy: String(!!state.arriveBy),
    maxPreTransitTime: String(walk), maxPostTransitTime: String(walk), maxDirectTime: '3600',
  });
  if (cursor) p.set('pageCursor', cursor);
  if (FILTER_MODES[state.filter]) p.set('transitModes', FILTER_MODES[state.filter]);
  const x = await xferFit(async (m) => {
    if (m) p.set('minTransferTime', String(m));
    const r = await fetch(`${TRANSITOUS}?${p}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }, (d) => (d.itineraries || []).map((raw) => ({ raw, legs: parseItinerary(raw).legs })), part && ((ok, d) => part(ok.map((i) => i.raw), d)));
  return { ...x.d, itineraries: x.list.map((i) => i.raw) };
}
// skąd trzeba było iść dalej niż 30 min: następnym razem od razu pytamy o dalsze przystanki
const walkCell = (p) => p.lat.toFixed(2) + ',' + p.lon.toFixed(2);
function walkSave(p, w) {
  const m = store.get('walkFar', null) || {}, k = walkCell(p);
  if ((m[k] || 1800) === w) return;
  delete m[k];
  if (w > 1800) m[k] = w;
  store.set('walkFar', Object.fromEntries(Object.entries(m).slice(-30)));
}
// onPart(wynik) – pierwsze połączenia od razu, zanim przyjdą odpowiedzi na dalsze pytania
async function fetchTransit(time, from = origin(), to = state.dest, onPart = null) {
  // daleko do przystanku (wieś, przedmieścia): pozwalamy dojść pieszo do 1,5 h,
  // np. z Radłowa na stację Ostrów Wielkopolski
  // „coś jedzie” liczy się tylko w ciągu 5 h od wybranej pory: autobus za dwa dni (święta) nie może
  // zasłonić dzisiejszego pociągu, do którego idzie się trochę dalej
  const soon = (d) => (d.itineraries || []).some((i) => Math.abs(new Date(state.arriveBy ? i.endTime : i.startTime) - time) < 5 * 3600000);
  let data = null, walk = 1800;
  const far = (store.get('walkFar', null) || {})[walkCell(from)] || 1800;
  const part = onPart && ((raw, dir) => { const v = tidyPlans(raw, dir, time, from, to); if (v.list.length) onPart(v); });
  for (const w of [1800, 3600, 5400].filter((x) => x >= far)) {
    let d;
    try { d = await fetchTransitOnce(time, w, null, from, to, part && ((raw, x) => { if (soon({ itineraries: raw })) part(raw, x.direct); })); } catch (e) { if (data) break; throw e; }
    if (!data || soon(d) || !(data.itineraries || []).length) { data = d; walk = w; }
    if (soon(d)) { walkSave(from, w); break; }
  }
  let raw = data.itineraries || [];
  const directRaw = data.direct || [];
  // za mało wyników – dociągamy kolejne strony (późniejsze odjazdy)
  for (let k = 0; k < 2 && raw.length < 4 && data.nextPageCursor && !state.arriveBy; k++) {
    if (part && raw.length) part(raw, directRaw);
    try { data = await fetchTransitOnce(time, walk, data.nextPageCursor, from, to); raw = raw.concat(data.itineraries || []); } catch { break; }
  }
  return addLessWalk(tidyPlans(raw, directRaw, time, from, to), time, to);
}
// Wyszukiwarka nie zwraca połączeń choćby o minutę wolniejszych, więc gubi tramwaj pod sam cel,
// gdy metro z długim dojściem jest odrobinę szybsze. Po wysiadce z pociągu pytamy osobno o tramwaje i autobusy.
async function addLessWalk(v, time, to) {
  if ((state.filter && state.filter !== 'all') || isSettlement(to)) return v;
  const until = state.arriveBy ? +time : Infinity;
  const jobs = v.list.map((it) => {
    const k = it.legs.map((l) => l.mode).lastIndexOf('rail');
    if (k < 0 || it.legs[k].cancelled) return null;
    const tail = it.legs.slice(k + 1).reduce((a, l) => a + (l.walk ? l.dur : 0), 0);
    return tail >= WALK_LESS ? { it, k } : null;
  }).filter(Boolean).slice(0, 4);
  if (!jobs.length) return v;
  const extra = await Promise.all(jobs.map(async ({ it, k }) => {
    const head = it.legs.slice(0, k + 1), off = head[k];
    const p = new URLSearchParams({
      fromPlace: `${off.to.lat},${off.to.lon}`, toPlace: `${to.lat},${to.lon}`, time: off.end.toISOString(),
      transitModes: 'TRAM,BUS', maxPreTransitTime: '900', maxPostTransitTime: '900', maxDirectTime: '0', numItineraries: '6',
    });
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(`${TRANSITOUS}?${p}`, { signal: ctl.signal });
      if (!r.ok) return [];
      const d = await r.json();
      return (d.itineraries || []).map((raw) => {
        const legs = parseItinerary(raw).legs, w = legs[0], z = legs[legs.length - 1];
        if (!legs.some((l) => !l.walk)) return null;
        if (z.walk) z.to.name = to.name;
        if (w.walk) { // z peronu idziemy od razu po przyjeździe
          w.from = { ...off.to };
          w.start = new Date(off.end);
          w.end = new Date(Math.min(+off.end + w.dur * 1000, +legs[1].start));
        }
        return finishItin([...head, ...legs]);
      }).filter((x) => x && +x.end <= until && lessWalk(x, it) && xferOk(x) && !itLoop(x, to) && !x.legs.some((l) => l.cancelled));
    } catch { return []; } finally { clearTimeout(tm); }
  }));
  const add = extra.flat();
  return add.length ? { ...v, list: bestItins(dedupeItins(v.list.concat(add))) } : v;
}
// surowe odpowiedzi -> krótka lista sensownych połączeń
function tidyPlans(raw, directRaw = [], time, from, to) {
  // nazwa celu w ostatnim odcinku ma być z tego wyszukiwania, także gdy liczy się w tle
  const keep = state.dest;
  let list, direct;
  try {
    state.dest = to;
    list = raw.map(parseItinerary).filter((i) => i.legs.length);
    direct = directRaw.map(parseItinerary).filter((i) => i.legs.length);
  } finally { state.dest = keep; }
  // „od godziny”: nic wcześniejszego niż wybrana pora (zapas 1 min)
  if (!state.arriveBy) list = list.filter((i) => i.start >= time.getTime() - 60000 || i.legs.find((l) => !l.walk)?.start >= time.getTime() - 60000);
  // W trybie komunikacji pokazujemy połączenia komunikacją, nawet gdy pieszo byłoby szybciej.
  // Odrzucamy tylko bezsensowne: bez żadnej jazdy albo < 5 min jazdy przy ponad 15 min chodzenia.
  list = list.filter((it) => {
    const ride = it.legs.reduce((a, l) => a + (l.walk ? 0 : l.dur), 0);
    const walked = it.legs.reduce((a, l) => a + (l.walk ? l.dur : 0), 0);
    return ride > 0 && !(ride < 5 * 60 && walked > 15 * 60);
  });
  // bez „kółek” i objazdów: połączenie, którym wracasz w to samo miejsce (np. autobus z przystanku przy PKP
  // do galerii i z powrotem), albo którym dotrzesz nie szybciej niż pieszo – odpada
  const walkDir = direct.filter((i) => i.legs.every((l) => l.walk)).map((i) => i.end - i.start)[0];
  list = list.filter((it) => !itLoop(it, to) && !(walkDir && walkDir <= 45 * 60000 && walkDir <= it.end - it.start + 60000));
  const walkBetter = !list.length && !!walkDir && walkDir <= 45 * 60000;
  if (isSettlement(to)) list = dedupeItins(list.map((it) => snapToStation(it, to, from)));
  else list = dedupeItins(list);
  list = bestItins(list);
  return { list, direct, walkBetter };
}

// czy połączenie zatacza koło: wsiadasz w punkcie A, jedziesz ponad 1,2 km, a potem jesteś znów
// najwyżej 450 m od A (albo A leży już przy celu)
function itLoop(it, dest) {
  const rides = it.legs.filter((l) => !l.walk && l.from && l.to && l.from.lat != null && l.to.lat != null);
  for (let k = 0; k < rides.length; k++) {
    const a = rides[k].from;
    let ride = 0;
    for (let j = k; j < rides.length; j++) {
      ride += haversine(rides[j].from, rides[j].to);
      const q = j === rides.length - 1 && dest && dest.lat != null ? [rides[j].to, dest] : [rides[j].to];
      if (ride > 1200 && q.some((x) => haversine(a, x) < 450)) return true;
    }
  }
  return false;
}

// ostatnie wyniki „teraz”: ta sama trasa pokazuje się od razu i odświeża się w tle
const PLANS = new Map();
const planKey = (a, b) => [a.lat.toFixed(3), a.lon.toFixed(3), b.lat.toFixed(4), b.lon.toFixed(4), state.filter || 'all'].join();
function planSave(k, v) { PLANS.delete(k); PLANS.set(k, { t: Date.now(), v }); if (PLANS.size > 12) PLANS.delete(PLANS.keys().next().value); }
function planCached(k) {
  const c = PLANS.get(k);
  if (!c) return null;
  if (!c.v.list.length) return Date.now() - c.t < 30 * 60000 ? c.v : null;
  const list = c.v.list.filter((it) => leaveTime(it) > Date.now());
  return Date.now() - c.t < 10 * 60000 && list.length ? { ...c.v, list } : null;
}

const planBusy = new Map();
function planFetch(key, run) {
  if (key && planBusy.has(key)) return planBusy.get(key);
  const p = run().then((v) => { if (key) planSave(key, v); return v; });
  if (key) { planBusy.set(key, p); p.catch(() => {}).finally(() => planBusy.delete(key)); }
  return p;
}
async function planTransit() {
  const req = ++transitReq;
  const when = state.when || new Date();
  $('#tr-sub').textContent = `${state.arriveBy ? 'Przyjazd do' : 'Odjazd od'} ${state.when ? fmtClock(when) : 'teraz'} · ${$('#pl-filter .chip.active')?.textContent || 'Wszystko'}`;
  $('#tr-list').innerHTML = `<div class="empty"><span class="spinner"></span>Szukam połączeń…</div>`;
  showSheet('#sheet-transit');
  if (origin().approx) toast('Brak GPS — start ze środka mapy');
  // inna pora to osobny wpis: powrót do tej samej trasy i godziny jest natychmiastowy
  const key = origin().approx ? '' : planKey(origin(), state.dest) + (state.when ? '@' + +when : '') + (state.arriveBy ? 'arr' : '');
  const sig = (v) => [...v.list, ...(v.list.length ? [] : v.direct)].map((i) => +i.start + '-' + +i.end + '-' + i.legs.map((l) => (l.line || '') + (l.depDelay || '')).join()).join('|');
  const show = ({ list, direct, walkBetter }) => {
    lastItins = list.length ? list : direct;
    renderTransitList(lastItins, !list.length && direct.length, walkBetter);
    if (lastItins[0]) { setTransitOnMap(lastItins[0]); fitTrip(lastItins[0]); }
  };
  let c = key && planCached(key);
  if (c) show(c);
  try {
    // to samo połączenie właśnie pobiera się w tle – czekamy na nie zamiast pytać drugi raz
    const v = await planFetch(key, () => fetchTransit(when, origin(), state.dest, c ? null : (x) => {
      if (req !== transitReq || state.trip || (c && sig(c) === sig(x))) return;
      const same = c && lastItins[0] && +lastItins[0].start === +x.list[0].start;
      if (same) { lastItins = x.list; renderTransitList(lastItins, false, x.walkBetter); } else show(x);
      c = x;
      const w = document.createElement('div'); w.className = 'empty tr-wait'; w.innerHTML = '<span class="spinner"></span>Szukam kolejnych…';
      $('#tr-more')?.replaceWith(w);
    }));
    if (req !== transitReq) return;
    // świeże wyniki podmieniamy tylko, gdy coś się zmieniło i lista nadal jest otwarta
    if (c && sheetOpen('#sheet-transit') && !state.trip && $('.tr-wait') && sig(c) === sig(v)) { lastItins = v.list; renderTransitList(lastItins, false, v.walkBetter); }
    else if (!c || (sig(c) !== sig(v) && sheetOpen('#sheet-transit') && !state.trip)) show(v);
  } catch (e) {
    if (req !== transitReq || c) { if (req === transitReq && $('.tr-wait')) renderTransitList(lastItins, false); return; }
    console.warn(e);
    $('#tr-list').innerHTML = `<div class="empty">Nie udało się pobrać połączeń.<br><button class="btn secondary small" id="tr-retry">Spróbuj ponownie</button></div>`;
    $('#tr-retry').addEventListener('click', planTransit);
  }
}

async function loadLater() {
  const last = lastItins[lastItins.length - 1];
  if (!last) return;
  const btn = $('#tr-more');
  if (btn) { btn.disabled = true; btn.textContent = 'Wczytuję…'; }
  try {
    const t = new Date((state.arriveBy ? last.end : last.start).getTime() + 60000);
    const { list } = await fetchTransit(t);
    const seen = new Set(lastItins.map((i) => i.start.getTime() + '|' + i.end.getTime()));
    list.forEach((i) => { if (!seen.has(i.start.getTime() + '|' + i.end.getTime())) lastItins.push(i); });
    lastItins = bestItins(lastItins);
    renderTransitList(lastItins, false);
  } catch {
    toast('Nie udało się wczytać kolejnych połączeń');
    if (btn) { btn.disabled = false; btn.textContent = 'Pokaż późniejsze'; }
  }
}

/* ---------------- Lista połączeń ---------------- */

function vehIcon(mk) { return svgIcon(VEH[mk]?.i || (mk === 'walk' ? 'walk' : 'bus')); }

function lineBadge(l, big) {
  return `<span class="line-badge${big ? ' big' : ''}" style="--c:${l.color}">${vehIcon(l.mode)}<b>${escapeHtml(l.line || '•')}</b></span>`;
}

function escapeHtml(t) {
  return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function minsUntil(d) { return Math.round((d - Date.now()) / 60000); }

function countdown(d) {
  const m = minsUntil(d);
  if (m <= 0) return '<b>teraz</b>';
  if (m < 60) return `za <b>${m}</b> min`;
  return `<b>${fmtClock(d)}</b>`;
}

function chainHtml(it) {
  const parts = [];
  it.legs.forEach((l) => {
    if (l.walk) {
      if (l.dur < 60 && it.legs.length > 1) return;
      parts.push(`<span class="walk-seg">${svgIcon('walk')}<small>${Math.max(1, Math.round(l.dur / 60))}</small></span>`);
    } else parts.push(lineBadge(l));
  });
  return parts.join('<span class="chev">›</span>');
}

const hasRide = (it) => it.legs.some((l) => !l.walk);

function renderTransitList(list, walkOnly, walkBetter) {
  const box = $('#tr-list');
  box.innerHTML = '';
  if (!list.length) {
    const flt = state.filter && state.filter !== 'all';
    box.innerHTML = `<div class="empty">${flt ? 'Brak połączeń tym środkiem transportu.' : 'Brak połączeń w najbliższych godzinach.'}
      <div class="empty-actions">${flt ? '<button class="btn secondary small" id="tr-all">Pokaż wszystkie</button>' : ''}<button class="btn secondary small" id="tr-later">Szukaj od ${fmtClock(new Date((state.when || new Date()).getTime() + 3 * 3600000))}</button></div></div>`;
    $('#tr-all')?.addEventListener('click', () => document.querySelector('#pl-filter .chip[data-f="all"]')?.click());
    $('#tr-later')?.addEventListener('click', () => { state.when = new Date((state.when || new Date()).getTime() + 3 * 3600000); state.arriveBy = false; updatePlanner(); plan(); });
    return;
  }
  if (walkOnly || !list.some(hasRide)) {
    // Bez autobusu/tramwaju/pociągu nie prowadzimy w tej aplikacji – pieszo prowadzą Mapy Petal, Google lub Apple
    const w = list[0];
    const dist = w.legs.reduce((a, l) => a + (l.dist || 0), 0);
    const later = new Date((state.when || new Date()).getTime() + 3 * 3600000);
    box.innerHTML = `<div class="note">${walkBetter ? `Najlepiej pieszo – ${Math.round(list[0].dur / 60)} min. Autobusy i tramwaje nie dowiozą Cię tu szybciej.` : 'Brak połączeń komunikacją do tego miejsca – możesz dojść pieszo.'}</div>
      <div class="walk-only">
        <div class="wo-top">${svgIcon('walk')}<b>${Math.round(w.dur / 60)} min pieszo</b><span>${fmtClock(w.start)} – ${fmtClock(w.end)}${dist ? ' · ' + fmtDist(dist).s : ''}</span></div>
        ${walkBetter ? '<button class="btn primary" id="tr-foot">Prowadź pieszo</button><div class="ho-cap">albo w innej aplikacji</div>' : '<div class="ho-cap">Prowadź pieszo w aplikacji</div>'}
        <div class="ho-row">${typeof HO_APPS !== 'undefined' ? HO_APPS.map((a) => `<button class="ho-btn" data-app="${a.k}">${hoIcon(a)}<b>${a.n}</b></button>`).join('') : ''}</div>
      </div>
      ${walkBetter ? '' : `<button class="btn secondary more" id="tr-later">Szukaj komunikacji od ${fmtClock(later)}</button>`}`;
    $('#tr-foot')?.addEventListener('click', () => document.querySelector('[data-mode="foot"]')?.click());
    $('#tr-later')?.addEventListener('click', () => { state.when = later; state.arriveBy = false; updatePlanner(); plan(); });
    box.querySelectorAll('.walk-only .ho-btn').forEach((b) => b.addEventListener('click', () => {
      if (state.dest) handoff(b.dataset.app, state.dest, 'foot', state.from || null);
    }));
    return;
  }
  // długie dojście pieszo na stację/przystanek – pokaż i zaproponuj prowadzenie
  const w0 = !walkOnly && list[0].legs[0] && list[0].legs[0].walk && list[0].legs[1] ? list[0].legs[0] : null;
  if (w0 && w0.dur >= 15 * 60) {
    const n = document.createElement('div');
    n.className = 'walk-note';
    n.innerHTML = `${svgIcon('walk')}<div><b>${Math.round(w0.dur / 60)} min pieszo</b> do: ${escapeHtml(w0.to.name)}${w0.dist ? ` · ${fmtDist(w0.dist).s}` : ''}</div><button class="btn secondary small">Prowadź</button>`;
    n.querySelector('button').addEventListener('click', () => { openTrip(list[0]); startTransitNav(false); });
    box.appendChild(n);
  }
  list.forEach((it, i) => {
    const b = document.createElement('button');
    b.className = 'tr-card' + (i === 0 ? ' best' : '') + (it.legs.some((l) => l.cancelled) ? ' cancelled' : '');
    const fr = it.firstRide;
    const dep = fr ? fr.start : it.start, rs = rideSpan(it);
    const lt = leaveTime(it), leave = minsUntil(lt);
    const td = tripDelay(it);
    const cancelled = it.legs.some((l) => l.cancelled);
    const delay = cancelled ? `<span class="rt red">odwołany</span>`
      : td != null ? `<span class="rt ${delayLevel(td)}">${td > 0 ? '+' + td + ' min' : 'na czas'}</span>` : `<span class="rt none">wg rozkładu</span>`;
    b.innerHTML = `
      <div class="tr-top">
        <span class="tr-in" data-t="${dep.getTime()}">${countdown(dep)}</span>
        <span class="tr-times">${dayTag(rs.a)}${fmtClock(rs.a)} – ${fmtClock(rs.b)}</span>
        <span class="tr-dur"><b>${rs.min}</b> min</span>
      </div>
      <div class="tr-chain">${chainHtml(it)}</div>
      <div class="tr-meta">
        ${fr ? `<span>z: <b>${escapeHtml(fr.from.name)}</b>${it.station ? ` → <b>${escapeHtml(it.station)}</b>` : ''}</span>` : '<span>Pieszo</span>'}
        <span>${it.transfers ? `${it.transfers} ${it.transfers === 1 ? 'przesiadka' : it.transfers < 5 ? 'przesiadki' : 'przesiadek'}` : 'bez przesiadek'}</span>
        ${leave > 0 && fr && it.walkLead > 60000 ? `<span class="leave">wyjdź o <b>${fmtClock(lt)}</b></span>` : ''}
        ${fr && it.end - rs.b > 60000 ? `<span>u celu <b>${fmtClock(it.end)}</b></span>` : ''}
        ${delay}
      </div>`;
    b.addEventListener('click', () => openTrip(it));
    b.addEventListener('mouseenter', () => setTransitOnMap(it));
    box.appendChild(b);
  });
  const more = document.createElement('button');
  more.className = 'btn secondary more';
  more.id = 'tr-more';
  more.textContent = 'Pokaż późniejsze';
  more.addEventListener('click', loadLater);
  box.appendChild(more);
}

// Odliczanie „za X min” na bieżąco
setInterval(() => {
  document.querySelectorAll('.tr-in[data-t]').forEach((el) => { el.innerHTML = countdown(new Date(+el.dataset.t)); });
}, 20000);

$('#tr-close').addEventListener('click', closeTrip);

/* ---------------- Szczegóły połączenia ---------------- */

// Godziny jak w rozkładzie: odjazd pierwszego i przyjazd ostatniego pojazdu.
// Wyjście z domu i dojście pokazujemy osobno – inaczej wygląda to na inny pociąg.
const dayTag = (d) => (d.toDateString() === new Date().toDateString() ? '' : d.toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' }) + ' · '); // inny dzień niż dziś
function rideSpan(it) {
  const r = it.legs.filter((l) => !l.walk);
  const a = r.length ? r[0].start : it.start, b = r.length ? r[r.length - 1].end : it.end;
  return { a, b, min: Math.round((b - a) / 60000), txt: `${fmtClock(a)} → ${fmtClock(b)}`, from: r.length ? r[0].from.name : '', to: r.length ? r[r.length - 1].to.name : '' };
}

function openTrip(it) {
  state.trip = it;
  const fr = it.firstRide, rs = rideSpan(it);
  $('#trip-title').textContent = rs.txt;
  const route = fr ? `${dayTag(rs.a)}${rs.from} → ${rs.to}` : state.dest ? state.dest.name : '';
  $('#trip-sub').textContent = `${rs.min} min${fr ? ' jazdy' : ''} · ${it.transfers ? it.transfers + ' przes.' : 'bez przesiadek'} · ${route}`;
  updateStatus();
  $('#trip-chain').innerHTML = chainHtml(it);
  renderTimeline(it);
  $('#sheet-trip').classList.remove('big');
  if (typeof renderLeaveCard === 'function') renderLeaveCard(it);
  if (typeof showDestWeather === 'function') showDestWeather('#trip-wx', it.end, it);
  showSheet('#sheet-trip');
  $('#trip-scroll').scrollTop = 0;
  setTransitOnMap(it);
  fitTrip(it);
}

// Prowadzenie pieszo do pierwszego przystanku/stacji (np. dworzec PKP).
// Połączenie zostaje zapamiętane: po zakończeniu nawigacji wracamy do niego.
function walkToStop(leg) {
  state.walkBack = { dest: state.dest, trip: state.trip || null };
  state.mode = 'foot';
  state.dest = { name: leg.to.name, sub: 'Dojście na odjazd', lat: leg.to.lat, lon: leg.to.lon };
  updatePlanner();
  plan();
  toast(`Prowadzę pieszo: ${leg.to.name}`);
}
$('#trip-timeline').addEventListener('click', (e) => {
  const b = e.target.closest('.tl-walknav');
  if (b && state.trip) walkToStop(state.trip.legs[+b.dataset.leg]);
});

function plural(n, a, b, c) { return n === 1 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c; }

function renderTimeline(it) {
  const tl = $('#trip-timeline');
  const rows = [];
  const row = (cls, time, body, color) =>
    rows.push(`<div class="tl-row ${cls}" style="--c:${color || 'var(--faint)'}"><div class="tl-time">${time || ''}</div><div class="tl-rail"><i></i></div><div class="tl-body">${body}</div></div>`);

  const xf = new Map(xferList(it.legs).map((x) => [x.i, x]));
  it.legs.forEach((l, i) => {
    const prev = it.legs[i - 1];
    if (i === 0) row('place start', fmtClock(l.start), `<b>${escapeHtml(l.from.name)}</b>${l.walk && it.firstRide ? '<div class="muted small">wyjście</div>' : ''}`, l.walk ? MODE_COLORS.walk : l.color);
    if (prev) {
      const wait = Math.round((l.start - prev.end) / 60000);
      const x = !l.walk && xf.get(i);
      if (x && x.need) row('wait', '', x.have >= x.need ? `<span class="muted">Przesiadka: masz ${x.have} min, potrzebujesz ok. ${x.need} min</span>` : `<div class="warn-note">Możesz nie zdążyć: masz ${Math.max(0, x.have)} min, potrzebujesz ok. ${x.need} min</div>`, MODE_COLORS.walk);
      else if (wait >= 1 && !l.walk) row('wait', '', `<span class="muted">Czekaj ${wait} min</span>`, MODE_COLORS.walk);
    }
    if (l.walk) {
      const m = Math.max(1, Math.round(l.dur / 60));
      row('walk', '', `<span class="tl-walk">${svgIcon('walk')} Idź pieszo · ${m} min${l.dist ? ' · ' + fmtDist(l.dist).s : ''}</span>`, MODE_COLORS.walk);
      if (i < it.legs.length - 1 && !it.legs[i + 1].walk) return; // przystanek pokaże kolejny odcinek
      row('place' + (i === it.legs.length - 1 ? ' end' : ''), fmtClock(l.end), `<b>${escapeHtml(l.to.name)}</b>`, MODE_COLORS.walk);
      return;
    }
    const delay = l.realtime ? ` <span class="rt ${delayLevel(l.delay)}">${l.delay > 0 ? '+' + l.delay : '●'}</span>` : '';
    const liveNote = l.realtime
      ? `<div class="live-note on">● Na żywo${Math.max(l.delay, l.delayEnd) > 0 ? ` · opóźnienie ${Math.max(l.delay, l.delayEnd)} min` : ' · na czas'}</div>`
      : `<div class="live-note">Godziny z rozkładu – przewoźnik nie podaje opóźnień na żywo</div>`;
    const trackChg = l.track && l.schedTrack && l.track !== l.schedTrack;
    row('stop board', fmtClock(l.start) + delay, `
      <b>${escapeHtml(l.from.name)}</b>
      <div class="tl-line">${lineBadge(l, true)}<span>→ ${escapeHtml(l.headsign || l.to.name)}</span></div>
      ${l.lineName || l.track ? `<div class="muted small">${[l.lineName, fmtTrack(l.track)].filter(Boolean).map(escapeHtml).join(' · ')}</div>` : ''}
      ${trackChg ? `<div class="warn-note">Zmiana: ${escapeHtml(fmtTrack(l.track))} (wg rozkładu ${escapeHtml(fmtTrack(l.schedTrack))})</div>` : ''}
      ${l.cancelled ? `<div class="warn-note">Kurs odwołany – wybierz inne połączenie</div>` : liveNote}
      ${typeof ticketLinks === 'function' ? ticketLinks(l) : ''}
      ${l.mode === 'rail' && !l.cancelled ? `<div class="comp-box" data-leg="${i}"></div>` : ''}`, l.color);
    const n = l.stops.length + 1;
    const id = 'st' + i;
    row('ride', '', `
      <button class="tl-toggle" data-for="${id}">${n} ${plural(n, 'przystanek', 'przystanki', 'przystanków')} · ${Math.round(l.dur / 60)} min <span class="chev">›</span></button>
      <div class="tl-stops" id="${id}" hidden>${l.stops.map((s) => { const lt = Math.round((s.time - s.sched) / 60000); return `<div><span${lt > 0 ? ` class="rt ${delayLevel(lt)}"` : ''}>${fmtClock(s.time)}</span>${escapeHtml(s.name)}</div>`; }).join('')}</div>`, l.color);
    const last = i === it.legs.length - 1;
    const dEnd = l.realtime && l.delayEnd > 0 ? ` <span class="rt ${delayLevel(l.delayEnd)}">+${l.delayEnd}</span>` : '';
    row('stop alight' + (last ? ' end' : ''), fmtClock(l.end) + dEnd, `<b>${escapeHtml(l.to.name)}</b><div class="muted small">${last && it.station ? 'Wysiądź · cel podróży' : 'Wysiądź'}</div>`, l.color);
  });

  tl.innerHTML = rows.join('');
  if (typeof loadCompositions === 'function') loadCompositions(it, tl);
  tl.querySelectorAll('.tl-toggle').forEach((b) => b.addEventListener('click', () => {
    const box = $('#' + b.dataset.for);
    box.hidden = !box.hidden;
    b.classList.toggle('open', !box.hidden);
  }));
}

$('#trip-back').addEventListener('click', () => {
  state.trip = null;
  updateStatus();
  showSheet('#sheet-transit');
  if (lastItins[0]) { setTransitOnMap(lastItins[0]); fitTrip(lastItins[0]); }
});
// Karta połączenia jest niska, żeby było widać mapę. Dotknięcie albo pociągnięcie nagłówka
// w górę powiększa plan podróży, w dół – znowu pokazuje mapę.
{
  const sh = $('#sheet-trip');
  let y0 = null, swiped = false;
  const size = (big) => {
    if (sh.classList.contains('big') === big) return;
    sh.classList.toggle('big', big);
    if (state.trip) fitTrip(state.trip);
  };
  [sh.querySelector('.grabber'), sh.querySelector('.route-head')].forEach((el) => {
    el.addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; swiped = false; }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      const d = e.touches[0].clientY - y0;
      if (Math.abs(d) > 24) { y0 = null; swiped = true; size(d < 0); }
    }, { passive: true });
    el.addEventListener('click', (e) => { if (!swiped && !e.target.closest('button')) size(!sh.classList.contains('big')); });
  });
}
$('#trip-go').addEventListener('click', () => startTransitNav(false));
$('#trip-sim').addEventListener('click', () => startTransitNav(true));

/* ---------------- Mapa ---------------- */

function addTransitLayers() {
  const map = state.map;
  if (!map || map.getSource('transit')) return;
  map.addSource('transit', { type: 'geojson', data: emptyFC() });
  map.addLayer({
    id: 'tr-casing', type: 'line', source: 'transit', filter: ['==', ['get', 'walk'], false],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0b0f1a', 'line-width': 10, 'line-opacity': 0.85 },
  });
  map.addLayer({
    id: 'tr-glow', type: 'line', source: 'transit', filter: ['==', ['get', 'walk'], false],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 16, 'line-blur': 10, 'line-opacity': 0.45 },
  });
  map.addLayer({
    id: 'tr-line', type: 'line', source: 'transit', filter: ['==', ['get', 'walk'], false],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 6 },
  });
  map.addLayer({
    id: 'tr-walk', type: 'line', source: 'transit', filter: ['==', ['get', 'walk'], true],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#c7c7d1', 'line-width': 3.5, 'line-dasharray': [0.2, 2] },
  });
  map.addLayer({
    id: 'tr-stops', type: 'circle', source: 'transit', filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 6, 'circle-color': '#ffffff',
      'circle-stroke-width': 3, 'circle-stroke-color': ['get', 'color'],
    },
  });
  if (state.trip) setTransitOnMap(state.trip);
  else if (typeof TRK !== 'undefined' && TRK.on && !document.body.classList.contains('planning')) trkDraw();
}

function setTransitOnMap(it) {
  if (!state.mapReady || !state.map.getSource('transit')) return;
  if (!it) { state.map.getSource('transit').setData(emptyFC()); return; }
  const features = [];
  it.legs.forEach((l) => {
    features.push({ type: 'Feature', properties: { walk: l.walk, color: l.color }, geometry: { type: 'LineString', coordinates: l.coords } });
    if (!l.walk) {
      for (const p of [l.from, l.to]) features.push({ type: 'Feature', properties: { walk: false, color: l.color }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
    }
  });
  state.map.getSource('transit').setData({ type: 'FeatureCollection', features });
}

// Wolne miejsce na mapie między górną kartą a dolną. Liczone z układu strony (offsetTop),
// a nie z chwilowego położenia: w trakcie animacji wjazdu karty są jeszcze poza ekranem.
function gapPad(sheet) {
  const H = state.map.getContainer().clientHeight, pl = $('#planner');
  const a = pl.offsetHeight ? pl.offsetTop + pl.offsetHeight : 60;
  const b = innerWidth >= 700 ? H - 40 : sheet && sheet.offsetHeight ? sheet.offsetTop : H * 0.5;
  // przy ciasnej szczelinie mniejszy margines, żeby trasa była jak największa
  const m = clamp((b - a) * 0.2, 10, 24), mid = (a + b) / 2, half = Math.max(12, (b - a) / 2 - m);
  return { top: Math.max(0, mid - half), bottom: Math.max(0, H - mid - half) };
}

function fitTrip(it) {
  if (!state.map) return;
  const b = new maplibregl.LngLatBounds();
  it.legs.forEach((l) => l.coords.forEach((c) => b.extend(c)));
  const wide = innerWidth >= 700;
  state.map.fitBounds(b, {
    padding: { ...gapPad($(visibleSheet())), left: wide ? 440 : 40, right: 60 },
    duration: 900, pitch: 0, bearing: 0, maxZoom: 16,
  });
}

/* ---------------- Prowadzenie po połączeniu ---------------- */

function buildTransitRoute(it) {
  const coords = [];
  it.legs.forEach((l) => l.coords.forEach((c) => coords.push(c)));
  const route = buildGeom(coords, 'transit');
  route.duration = it.dur;
  route.endTime = it.end.getTime();

  // Granice odcinków na wspólnej linii
  let idx = 0;
  const proj = (p) => {
    const [x, y] = route.toXY(p.lon, p.lat);
    const nr = nearest(route, x, y, idx, Math.min(route.xy.length - 1, idx + 6000));
    idx = nr.i;
    return nr.d;
  };
  const bounds = it.legs.map((l) => {
    const a = proj(l.from);
    const stops = l.walk ? [] : l.stops.map(proj);
    const b = proj(l.to);
    return { a, b, stops };
  });

  const steps = [{ type: 'depart', at: 0, name: '', dur: 0 }];
  it.legs.forEach((l, i) => {
    if (l.walk) return;
    const g = bounds[i];
    steps.push({
      type: 'board', at: g.a, name: l.from.name, line: l.line, headsign: l.headsign, lineName: l.lineName, track: l.track, leg: i,
      veh: l.mode, color: l.color, dur: l.dur, speed: Math.max(2, (g.b - g.a) / Math.max(30, l.dur)),
    });
    steps.push({
      type: 'alight', at: g.b, name: l.to.name, line: l.line, veh: l.mode, color: l.color, leg: i, final: i === it.legs.length - 1 || it.legs.slice(i + 1).every((x) => x.walk),
      stopsAt: g.stops.concat(g.b), dur: 0,
    });
  });
  steps.push({ type: 'arrive', at: route.total, name: '', dur: 0 });

  // Czas i prędkość odcinków pieszych (depart → board, alight → board/arrive)
  for (let k = 0; k < steps.length - 1; k++) {
    const st = steps[k];
    if (st.type === 'board') continue;
    const segA = st.at, segB = steps[k + 1].at;
    let walkDur = 0, walkLen = 0;
    it.legs.forEach((l, i) => {
      if (!l.walk) return;
      if (bounds[i].a >= segA - 1 && bounds[i].b <= segB + 1) { walkDur += l.dur; walkLen += bounds[i].b - bounds[i].a; }
    });
    st.dur = walkDur;
    st.speed = walkDur > 0 ? clamp(walkLen / walkDur, 0.8, 2.2) : 1.4;
    if (segB - segA < 1) st.speed = 1.4;
  }
  route.steps = steps;
  return route;
}

function startTransitNav(sim) {
  const it = state.trip;
  if (!it) return;
  state.route = buildTransitRoute(it);
  setRouteOnMap(null);
  setTransitOnMap(it);
  startNav(sim);
  if (!sim) startRealtime();
}

// Po dojściu pieszo na stację (albo przerwaniu prowadzenia) wracamy do wybranych połączeń
stopNav = ((orig) => function (...a) {
  const r = orig.apply(this, a);
  const wb = state.walkBack;
  if (wb && wb.dest) {
    state.walkBack = null;
    state.mode = 'transit';
    state.dest = wb.dest;
    updatePlanner();
    plan();
  }
  return r;
})(stopNav);
