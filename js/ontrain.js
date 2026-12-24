'use strict';

/* =========================================================
   „Jestem w pociągu”: rozpoczęcie prowadzenia w czasie jazdy.
   Pociąg wybiera się z listy jadących w pobliżu (GPS) albo po numerze lub nazwie,
   potem cel podróży albo stację, na której się wysiada.
   Dane: Transitous – /map/trips (jadące pociągi), /trip (przebieg), /plan (dalsza droga).
   ========================================================= */

const TRN = { near: [], nearAt: 0, all: [], allAt: 0, allBusy: null, req: 0, trip: null, dest: null, opts: null, optReq: 0, timer: 0, typing: 0 };
const TRN_PL = [14.1, 49.0, 24.2, 54.9];
const trnNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim();

// „IC 82120/1 Koziołek” -> ['82120', '82121'] (pociąg zmienia numer po drodze)
function trnNums(name) {
  const out = [];
  for (const m of String(name || '').replace(/\([^)]*\)/g, '').matchAll(/(?:^|\s)(\d{2,6})(?:\/(\d{1,3}))?(?=\s|$)/g)) {
    out.push(m[1]);
    if (m[2]) out.push(m[1].slice(0, -m[2].length) + m[2]);
  }
  return out;
}

// „PKM4 77426” -> „PKM4 77426” (na bilecie jest numer pociągu, nie sama linia)
const trnCode = (name) => { const c = shortLine(name).code, n = trnNums(name)[0]; return !n || c.includes(n) ? c : `${String(name).trim().split(' ')[0]} ${n}`; };
const trnLate = (m) => (m < 60 ? `+${m} min` : `+${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) : ''}`);

/* ---------------- Dane ---------------- */

async function trnFetch(box, from, to, zoom, precision) {
  const now = Date.now();
  const p = new URLSearchParams({
    min: `${box[1].toFixed(4)},${box[0].toFixed(4)}`, max: `${box[3].toFixed(4)},${box[2].toFixed(4)}`,
    startTime: new Date(now + from * 60000).toISOString(), endTime: new Date(now + to * 60000).toISOString(), zoom: String(zoom),
  });
  if (precision) p.set('precision', String(precision));
  const r = await fetch(`${TR_API}map/trips?${p}`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const by = new Map();
  for (const s of await r.json()) {
    const t = (s.trips && s.trips[0]) || {}, name = t.routeShortName || t.displayName || '';
    if (!t.tripId || !(modeKey(s.mode) === 'rail' || (modeKey(s.mode) === 'metro' && /\d{4}/.test(name)))) continue;
    const seg = { from: s.from, to: s.to, t0: +new Date(s.departure), t1: +new Date(s.arrival), poly: s.polyline };
    const o = by.get(t.tripId) || { tripId: t.tripId, name, mode: 'rail', color: legColor(s, 'rail'), rt: false, late: 0, segs: [] };
    if (s.realTime) { o.rt = true; o.late = s.scheduledDeparture ? Math.round((seg.t0 - new Date(s.scheduledDeparture)) / 60000) : 0; }
    o.segs.push(seg); by.set(t.tripId, o);
  }
  const L = [...by.values()], gap = (s) => (now < s.t0 ? s.t0 - now : now > s.t1 ? now - s.t1 : 0);
  L.forEach((o) => { o.segs.sort((a, b) => a.t0 - b.t0); o.cur = o.segs.reduce((a, b) => (gap(b) < gap(a) ? b : a)); });
  return L;
}

// odległość punktu od łamanej [lon, lat][] w metrach; i = odcinek, f = ułamek na nim
function trnOff(h, C, a = 0, b = C.length - 1) {
  const kx = 111320 * Math.cos(h.lat * Math.PI / 180), ky = 110540;
  let best = { off: Infinity, i: a, f: 0 };
  for (let i = a; i < b; i++) {
    const x0 = (C[i][0] - h.lon) * kx, y0 = (C[i][1] - h.lat) * ky, dx = (C[i + 1][0] - C[i][0]) * kx, dy = (C[i + 1][1] - C[i][1]) * ky;
    const l2 = dx * dx + dy * dy, f = l2 ? clamp(-(x0 * dx + y0 * dy) / l2, 0, 1) : 0, off = Math.hypot(x0 + dx * f, y0 + dy * f);
    if (off < best.off) best = { off, i, f, dx, dy };
  }
  return best;
}

async function trnNear() {
  const h = state.here;
  if (!h) { TRN.near = []; return; }
  const L = await trnFetch([h.lon - 0.4, h.lat - 0.25, h.lon + 0.4, h.lat + 0.25], -30, 10, 8);
  const now = Date.now(), run = h.speed > 5 && h.heading != null && !isNaN(h.heading);
  L.forEach((o) => {
    o.score = Infinity;
    for (const s of o.segs) {
      let C = s.poly ? decodePolyline(s.poly, 5) : [];
      if (C.length < 2) C = [[s.from.lon, s.from.lat], [s.to.lon, s.to.lat]];
      const q = trnOff(h, C), wait = now < s.t0 ? s.t0 - now : now > s.t1 ? now - s.t1 : 0;
      // jadę w przeciwną stronę niż ten pociąg?
      const turn = run ? Math.abs(((Math.atan2(q.dx, q.dy) * 180 / Math.PI - h.heading + 540) % 360) - 180) : 0;
      const back = turn > 100;
      const score = q.off / 500 + wait / 60000 / 6 + (back ? 6 : 0);
      if (score < o.score) Object.assign(o, { score, off: q.off, wait, back, cur: s });
    }
  });
  TRN.near = L.filter((o) => o.off < 5000 && (o.wait < 12 * 60000 || o.off < 350)).sort((a, b) => a.score - b.score).slice(0, 8);
  const [a, b] = TRN.near;
  TRN.near.forEach((o) => { o.sure = false; });
  if (a && a.off < 350 && a.wait < 8 * 60000 && !a.back && h.speed > 5 && (!b || b.score - a.score > 1)) a.sure = true;
  TRN.nearAt = Date.now();
}

// wszystkie pociągi jadące teraz w Polsce – dopiero gdy numeru nie ma w pobliżu
function trnAll() {
  if (TRN.all.length && Date.now() - TRN.allAt < 180000) return Promise.resolve(TRN.all);
  if (!TRN.allBusy) {
    const h = state.here || lastPos, abroad = h && (h.lon < 13 || h.lon > 25 || h.lat < 48 || h.lat > 56);
    TRN.allBusy = trnFetch(abroad ? [h.lon - 4, h.lat - 3, h.lon + 4, h.lat + 3] : TRN_PL, -8, 6, 7, 3)
      .then((L) => { TRN.all = L; TRN.allAt = Date.now(); return L; }).finally(() => { TRN.allBusy = null; });
  }
  return TRN.allBusy;
}

function trnFind(L, q) {
  const n = trnNorm(q), num = (n.match(/\d{2,6}/) || [''])[0], word = n.replace(/\d+(\/\d+)?/g, ' ').replace(/\s+/g, ' ').trim();
  const seen = new Set();
  return L.map((o) => {
    const name = trnNorm(o.name), nums = trnNums(o.name);
    if (num && !nums.some((x) => x.startsWith(num))) return null;
    const w = name.split(' ');
    // przy samym numerze kategoria (IC, KW…) może się nie zgadzać z zapisem przewoźnika – tylko obniża pozycję
    const okW = !word || word.split(' ').every((x) => w.some((y) => y.startsWith(x)));
    if (!okW && !(num && nums.includes(num))) return null;
    return { o, s: (nums.includes(num) ? 0 : 2) + (okW ? 0 : 1) + (/pl-Polish/.test(o.tripId) ? 0 : 0.5) };
  }).filter(Boolean).sort((a, b) => a.s - b.s).map((x) => x.o).filter((o) => {
    const k = trnNums(o.name).join() + trnNorm(o.cur.to.name);
    return !seen.has(k) && seen.add(k);
  }).slice(0, 12);
}

/* ---------------- Krok 1: wybór pociągu ---------------- */

function trnOpen() {
  $('#trn-input').value = '';
  trnStep(1);
  showSheet('#sheet-train');
  trnList();
  trnRefresh();
  clearInterval(TRN.timer);
  TRN.timer = setInterval(() => {
    if (!sheetOpen('#sheet-train')) { if (!sheetOpen('#sheet-search')) clearInterval(TRN.timer); return; }
    if (document.hidden) return;
    if (TRN.trip) trnReload(); else if (!$('#trn-input').value.trim()) trnRefresh();
  }, 25000);
}
function trnStep(n) {
  if (n === 1) { TRN.trip = null; TRN.dest = null; TRN.opts = null; TRN.optReq++; }
  $('#trn-s1').hidden = n !== 1; $('#trn-s2').hidden = n !== 2; $('#trn-back').hidden = n !== 2;
  $('#sheet-train').scrollTop = 0;
  if (n === 1) { $('#trn-title').textContent = 'Jestem w pociągu'; $('#trn-sub').textContent = 'Wybierz z listy albo wpisz numer'; }
}
async function trnRefresh() {
  const req = ++TRN.req;
  if (!state.here) startGeo();
  try { await trnNear(); TRN.err = false; } catch { TRN.err = true; }
  if (req !== TRN.req || TRN.trip || $('#trn-input').value.trim()) return;
  trnList();
}

function trnRow(o, near) {
  const b = document.createElement('button'), l = shortLine(o.name), now = Date.now();
  b.className = 'row-item trn-row' + (o.sure ? ' sure' : ''); b.dataset.id = o.tripId;
  const at = now < o.cur.t0 ? `Stoi: ${o.cur.from.name} · odjazd ${fmtClock(new Date(o.cur.t0))}` : `Następna: ${o.cur.to.name} · ${fmtClock(new Date(o.cur.t1))}`;
  b.innerHTML = `${lineBadge({ mode: 'rail', color: o.color, line: trnCode(o.name) })}<span class="ri-t">${o.sure ? '<em class="trn-sure">Najpewniej Twój pociąg</em>' : ''}<b></b><small></small></span>${o.rt && o.late > 0 ? `<span class="rt ${delayLevel(o.late)}">${trnLate(o.late)}</span>` : ''}<span class="chev">›</span>`;
  b.querySelector('.ri-t b').textContent = o.route || l.name || `${o.cur.from.name} → ${o.cur.to.name}`;
  b.querySelector('.ri-t small').textContent = at + (near && o.off > 1500 ? ` · ${fmtDist(o.off).s} stąd` : '');
  b.addEventListener('click', () => trnPick(o.tripId));
  if (!o.route) {
    fetchTrip(o.tripId).then((d) => {
      const g = trnLeg(d, o.tripId);
      o.route = `${g.from.name} → ${g.to.name}`;
      if (b.isConnected) b.querySelector('.ri-t b').textContent = o.route;
    }).catch(() => {});
  }
  return b;
}
const trnEmpty = (html) => { $('#trn-list').innerHTML = `<div class="empty">${html}</div>`; };
function trnShow(title, L, near) {
  const box = $('#trn-list');
  box.innerHTML = `<div class="group-title">${title}</div><div class="glass-card list"></div>`;
  L.forEach((o) => box.lastChild.appendChild(trnRow(o, near)));
}
function trnList() {
  if (TRN.near.length && Date.now() - TRN.nearAt < 120000) return trnShow('Jadą obok Ciebie', TRN.near, true);
  if (!TRN.nearAt || Date.now() - TRN.nearAt > 120000) {
    if (TRN.err) return trnEmpty('Nie udało się pobrać pociągów. Sprawdź internet.');
    if (state.here) return trnEmpty('<span class="spinner"></span>Szukam pociągów obok Ciebie…');
  }
  trnEmpty(state.here ? 'Nie widzę teraz pociągu obok Ciebie.<br>Wpisz numer z biletu, np. 82120.' : 'Czekam na lokalizację.<br>Możesz od razu wpisać numer z biletu, np. 82120.');
}
async function trnSearch(q) {
  const req = ++TRN.req;
  const near = trnFind(TRN.near, q);
  if (near.length) trnShow('Znalezione', near); else trnEmpty('<span class="spinner"></span>Szukam wśród jadących pociągów…');
  if (near.length && trnNums(near[0].name).includes(trnNorm(q).match(/\d{3,6}/)?.[0])) return; // dokładny numer już jest obok
  try {
    const L = trnFind(await trnAll(), q);
    if (req !== TRN.req || TRN.trip) return;
    if (L.length) trnShow('Znalezione', L);
    else if (!near.length) trnEmpty('Nie ma teraz w trasie takiego pociągu.<br>Sprawdź numer. Pociąg, który jeszcze nie ruszył, wybierzesz w „Dworcach”.');
  } catch { if (req === TRN.req && !near.length) trnEmpty('Nie udało się wyszukać. Sprawdź internet.'); }
}

/* ---------------- Krok 2: dokąd ---------------- */

const trnLeg = (d, id) => (d.legs || []).find((l) => l.tripId === id) || (d.legs || [])[0];

// przebieg pociągu i miejsce, w którym teraz jest (GPS, a bez niego rozkład z opóźnieniem)
function trnBuild(d, id) {
  const leg = trnLeg(d, id);
  if (!leg) throw new Error('brak kursu');
  const pts = [leg.from, ...(leg.intermediateStops || []), leg.to], C = legCoords(leg);
  const cum = [0];
  for (let k = 1; k < C.length; k++) cum.push(cum[k - 1] + haversine({ lat: C[k - 1][1], lon: C[k - 1][0] }, { lat: C[k][1], lon: C[k][0] }));
  let i = 0;
  const at = pts.map((p) => { const q = trnOff(p, C, i, C.length - 1); i = q.i; return { i: q.i, d: cum[q.i] + (cum[q.i + 1] - cum[q.i] || 0) * q.f }; });
  const now = Date.now(), dep = pts.map((p) => +tdate(p.departure, p.arrival)), arr = pts.map((p) => +tdate(p.arrival, p.departure));
  let cur = 0;
  for (let k = 0; k < pts.length; k++) if (dep[k] <= now) cur = k;
  let gps = false;
  const h = state.here;
  if (h && (h.acc || 0) < 500 && (!h.t || now - h.t < 60000)) {
    const q = trnOff(h, C);
    if (q.off < 700) {
      const x = cum[q.i] + (cum[q.i + 1] - cum[q.i] || 0) * q.f;
      let g = 0;
      for (let k = 0; k < pts.length; k++) if (at[k].d <= x + 300) g = k;
      cur = g; gps = true;
    }
  }
  const first = pts[0], late = leg.realTime ? Math.round((arr[Math.min(cur + 1, pts.length - 1)] - +tdate(pts[Math.min(cur + 1, pts.length - 1)].scheduledArrival, pts[Math.min(cur + 1, pts.length - 1)].arrival)) / 60000) : null;
  return { id, leg, pts, C, at, dep, arr, cur, gps, late, first, line: shortLine(leg.routeShortName || leg.displayName || leg.tripShortName || ''), color: legColor(leg, 'rail') };
}

async function trnPick(id) {
  const req = ++TRN.req;
  if (!sheetOpen('#sheet-train')) { trnOpen(); TRN.req = req; }
  TRN.dest = null; TRN.opts = null; TRN.optReq++;
  TRN.trip = { id };
  trnStep(2);
  $('#trn-title').textContent = 'Wczytuję pociąg…'; $('#trn-sub').textContent = ''; $('#trn-stops').innerHTML = ''; $('#trn-opts').innerHTML = ''; $('#trn-to').hidden = true;
  try {
    const t = trnBuild(await fetchTrip(id), id);
    if (req !== TRN.req) return;
    TRN.trip = t;
    $('#trn-to').hidden = false;
    trnDraw();
  } catch {
    if (req !== TRN.req) return;
    $('#trn-title').textContent = 'Nie udało się wczytać pociągu';
    $('#trn-sub').textContent = 'Sprawdź internet i spróbuj jeszcze raz';
    $('#trn-stops').innerHTML = '<div class="empty"><button class="btn secondary small">Spróbuj ponownie</button></div>';
    $('#trn-stops button').addEventListener('click', () => trnPick(id));
  }
}
async function trnReload() {
  const id = TRN.trip.id, req = TRN.req;
  if (!TRN.trip.pts) return;
  try { const t = trnBuild(await fetchTrip(id), id); if (req === TRN.req && TRN.trip && TRN.trip.id === id) { TRN.trip = t; trnDraw(); } } catch {}
}

function trnDraw() {
  const t = TRN.trip, n = t.pts.length - 1, nx = Math.min(t.cur + 1, n);
  $('#trn-title').textContent = `${trnCode(t.leg.routeShortName || t.leg.displayName || t.leg.tripShortName || '')}${t.line.name ? ' ' + t.line.name : ''}`;
  $('#trn-sub').textContent = `${t.pts[0].name} → ${t.pts[n].name}`;
  const st = t.cur >= n ? 'Pociąg jest już na stacji końcowej' : `Następna: <b>${escapeHtml(t.pts[nx].name)}</b> · ${fmtClock(new Date(t.arr[nx]))}`;
  $('#trn-now').innerHTML = `<span>${st}</span>${t.late == null ? '' : t.late > 0 ? `<span class="rt ${delayLevel(t.late)}">${trnLate(t.late)}</span>` : '<span class="rt green">na czas</span>'}`;
  // cel: zapisane miejsca i wyszukiwarka
  const f = getFavs(), q = [];
  if (f.home) q.push(['Dom', f.home]);
  if (f.work) q.push(['Praca', f.work]);
  (f.extra || []).filter(Boolean).slice(0, 4).forEach((p) => q.push([shortName(p.name), p]));
  $('#trn-dest span').textContent = TRN.dest ? TRN.dest.name : 'Wpisz adres lub miejsce';
  $('#trn-dest').classList.toggle('set', !!TRN.dest);
  const box = $('#trn-favs');
  box.innerHTML = '';
  q.forEach(([name, p]) => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = name; b.classList.toggle('active', !!TRN.dest && haversine(TRN.dest, p) < 5); b.addEventListener('click', () => trnTo({ ...p, name: name === 'Dom' || name === 'Praca' ? name : p.name })); box.appendChild(b); });
  box.hidden = !q.length;
  $('#trn-to').hidden = t.cur >= n;
  // stacje przed nami
  const s = $('#trn-stops');
  s.innerHTML = '';
  if (t.cur >= n) return;
  s.innerHTML = '<div class="group-title">Albo wybierz stację, na której wysiadasz</div><div class="glass-card list"></div>';
  for (let k = nx; k <= n; k++) {
    const p = t.pts[k], b = document.createElement('button');
    b.className = 'row-item trn-stop'; b.disabled = !!p.cancelled || p.dropoffType === 'NOT_ALLOWED';
    b.innerHTML = `<span class="trn-t">${fmtClock(new Date(t.arr[k]))}</span><span class="ri-t"><b></b><small></small></span><span class="trn-go">Prowadź</span>`;
    b.querySelector('.ri-t b').textContent = p.name;
    b.querySelector('.ri-t small').textContent = [p.cancelled ? 'pociąg tu nie staje' : k === n ? 'stacja końcowa' : '', p.track ? fmtTrack(p.track) : ''].filter(Boolean).join(' · ');
    b.addEventListener('click', () => trnToStation(p));
    s.lastChild.appendChild(b);
  }
}

// odcinek pociągu: od ostatniej minionej stacji do stacji wysiadania – w formacie odcinka z planu podróży
function trnRide(t, j) {
  const a = t.pts[t.cur], b = t.pts[j];
  const l = parseItinerary({ legs: [{ ...t.leg, from: a, to: b, intermediateStops: t.pts.slice(t.cur + 1, j), startTime: a.departure || a.arrival, endTime: b.arrival || b.departure, scheduledStartTime: a.scheduledDeparture || a.scheduledArrival, scheduledEndTime: b.scheduledArrival || b.scheduledDeparture, legGeometry: null }] }).legs[0];
  l.mode = 'rail'; l.color = t.color;
  const C = t.C.slice(t.at[t.cur].i + 1, t.at[j].i + 1);
  l.coords = [[a.lon, a.lat], ...C, [b.lon, b.lat]];
  return l;
}
const trnIdx = (t, p) => {
  const from = t.cur + 1, L = t.pts;
  let k = L.findIndex((x, i) => i >= from && p.stopId && x.stopId === p.stopId);
  if (k < 0) k = L.findIndex((x, i) => i >= from && p.parentId && x.parentId === p.parentId);
  if (k < 0) k = L.findIndex((x, i) => i >= from && x.name === p.name);
  return k;
};

async function trnTo(dest) {
  const t = TRN.trip;
  if (!t || !t.pts) return;
  TRN.dest = dest; TRN.opts = null;
  const req = ++TRN.optReq, box = $('#trn-opts');
  trnDraw();
  box.innerHTML = '<div class="empty"><span class="spinner"></span>Szukam, gdzie najlepiej wysiąść…</div>';
  $('#sheet-train').scrollTop = 0;
  try {
    const k = t.cur + 1, s = t.pts[k];
    // plan od najbliższej stacji na godzinę przyjazdu: może zostać w tym pociągu albo przesiąść się od razu
    const p = new URLSearchParams({ fromPlace: s.stopId || `${s.lat},${s.lon}`, toPlace: `${dest.lat},${dest.lon}`, time: new Date(Math.max(Date.now(), t.arr[k])).toISOString(), maxPostTransitTime: '1800', maxDirectTime: '3600' });
    const t1 = Math.max(Date.now(), t.arr[k]);
    const build = (d) => {
    const out = [], keep = state.dest;
    state.dest = dest; // nazwa ostatniego odcinka
    try {
      for (const it of [...(d.itineraries || []), ...(d.direct || [])]) {
        const f = it.legs.findIndex((l) => l.mode !== 'WALK'), same = f >= 0 && it.legs[f].tripId === t.id;
        const j = same ? trnIdx(t, it.legs[f].to) : k;
        if (j < 0) continue;
        const rest = it.legs.slice(same ? f + 1 : 0);
        const legs = [trnRide(t, j), ...(rest.length ? parseItinerary({ legs: rest }).legs : [])];
        out.push(Object.assign(finishItin(legs), { onboard: true, off: t.pts[j].name }));
      }
    } finally { state.dest = keep; }
    return out;
    };
    const { list: out } = await xferFit(async (m) => {
      if (m) { p.set('minTransferTime', String(m)); p.set('time', new Date(t1 + m * 60000).toISOString()); }
      const r = await fetch(`${TRANSITOUS}?${p}`);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }, build);
    if (req !== TRN.optReq || !TRN.trip) return;
    // zostają tylko sensowne: żadna inna nie jest zarazem szybsza i z mniejszą liczbą przesiadek
    const L = out.filter((x) => !x.legs.some((l) => l.cancelled)).sort((a, b) => a.end - b.end || a.transfers - b.transfers)
      .filter((x, i, A) => !A.slice(0, i).some((y) => y.transfers <= x.transfers)).slice(0, 4);
    TRN.opts = L;
    trnOpts();
  } catch (e) {
    if (req !== TRN.optReq) return;
    console.warn(e);
    box.innerHTML = '<div class="empty">Nie udało się wyznaczyć dalszej drogi.<br><button class="btn secondary small">Spróbuj ponownie</button></div>';
    box.querySelector('button').addEventListener('click', () => trnTo(dest));
  }
}
function trnOpts() {
  const box = $('#trn-opts'), L = TRN.opts || [];
  box.innerHTML = '';
  if (!L.length) { box.innerHTML = '<div class="empty">Nie znalazłem dalszej drogi z tego pociągu.<br>Wybierz niżej stację, na której wysiadasz.</div>'; return; }
  L.forEach((it, i) => {
    const b = document.createElement('button');
    b.className = 'tr-card trn-opt' + (i ? '' : ' best');
    b.innerHTML = `<div class="to-h"><b></b><span>${fmtClock(it.legs[0].end)}</span></div><div class="to-c">${chainHtml(it)}</div><div class="to-f"><span>U celu <b>${fmtClock(it.end)}</b> · ${it.transfers ? it.transfers + ' przes.' : 'bez przesiadek'}</span><span class="to-go">Prowadź</span></div>`;
    b.querySelector('.to-h b').textContent = `Wysiądź: ${it.off}`;
    b.addEventListener('click', () => trnGo(it, TRN.dest));
    box.appendChild(b);
  });
}

function trnToStation(p) {
  const t = TRN.trip, j = t.pts.indexOf(p);
  if (j <= t.cur) return;
  const it = Object.assign(finishItin([trnRide(t, j)], { station: p.name }), { onboard: true });
  trnGo(it, { name: p.name, sub: 'Stacja', lat: p.lat, lon: p.lon });
}
function trnGo(it, dest) {
  clearInterval(TRN.timer);
  if (dest.sub !== 'Stacja') addRecent(dest);
  state.from = null; state.when = null; state.arriveBy = false; state.dest = dest;
  TRN.trip = null; TRN.req++; TRN.optReq++;
  startTracking(it, false);
}

/* ---------------- Podpięcie ---------------- */

$('#trn-close').addEventListener('click', () => { TRN.req++; clearInterval(TRN.timer); showSheet(null); });
$('#trn-back').addEventListener('click', () => { TRN.req++; trnStep(1); const q = $('#trn-input').value.trim(); if (q.length > 1) trnSearch(q); else { trnList(); trnRefresh(); } });
$('#trn-input').addEventListener('input', (e) => {
  clearTimeout(TRN.typing);
  const q = e.target.value.trim();
  if (q.length < 2) { TRN.req++; trnList(); return; }
  TRN.typing = setTimeout(() => trnSearch(q), 400);
});
$('#trn-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(TRN.typing); const q = e.target.value.trim(); if (q) trnSearch(q); e.target.blur(); } });
$('#trn-dest').addEventListener('click', () => { openPicker('train'); searchInput.placeholder = 'Dokąd jedziesz?'; });
choosePlace = ((orig) => function (p) {
  if (state.pick !== 'train') return orig.apply(this, arguments);
  document.body.classList.remove('picking');
  showSheet('#sheet-train');
  if (p) trnTo(p);
})(choosePlace);

$('#home-trn-btn').addEventListener('click', trnOpen);
renderIsland = ((orig) => function () {
  const r = orig.apply(this, arguments);
  if (!$('#ti-right .trn')) $('#ti-right').prepend(islandChip('W pociągu', '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="14" rx="4"/><path d="M6 11h12M9 17l-2.5 4M15 17l2.5 4"/><circle cx="9.5" cy="14" r="1" class="fill"/><circle cx="14.5" cy="14" r="1" class="fill"/></svg>', 'tool trn', trnOpen));
  return r;
})(renderIsland);
if (document.body.classList.contains('home-mini')) renderIsland();

// „Jestem w tym pociągu” z dworca, tablicy odjazdów i z pociągu na mapie
const trnBtn = (id, cls) => `<button class="${cls}" data-trn="${escapeHtml(id)}">Jestem w tym pociągu</button>`;
addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-trn]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  if (DW.open) dwClose();
  closeVehicle();
  trnPick(b.dataset.trn);
}, true);
