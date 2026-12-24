'use strict';

/* =========================================================
   Dodatki ułatwiające życie:
   wznawianie trasy · odjazdy w pobliżu · skróty Siri · „kiedy wyjść”
   · bilety · ograniczenia prędkości · pogoda w celu · odświeżanie opóźnień
   ========================================================= */

const TR_API = 'https://api.transitous.org/api/v1/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, ms, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(step); }
  return !!cond();
}
const sheetOpen = (id) => !$(id).hidden;

/* ---------------- Wznawianie trasy po zamknięciu aplikacji ---------------- */

const DATE_KEYS = new Set(['start', 'end', 'sched', 'endSched', 'time']);
function packTrip(it) { return JSON.stringify(it, (k, v) => (k === 'firstRide' ? undefined : v)); }
function unpackTrip(s) {
  const it = JSON.parse(s, (k, v) => (DATE_KEYS.has(k) && typeof v === 'string' ? new Date(v) : v));
  it.firstRide = it.legs.find((l) => !l.walk) || null;
  return it;
}
function saveActive() {
  const r = state.route, n = state.nav;
  if (!r || !n || n.sim || !state.dest) return;
  const transit = r.mode === 'transit' && state.trip;
  store.set('active', {
    mode: transit ? 'transit' : r.mode, dest: state.dest, from: state.from, t: Date.now(),
    until: transit ? state.trip.end.getTime() + 20 * 60000 : Date.now() + 4 * 3600000,
    trip: transit ? packTrip(state.trip) : null,
  });
}
function clearActive() { store.set('active', null); }

function checkResume() {
  const a = store.get('active', null);
  if (!a || !a.dest || Date.now() > a.until) { clearActive(); return; }
  const it = a.trip ? unpackTrip(a.trip) : null;
  // trwająca podróż komunikacją wraca od razu – bez pytania i bez wysuwanego panelu
  if (it) { resumeActive(a, it); return; }
  // autem/rowerem/pieszo prowadzą inne mapy – nie ma czego wznawiać w tej aplikacji
  if (a.mode !== 'transit') { clearActive(); return; }
  $('#resume-title').textContent = `Kontynuować trasę do: ${a.dest.name}?`;
  const how = { car: 'Samochodem', bike: 'Rowerem', foot: 'Pieszo' }[a.mode];
  $('#resume-sub').textContent = it
    ? `${it.firstRide ? it.firstRide.line + ' · ' : ''}przyjazd ${fmtClock(it.end)}`
    : `${how || 'Trasa'} · rozpoczęta ${fmtClock(new Date(a.t))}`;
  $('#resume').hidden = false;
  $('#resume-yes').onclick = () => { $('#resume').hidden = true; resumeActive(a, it); };
  $('#resume-no').onclick = () => { $('#resume').hidden = true; clearActive(); };
}
async function resumeActive(a, it) {
  state.dest = a.dest;
  state.mode = a.mode;
  if (it) {
    state.from = a.from;
    state.trip = it;
    updatePlanner();
    setDestMarker(state.dest);
    startTransitNav(false);
    refreshRealtime(it);
  } else {
    state.from = null; // jedziemy dalej od miejsca, w którym jesteśmy
    await waitFor(() => state.here, 6000);
    updatePlanner();
    plan();
  }
}

/* ---------------- Skróty / Siri: parametry w linku ---------------- */

// ?to=home|work|lat,lon &name=Dom &mode=car|transit|bike|foot &go=1
async function handleUrl() {
  const q = new URLSearchParams(location.search);
  const to = q.get('to');
  if (!to) return false;
  history.replaceState(null, '', location.pathname);
  const f = getFavs();
  let p = null;
  if (/^(home|dom)$/i.test(to)) p = f.home;
  else if (/^(work|praca)$/i.test(to)) p = f.work;
  else {
    const m = to.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) p = { name: q.get('name') || 'Cel', sub: q.get('sub') || '', lat: +m[1], lon: +m[2], settle: q.get('city') === '1' || undefined };
  }
  if (!p) { toast(/^(home|dom|work|praca)$/i.test(to) ? 'Najpierw zapisz to miejsce w ulubionych' : 'Nieznany cel w linku', 3500); return true; }
  const mode = q.get('mode');
  if (['car', 'bike', 'foot', 'transit'].includes(mode)) state.mode = mode;
  state.from = null;
  await waitFor(() => state.here, 8000);
  selectDest(p, false);
  if (q.get('go') === '1') autoGo();
  return true;
}
async function autoGo() {
  if (state.mode === 'transit') {
    if (!(await waitFor(() => $('#tr-list .tr-card'), 25000))) return;
    const it = lastItins.find((x) => leaveTime(x) >= Date.now() - 60000) || lastItins[0];
    if (!it) return;
    openTrip(it);
    startTransitNav(false);
  }
}

function shortcutUrl(p, label, mode) {
  const u = new URL(location.pathname, location.origin);
  u.searchParams.set('to', `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`);
  u.searchParams.set('name', label);
  if (p.settle) u.searchParams.set('city', '1');
  u.searchParams.set('mode', mode);
  u.searchParams.set('go', '1');
  return u.toString();
}
function renderShortcuts() {
  const box = $('#shortcuts');
  const f = getFavs();
  const items = [];
  if (f.home) items.push(['Prowadź do domu', f.home, 'Dom', 'car'], ['Do domu komunikacją', f.home, 'Dom', 'transit']);
  if (f.work) items.push(['Prowadź do pracy', f.work, 'Praca', 'car'], ['Do pracy komunikacją', f.work, 'Praca', 'transit']);
  if (!items.length) { box.innerHTML = '<div class="row muted">Zapisz Dom lub Pracę w ulubionych, a pojawią się tu skróty</div>'; return; }
  box.innerHTML = '';
  items.forEach(([t, p, name, mode]) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<span>${escapeHtml(t)}</span><button class="btn secondary mini">Kopiuj link</button>`;
    row.querySelector('button').addEventListener('click', async (e) => {
      const url = shortcutUrl(p, name, mode);
      try { await navigator.clipboard.writeText(url); e.target.textContent = 'Skopiowano ✓'; toast('Link skopiowany – wklej go w Skrótach (Otwórz URL)', 3000); }
      catch { prompt('Skopiuj link:', url); }
    });
    box.appendChild(row);
  });
}
$('#btn-settings').addEventListener('click', renderShortcuts);

/* ---------------- Odjazdy w pobliżu ---------------- */

let depsAt = 0, depsBusy = false, depsHere = null;
const stopBase = (n) => String(n || '').replace(/\s+\d+[a-z]?$/i, '').trim();

async function fetchNearbyStops(here, scale) {
  const dLat = 0.004 * scale, dLon = dLat / Math.cos((here.lat * Math.PI) / 180);
  const p = new URLSearchParams({ min: `${(here.lat - dLat).toFixed(5)},${(here.lon - dLon).toFixed(5)}`, max: `${(here.lat + dLat).toFixed(5)},${(here.lon + dLon).toFixed(5)}` });
  const r = await fetch(`${TR_API}map/stops?${p}`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return (await r.json()).map((s) => ({ ...s, dist: haversine(here, s) })).sort((a, b) => a.dist - b.dist);
}

async function renderNearby(force) {
  const here = state.here;
  if (!here || state.nav || depsBusy || document.body.classList.contains('planning')) return;
  if (!force && Date.now() - depsAt < 60000 && depsHere && haversine(depsHere, here) < 150) return;
  depsBusy = true; depsAt = Date.now(); depsHere = { lat: here.lat, lon: here.lon };
  try {
    let stops = await fetchNearbyStops(here, 1);
    if (stops.length < 2) stops = await fetchNearbyStops(here, 2.5);
    // najbliższe przystanki (różne nazwy) + najbliższa stacja kolejowa
    const pick = [], seen = new Set();
    for (const s of stops) {
      const b = stopBase(s.name);
      if (seen.has(b)) continue;
      seen.add(b); pick.push(s);
      if (pick.length >= 3) break;
    }
    const rail = stops.find((s) => (s.modes || []).some((m) => /RAIL|LONG_DISTANCE/.test(m)));
    if (rail && !pick.includes(rail)) pick.push(rail);
    const res = await Promise.all(pick.map(async (s) => {
      try {
        const r = await fetch(`${TR_API}stoptimes?${new URLSearchParams({ stopId: s.stopId, n: '14' })}`);
        return r.ok ? { s, d: await r.json() } : null;
      } catch { return null; }
    }));
    const now = Date.now(), rows = [], trips = new Set();
    for (const x of res) {
      if (!x) continue;
      for (const st of x.d.stopTimes || []) {
        if (trips.has(st.tripId)) continue;
        const pl = st.place || {};
        const dep = tdate(pl.departure, pl.scheduledDeparture);
        if (!dep || dep < now - 30000 || dep > now + 90 * 60000) continue;
        trips.add(st.tripId);
        const mk = modeKey(st.mode);
        rows.push({
          mode: mk, color: legColor(st, mk), line: shortLine(st.routeShortName || st.displayName || st.tripShortName || '').code,
          head: headsignOf(st, ''), stop: pl.name || x.s.name, lat: pl.lat ?? x.s.lat, lon: pl.lon ?? x.s.lon,
          stopId: pl.stopId || x.s.stopId, parentId: pl.parentId || x.s.parentId || null, modes: x.s.modes || [],
          dep, sched: tdate(pl.scheduledDeparture) || dep, rt: !!st.realTime, track: pl.track || '',
          cancelled: !!(st.cancelled || st.tripCancelled),
        });
      }
    }
    rows.sort((a, b) => a.dep - b.dep);
    // jedna pozycja na linię i kierunek, z kolejnymi odjazdami
    const groups = new Map();
    for (const r of rows) {
      const k = r.line + '|' + r.head;
      if (groups.has(k)) groups.get(k).next.push(r.dep); else groups.set(k, Object.assign(r, { next: [] }));
    }
    drawNearby([...groups.values()].slice(0, 7));
  } catch (e) { console.warn(e); depsAt = Date.now() - 45000; }
  finally { depsBusy = false; }
}

function drawNearby(rows) {
  $('#home-deps-wrap').hidden = !rows.length;
  $('#home-deps-live').textContent = rows.some((r) => r.rt) ? '● na żywo' : '';
  const box = $('#home-deps');
  box.innerHTML = '';
  rows.forEach((r) => {
    const late = Math.round((r.dep - r.sched) / 60000);
    const b = document.createElement('button');
    b.className = 'row-item dep-row' + (r.cancelled ? ' cancelled' : '');
    const dist = state.here ? fmtDist(haversine(state.here, r)).s : '';
    b.innerHTML = `${lineBadge(r)}
      <span class="ri-t"><b>→ ${escapeHtml(r.head)}</b><small>${escapeHtml(r.stop)}${r.track ? ' · ' + escapeHtml(fmtTrack(r.track)) : ''}${dist ? ' · ' + dist : ''}</small></span>
      <span class="dep-t"><span class="tr-in" data-t="${r.dep.getTime()}">${countdown(r.dep)}</span>
      ${r.cancelled ? '<span class="rt red">odwołany</span>' : late > 0 ? `<span class="rt ${delayLevel(late)}">+${late} min</span>` : r.rt ? '<span class="rt green">na czas</span>' : minsUntil(r.dep) < 60 ? `<small>${fmtClock(r.dep)}</small>` : ''}
      ${r.next.length ? `<small>potem ${r.next.slice(0, 2).map((t) => Math.max(0, minsUntil(t))).join(', ')} min</small>` : ''}</span>`;
    b.addEventListener('click', () => {
      if (typeof openBoard === 'function') openBoard({ id: r.parentId || r.stopId, name: r.parentId ? r.stop : stopBase(r.stop), lat: r.lat, lon: r.lon, modes: r.modes, near: !r.parentId });
    });
    box.appendChild(b);
  });
}
setInterval(() => { if (!document.hidden && sheetOpen('#sheet-home')) renderNearby(); }, 5000);

// Ulubione: przy komunikacji pokaż najbliższe połączenie (np. pociąg do domu)
const favTrCache = new Map(Object.entries(store.get('favTr', {}))), favTrBusy = new Map();
const favTrTxt = (c) => {
  if (c.none) return '';
  if (c.line) { const m = minsUntil(new Date(c.start)); return `<b>${escapeHtml(c.line)}</b><br>${m <= 0 ? 'teraz' : m < 60 ? 'za ' + m + ' min' : fmtClock(new Date(c.start))}`; }
  return c.walk ? `${c.walk} min pieszo` : '';
};
const favTrOk = (c) => c && Date.now() - c.t < 30 * 60000 && (!c.line || c.start > Date.now() - 60000);
function favTransit(p, el, fallback) {
  const key = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  const put = (html) => { el.classList.add('tr'); el.innerHTML = html; };
  const c = favTrCache.get(key);
  if (state.here && haversine(state.here, p) < 400) { el.textContent = 'Jesteś tu'; return; }
  // od razu ostatnie znane połączenie albo czas autem – bez podmiany „km” → czas
  if (favTrOk(c) && !c.none) put(favTrTxt(c));
  else if (etaCache.has(key)) el.textContent = '🚗 ' + etaCache.get(key);
  const here = state.here;
  if (!here) return;
  if (favTrOk(c) && Date.now() - c.t < 120000) { if (c.none && !etaCache.has(key) && fallback) fallback(p, el); return; }
  if (!favTrBusy.has(key)) favTrBusy.set(key, fetchFavTransit(p, here, key).finally(() => favTrBusy.delete(key)));
  favTrBusy.get(key).then((txt) => { if (!el.isConnected) return; if (txt) put(txt); else if (fallback) fallback(p, el); });
}
async function fetchFavTransit(p, here, key) {
  try {
    const q = new URLSearchParams({ fromPlace: `${here.lat},${here.lon}`, toPlace: `${p.lat},${p.lon}`, time: new Date().toISOString() });
    const d = await (await fetch(`${TR_API}plan?${q}`)).json();
    let list = (d.itineraries || []).map(parseItinerary).filter((i) => i.legs.length);
    if (isSettlement(p)) list = list.map((it) => snapToStation(it, p, here));
    const it = list.find((x) => leaveTime(x) >= Date.now() - 60000);
    let c = null;
    if (it && it.firstRide) c = { t: Date.now(), line: it.firstRide.line, start: it.firstRide.start.getTime() };
    else if (d.direct && d.direct[0]) c = { t: Date.now(), walk: Math.round(d.direct[0].duration / 60) };
    favTrCache.set(key, c || { t: Date.now(), none: true });
    store.set('favTr', Object.fromEntries([...favTrCache].slice(-20)));
    if (!c) return null;
    return favTrTxt(c);
  } catch { return null; }
}
{
  const carEta = favEta;
  // bez połączenia komunikacją pokaż czas autem (z ikonką, by nie mylić)
  const byCar = async (p, el) => { await carEta(p, el); if (/min/.test(el.textContent) && !el.textContent.startsWith('🚗')) el.textContent = '🚗 ' + el.textContent; };
  favEta = (p, el) => (state.mode === 'transit' ? favTransit(p, el, byCar) : carEta(p, el));
}
// Odświeżaj ulubione, gdy pojawi się lokalizacja
waitFor(() => state.here, 30000, 500).then((ok) => { if (ok && sheetOpen('#sheet-home')) { renderHome(); renderNearby(true); } });

/* ---------------- Kiedy wyjść + przypomnienie ---------------- */

const tripKey = (it) => it.legs.filter((l) => !l.walk).map((l) => l.line + '@' + new Date(l.sched || l.start).getTime()).join('|');
let reminder = store.get('reminder', null), reminderTrip = null;

function renderLeaveCard(it) {
  const card = $('#leave-card'), fr = it.firstRide;
  if (!fr) { card.hidden = true; return; }
  const lt = leaveTime(it), m = minsUntil(lt), walkMin = Math.round((it.walkLead || 0) / 60000);
  card.hidden = false;
  if (walkMin >= 1) {
    $('#leave-t').textContent = m >= 0 ? `Wyjdź o ${fmtClock(lt)}` : `Trzeba było wyjść o ${fmtClock(lt)}`;
    $('#leave-s').textContent = `${m > 0 ? fmtIn(m) + ' · ' : ''}${walkMin} min pieszo na ${VEH[fr.mode]?.n?.toLowerCase() || 'przystanek'} ${fr.line}`;
  } else {
    $('#leave-t').textContent = `Bądź na przystanku o ${fmtClock(fr.start)}`;
    $('#leave-s').textContent = `${m > 0 ? fmtIn(m) + ' · ' : ''}${fr.from.name}`;
  }
  const on = reminder && reminder.key === tripKey(it);
  const btn = $('#leave-remind');
  btn.textContent = on ? 'Przypomnę ✓' : 'Przypomnij';
  btn.classList.toggle('on', !!on);
  btn.hidden = m < 2 && !on;
}
async function toggleReminder() {
  const it = state.trip;
  if (!it || !it.firstRide) return;
  if (reminder && reminder.key === tripKey(it)) {
    reminder = null; reminderTrip = null; store.set('reminder', null);
    toast('Przypomnienie wyłączone', 1500);
  } else {
    if (!settings.notif && notifSupported()) await setNotif(true);
    const fr = it.firstRide;
    reminderTrip = it;
    reminder = { key: tripKey(it), at: leaveTime(it).getTime(), dep: fr.start.getTime(), line: `${VEH[fr.mode]?.n || 'Linia'} ${fr.line}`, stop: fr.from.name };
    store.set('reminder', reminder);
    toast(`Przypomnę 2 min przed wyjściem (o ${fmtClock(new Date(reminder.at - 120000))}). Zostaw aplikację otwartą.`, 3500);
  }
  renderLeaveCard(it);
}
$('#leave-remind').addEventListener('click', toggleReminder);

function checkReminder() {
  if (!reminder) return;
  if (reminderTrip && tripKey(reminderTrip) === reminder.key && reminderTrip.firstRide) {
    reminder.at = leaveTime(reminderTrip).getTime(); // uwzględnij opóźnienie
    reminder.dep = reminderTrip.firstRide.start.getTime();
  }
  const now = Date.now();
  if (now > reminder.dep + 60000) { reminder = null; store.set('reminder', null); return; }
  if (now < reminder.at - 120000) return;
  const m = Math.max(0, Math.round((reminder.at - now) / 60000));
  const title = m > 0 ? `Wyjdź za ${m} min` : 'Czas wyjść!';
  const body = `${reminder.line} odjeżdża o ${fmtClock(new Date(reminder.dep))} · ${reminder.stop}`;
  notify(title, body, 'leave');
  toast(`${title} – ${body}`, 6000);
  navigator.vibrate?.([200, 100, 200]);
  speak(`${title}. ${body}`);
  reminder = null; reminderTrip = null; store.set('reminder', null);
  if (state.trip && sheetOpen('#sheet-trip')) renderLeaveCard(state.trip);
}
setInterval(checkReminder, 10000);

/* ---------------- Automatyczne odświeżanie opóźnień ---------------- */

async function autoRefresh() {
  if (state.nav || document.hidden) return;
  if (sheetOpen('#sheet-trip') && state.trip) {
    const it = state.trip;
    await refreshRealtime(it);
    if (state.trip !== it || !sheetOpen('#sheet-trip')) return;
    const sc = $('#trip-scroll').scrollTop;
    $('#trip-title').textContent = `${fmtClock(it.start)} → ${fmtClock(it.end)}`;
    renderTimeline(it);
    renderLeaveCard(it);
    $('#trip-scroll').scrollTop = sc;
    updateStatus();
  } else if (sheetOpen('#sheet-transit') && state.dest && state.mode === 'transit' && lastItins.length) {
    const req = transitReq;
    try {
      const { list } = await fetchTransit(state.when || new Date());
      if (req !== transitReq || !sheetOpen('#sheet-transit') || !list.length) return;
      const lastNew = list[list.length - 1].start;
      const keep = lastItins.filter((i) => i.start > lastNew);
      lastItins = list.concat(keep);
      const sh = $('#sheet-transit'), sc = sh.scrollTop;
      renderTransitList(lastItins, false);
      sh.scrollTop = sc;
    } catch {}
  }
  if (reminderTrip && reminderTrip !== state.trip) refreshRealtime(reminderTrip);
}
setInterval(autoRefresh, 60000);

/* ---------------- Bilety ---------------- */

const slug = (t) => String(t).toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const pad2 = (n) => String(n).padStart(2, '0');
function ticketLinks(l) {
  if (l.mode !== 'rail' || l.cancelled) return '';
  const d = new Date(l.sched || l.start);
  const when = `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}_${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const koleo = `https://koleo.pl/rozklad-pkp/${slug(l.from.name)}/${slug(l.to.name)}/${when}/all/all`;
  const ic = /intercity/i.test(l.agency) || /^(IC|EIC|EIP|TLK|EC|EN|EIJ)\b/.test(l.line);
  return `<div class="ticket-row">
    <a class="btn ticket" href="${koleo}" target="_blank" rel="noopener">🎫 Kup bilet · Koleo</a>
    ${ic ? '<a class="btn ticket alt" href="https://www.intercity.pl/pl/" target="_blank" rel="noopener">Intercity</a>' : ''}
  </div>`;
}

/* ---------------- Ograniczenia prędkości (OSM) ---------------- */

// OpenStreetMap ma kilka publicznych serwerów. Gdy pierwszy odmawia albo zwleka, od razu pytamy następny.
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
function overpass(q, wait = 3500) {
  return new Promise((ok, no) => {
    const ctl = []; let next = 0, live = 0, done = false, timer = 0;
    const go = () => {
      clearTimeout(timer);
      if (done || next >= OVERPASS.length) return;
      const c = new AbortController(), kill = setTimeout(() => c.abort(), 25000);
      ctl.push(c); live++;
      fetch(OVERPASS[next++], { method: 'POST', signal: c.signal, body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then((d) => {
          if (!(d.elements || []).length && /error/i.test(d.remark || '')) throw new Error(d.remark); // „200”, ale zapytanie przerwane
          if (done) return;
          done = true; clearTimeout(timer); ctl.forEach((x) => x !== c && x.abort()); ok(d);
        })
        .catch((e) => { live--; if (done) return; if (next < OVERPASS.length) go(); else if (!live) { done = true; no(e); } })
        .finally(() => clearTimeout(kill));
      timer = setTimeout(go, wait);
    };
    go();
  });
}
const SL_STEP = 20, SL_CHUNK = 3000;
const SL = { route: null, lim: [], fetchedTo: 0, busy: false, retryAt: 0, overSince: 0, lastWarn: 0 };
const PL_LIMITS = { 'PL:urban': 50, 'PL:rural': 90, 'PL:expressway': 120, 'PL:motorway': 140, 'PL:living_street': 20, 'PL:zone30': 30, 'PL:zone20': 20 };
function parseMaxspeed(v, hw) {
  if (v) {
    v = String(v).split(';')[0].trim();
    const n = v.match(/^(\d+)\s*(mph)?$/);
    if (n) return n[2] ? Math.round(+n[1] * 1.609) : +n[1];
    if (PL_LIMITS[v]) return PL_LIMITS[v];
  }
  if (hw === 'motorway') return 140;
  if (hw === 'living_street') return 20;
  return null;
}

async function fetchLimits(route, from, to) {
  SL.busy = true;
  try {
    const pts = [];
    for (let d = from; d <= to + 1; d += 80) {
      const p = pointAt(route, Math.min(d, route.total));
      const [lon, lat] = route.fromXY(p.x, p.y);
      pts.push(`${lat.toFixed(6)},${lon.toFixed(6)}`);
    }
    const q = `[out:json][timeout:20];way(around:15,${pts.join(',')})[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"];out tags geom;`;
    const data = await overpass(q);
    if (SL.route !== route) return;
    const ways = (data.elements || []).filter((w) => w.geometry && w.geometry.length > 1).map((w) => ({
      lim: parseMaxspeed(w.tags?.maxspeed, w.tags?.highway),
      xy: w.geometry.map((g) => route.toXY(g.lon, g.lat)),
    }));
    for (let d = from; d <= to; d += SL_STEP) {
      const p = pointAt(route, d), q2 = pointAt(route, Math.min(route.total, d + 8));
      const hx = q2.x - p.x, hy = q2.y - p.y, hl = Math.hypot(hx, hy) || 1;
      let best = null, bd = 12;
      for (const w of ways) {
        for (let k = 0; k < w.xy.length - 1; k++) {
          const a = w.xy[k], b = w.xy[k + 1];
          const sx = b[0] - a[0], sy = b[1] - a[1], sl = Math.hypot(sx, sy) || 1;
          const t = clamp(((p.x - a[0]) * sx + (p.y - a[1]) * sy) / (sl * sl), 0, 1);
          const dist = Math.hypot(p.x - a[0] - sx * t, p.y - a[1] - sy * t);
          if (dist >= bd) continue;
          if (Math.abs((sx * hx + sy * hy) / (sl * hl)) < 0.6) continue; // inny kierunek = ulica poprzeczna
          bd = dist; best = w;
        }
      }
      SL.lim[Math.floor(d / SL_STEP)] = best ? best.lim : null;
    }
    SL.fetchedTo = to;
  } catch (e) {
    console.warn('maxspeed', e);
    SL.retryAt = Date.now() + 30000;
  } finally { SL.busy = false; }
}

function limitAt(d) {
  const i = Math.floor(d / SL_STEP);
  for (let k = i; k >= Math.max(0, i - 4); k--) if (SL.lim[k] != null) return SL.lim[k];
  return null;
}

function updateSpeed() {
  const n = state.nav, route = state.route, box = $('#speed-box');
  const show = n && route && route.mode === 'car' && !n.arrived;
  box.hidden = !show;
  if (!show) return;
  if (SL.route !== route) Object.assign(SL, { route, lim: [], fetchedTo: Math.floor(n.d / SL_STEP) * SL_STEP, busy: false, retryAt: 0 });
  if (!SL.busy && Date.now() > SL.retryAt && SL.fetchedTo < route.total && n.d > SL.fetchedTo - 1200) {
    fetchLimits(route, SL.fetchedTo, Math.min(route.total, SL.fetchedTo + SL_CHUNK));
  }
  const kmh = Math.round((n.sim ? n.simSpeed : n.speed) * 3.6);
  const lim = limitAt(n.d);
  $('#speed-now-v').textContent = kmh;
  $('#speed-limit').hidden = lim == null;
  if (lim != null) $('#speed-limit-v').textContent = lim;
  const over = lim != null && kmh > lim + 3;
  box.classList.toggle('over', over);
  const now = Date.now();
  if (over && kmh > lim + 5) {
    if (!SL.overSince) SL.overSince = now;
    if (now - SL.overSince > 4000 && now - SL.lastWarn > 90000) {
      SL.lastWarn = now;
      navigator.vibrate?.([120, 80, 120]);
      speak(`Uwaga, ograniczenie prędkości do ${lim}`);
    }
  } else SL.overSince = 0;
}

/* ---------------- Pogoda w celu, na godzinę przyjazdu ---------------- */

const WX_DESC = (c) => c === 0 ? 'bezchmurnie' : c <= 2 ? 'małe zachmurzenie' : c === 3 ? 'pochmurno' : c === 45 || c === 48 ? 'mgła'
  : c <= 57 ? 'mżawka' : c <= 67 ? 'deszcz' : c <= 77 ? 'śnieg' : c <= 82 ? 'przelotny deszcz' : c <= 86 ? 'przelotny śnieg' : 'burza';
const wxCache = new Map(store.get('fc', []).filter(([, c]) => Date.now() - c.t < 6 * 3600000)), wxBusy = new Map();
const wxKey = (lat, lon) => `${lat.toFixed(2)},${lon.toFixed(2)}`;
function wxLoad(lat, lon) {
  const key = wxKey(lat, lon);
  if (!wxBusy.has(key)) wxBusy.set(key, (async () => {
    const p = new URLSearchParams({ latitude: lat.toFixed(3), longitude: lon.toFixed(3), hourly: 'temperature_2m,weather_code,precipitation_probability,is_day', timezone: 'UTC', forecast_days: '7' });
    const d = await (await fetch('https://api.open-meteo.com/v1/forecast?' + p)).json();
    if (!d.hourly) return null;
    const c = { t: Date.now(), h: d.hourly, ts: d.hourly.time.map((s) => new Date(s + 'Z').getTime()) };
    wxCache.delete(key); wxCache.set(key, c);
    store.set('fc', [...wxCache].slice(-4));
    return c;
  })().finally(() => wxBusy.delete(key)));
  return wxBusy.get(key);
}
async function forecastAt(lat, lon, time) {
  let c = wxCache.get(wxKey(lat, lon));
  const age = c ? Date.now() - c.t : Infinity;
  if (age > 3 * 3600000) { try { c = await wxLoad(lat, lon); } catch (e) { if (!c) throw e; } }
  else if (age > 30 * 60000) wxLoad(lat, lon).catch(() => {});
  return c ? wxPick(c, time) : null;
}
function wxPick(c, time) {
  const t = time.getTime();
  if (t < c.ts[0] - 3600000 || t > c.ts[c.ts.length - 1] + 3600000) return null;
  let i = 0;
  for (let k = 1; k < c.ts.length; k++) if (Math.abs(c.ts[k] - t) < Math.abs(c.ts[i] - t)) i = k;
  const h = c.h;
  return { temp: Math.round(h.temperature_2m[i]), code: h.weather_code[i], pop: h.precipitation_probability?.[i] ?? null, day: !!h.is_day?.[i] };
}
const wxReq = {};
async function showDestWeather(sel, time, it) {
  const el = $(sel);
  if (!el) return;
  const id = (wxReq[sel] = (wxReq[sel] || 0) + 1);
  el.hidden = true;
  const ride = it && it.station ? [...it.legs].reverse().find((l) => !l.walk) : null;
  const place = ride ? ride.to : state.dest;
  if (!place || !time) return;
  try {
    const w = await forecastAt(place.lat, place.lon, time);
    if (!w || wxReq[sel] !== id) return;
    const wet = w.pop != null && w.pop >= 30 && w.code >= 51;
    el.textContent = `${weatherEmoji(w.code, w.day)} ${w.temp}° ${WX_DESC(w.code)}${wet ? ` ${w.pop}%` : ''} w celu o ${fmtClock(time)}${wet && w.pop >= 50 ? ' · weź parasol ☂️' : ''}`;
    el.hidden = false;
  } catch {}
}

/* ---------------- Podpięcie pod istniejące funkcje ---------------- */

{
  const baseCompute = computeRoute;
  computeRoute = async function () {
    $('#route-wx').hidden = true;
    await baseCompute();
    if (state.route && state.route.mode !== 'transit') showDestWeather('#route-wx', new Date(Date.now() + state.route.duration * 1000), null);
  };
  const baseStart = startNav;
  startNav = function (sim) {
    baseStart(sim);
    if (!state.nav) return;
    if (!sim) saveActive();
    const r = state.route;
    const arr = r.mode === 'transit' && state.trip ? state.trip.end : new Date(Date.now() + r.duration * 1000);
    showDestWeather('#isl-wx', arr, r.mode === 'transit' ? state.trip : null);
    updateSpeed();
  };
  const baseStop = stopNav;
  stopNav = function () {
    clearActive();
    baseStop();
    $('#speed-box').hidden = true;
    renderNearby(true);
  };
  const baseHome = renderHome;
  renderHome = function () { baseHome(); renderNearby(); };
}

/* ---------------- Start ---------------- */

// dopiero gdy wczytane są wszystkie skrypty – inaczej wznowiona podróż otwierała stary ekran nawigacji
document.addEventListener('DOMContentLoaded', () => handleUrl().then((used) => { if (!used) checkResume(); }));

/* ---------------- Skład pociągu (pośrednik PKP PLK) ---------------- */

let plkProxy = store.get('plkProxy', '');
const compCache = new Map();
const localDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function wagonKind(w) {
  const t = [w.typeName, w.type, ...(w.services || [])].join(' ');
  const k = [];
  if (/\b1\s*\.?\s*kl|klas[ay]\s*1|pierwsz|1st/i.test(t)) k.push('c1');
  if (/sypial|kuszet|couchette|sleep/i.test(t)) k.push('sleep');
  if (/restaur|gastron|\bbar\b|wars/i.test(t)) k.push('rest');
  if (/rower|bike/i.test(t)) k.push('bike');
  if (/niepełnospr|wózk|wheelchair|\bPRM\b/i.test(t)) k.push('acc');
  return k;
}
const KIND_ICON = { rest: '🍴', bike: '🚲', acc: '♿', sleep: '🛏' };

async function fetchComposition(l) {
  const d = new Date(l.sched || l.start);
  const q = new URLSearchParams({
    number: l.line, name: l.lineName || '', date: localDate(d),
    from: l.from.name, to: l.to.name, time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
  });
  const key = q.toString();
  const c = compCache.get(key);
  if (c && Date.now() - c.t < 10 * 60000) return c.v;
  const p = (async () => {
    const r = await fetch(`${plkProxy.replace(/\/$/, '')}/composition?${q}`);
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || 'HTTP ' + r.status);
    return body;
  })();
  compCache.set(key, { t: Date.now(), v: p });
  p.catch(() => compCache.delete(key));
  return p;
}

// Utrudnienia PKP PLK (komunikacja zastępcza, zamknięcia torów, awarie…)
function disHtml(list, cap) {
  if (!list || !list.length) return '';
  return `<div class="plk-dis">${cap ? `<b>⚠ ${escapeHtml(cap)}</b>` : ''}${list.map((x) => `<div class="plk-dis-i">
    ${x.type ? `<b>${escapeHtml(x.type)}</b>` : ''}${x.from ? `<small>${escapeHtml(x.from)}${x.to && x.to !== x.from ? ' – ' + escapeHtml(x.to) : ''}</small>` : ''}
    ${x.message && x.message !== x.type ? `<p>${escapeHtml(x.message)}</p>` : ''}</div>`).join('')}</div>`;
}
const fmtPlkPlat = (p, t) => [p ? 'peron ' + p : '', t ? 'tor ' + t : ''].filter(Boolean).join(', ');

function compHtml(data) {
  const dis = disHtml(data.disruptions, 'Utrudnienia na trasie');
  return dis + compBody(data);
}
function compBody(data) {
  const c = data.composition;
  const plat = data.from && (data.from.platform || data.from.track)
    ? ` · ${data.from.platform ? 'peron ' + escapeHtml(data.from.platform) : ''}${data.from.track ? (data.from.platform ? ', ' : '') + 'tor ' + escapeHtml(data.from.track) : ''}` : '';
  if (!c || !c.wagons || !c.wagons.length) return `<div class="comp-h">Skład pociągu<small>PKP PLK nie podaje składu dla tego kursu${plat}</small></div>`;
  const wag = c.wagons.map((w, k) => {
    const kinds = wagonKind(w);
    return `<button class="wagon ${kinds.join(' ')}" data-k="${k}"><b>${escapeHtml(w.number || String(w.order))}</b><small>${kinds.includes('c1') ? '1 kl.' : kinds.includes('sleep') ? 'sypialny' : kinds.includes('rest') && !/2\s*\.?\s*kl/i.test(w.typeName || '') ? 'bar' : '2 kl.'}</small>${kinds.filter((x) => KIND_ICON[x]).map((x) => `<i>${KIND_ICON[x]}</i>`).join('')}</button>`;
  }).join('');
  // wagony jadące do różnych stacji (pociąg się dzieli)
  const groups = [];
  c.wagons.forEach((w) => {
    const dst = w.destination || '';
    const g = groups[groups.length - 1];
    if (g && g.dst === dst) g.w.push(w); else groups.push({ dst, w: [w] });
  });
  const split = groups.filter((g) => g.dst).length > 1
    ? groups.filter((g) => g.dst).map((g) => `<div class="comp-note">Wagony ${escapeHtml(g.w[0].number || g.w[0].order)}${g.w.length > 1 ? '–' + escapeHtml(g.w[g.w.length - 1].number || g.w[g.w.length - 1].order) : ''} → ${escapeHtml(g.dst)}</div>`).join('') : '';
  const changes = (data.changes || []).filter((x) => x && x.startStation).map((x) => `<div class="comp-note warn">Od stacji ${escapeHtml(x.startStation)} skład się zmienia</div>`).join('');
  const svc = c.services && c.services.length ? `<div class="muted small">${c.services.map(escapeHtml).join(' · ')}</div>` : '';
  return `<div class="comp-h">Skład pociągu<small>${c.wagons.length} wag.${plat} · wg PKP PLK</small></div>
    <div class="comp-strip"><span class="loco">🚆</span>${wag}</div>
    <div class="comp-hint">Kolejność wagonów od czoła składu. Dotknij wagonu, by zobaczyć szczegóły.</div>
    ${split}${changes}${svc}<div class="comp-detail" hidden></div>`;
}

function loadCompositions(it, root) {
  if (!plkProxy) return;
  root.querySelectorAll('.comp-box[data-leg]').forEach(async (box) => {
    const l = it.legs[+box.dataset.leg];
    if (!l) return;
    box.innerHTML = '<div class="comp-h">Skład pociągu<small><span class="spinner"></span> pobieram z PKP PLK…</small></div>';
    try {
      const data = await fetchComposition(l);
      if (!box.isConnected) return;
      box.innerHTML = compHtml(data);
      const c = data.composition;
      box.querySelectorAll('.wagon').forEach((b) => b.addEventListener('click', () => {
        const w = c.wagons[+b.dataset.k], det = box.querySelector('.comp-detail');
        const same = det.dataset.k === b.dataset.k && !det.hidden;
        box.querySelectorAll('.wagon').forEach((x) => x.classList.toggle('sel', x === b && !same));
        det.hidden = same; det.dataset.k = b.dataset.k;
        det.innerHTML = `<b>Wagon ${escapeHtml(w.number || w.order)}</b> · ${w.order}. od czoła${w.typeName ? ' · ' + escapeHtml(w.typeName) : ''}`
          + (w.destination ? `<br>Jedzie do: ${escapeHtml(w.destination)}` : '')
          + (w.services.length ? `<br>${w.services.map(escapeHtml).join(' · ')}` : '');
      }));
    } catch (e) {
      if (box.isConnected) box.innerHTML = `<div class="comp-h">Skład pociągu<small>${escapeHtml(e.message || 'brak danych')}</small></div>`;
    }
  });
}

/* ---------------- Perony i utrudnienia na tablicy odjazdów ---------------- */

const platCache = new Map();
function fetchPlatforms(station, date) {
  const key = station + '|' + date;
  const c = platCache.get(key);
  if (c && Date.now() - c.t < 15 * 60000) return c.v;
  const p = fetch(`${plkProxy.replace(/\/$/, '')}/platforms?${new URLSearchParams({ station, date })}`)
    .then(async (r) => { const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.error || 'HTTP ' + r.status); return b; });
  platCache.set(key, { t: Date.now(), v: p });
  p.catch(() => platCache.set(key, { t: Date.now() - 12 * 60000, v: p })); // błąd: ponów za ~3 min
  return p;
}
const plkHm = (d) => d.getHours() * 60 + d.getMinutes();
const plkMin = (t) => { const m = String(t || '').match(/(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };

// dopasowanie pociągu z tablicy (Transitous) do rozkładu PLK: po numerze, awaryjnie po godzinie
function plkMatch(x, data, arr) {
  const trains = (data && data.trains) || [];
  const nums = `${x.line} ${x.lineName} ${x.trip || ''}`.match(/\d{3,6}/g) || [];
  const t = plkHm(x.sched);
  const near = (tr) => { const m = plkMin(arr ? tr.arr || tr.dep : tr.dep || tr.arr); return m != null && Math.abs(((m - t + 1440 + 720) % 1440) - 720) <= 2; };
  let hit = trains.filter((tr) => tr.numbers.some((n) => nums.includes(n)));
  if (hit.length > 1) hit = hit.filter(near);
  if (!hit.length) { hit = trains.filter(near); if (hit.length !== 1) return null; }
  const tr = hit[0];
  return {
    platform: arr ? tr.arrPlatform || tr.depPlatform : tr.depPlatform || tr.arrPlatform,
    track: arr ? tr.arrTrack || tr.depTrack : tr.depTrack || tr.arrTrack,
    disruptions: tr.disruptions || [],
  };
}

// uzupełnia wiersze kolejowe tablicy o perony/tory i utrudnienia z PLK; zwraca true, gdy coś dodano
async function enrichBoard(stop, rows, arr) {
  if (!plkProxy || !stop || !isRailStop(stop) && !rows.some((x) => x.mode === 'rail')) return false;
  const rail = rows.filter((x) => x.mode === 'rail' && !x.plk);
  if (!rail.length) return false;
  const dates = [...new Set(rail.map((x) => localDate(x.sched)))].slice(0, 2);
  let changed = false;
  for (const date of dates) {
    let data;
    try { data = await fetchPlatforms(stop.name, date); } catch { continue; }
    if (date === localDate(new Date())) board.stationDis = data.disruptions || [];
    rail.filter((x) => localDate(x.sched) === date).forEach((x) => { x.plk = plkMatch(x, data, arr) || { none: true }; changed = true; });
  }
  return changed;
}

$('#set-plk').value = plkProxy;
$('#set-plk').addEventListener('change', (e) => {
  plkProxy = e.target.value.trim().replace(/\/$/, '');
  if (plkProxy && !/^https:\/\//.test(plkProxy)) plkProxy = 'https://' + plkProxy.replace(/^\w+:\/\//, '');
  e.target.value = plkProxy;
  store.set('plkProxy', plkProxy);
  compCache.clear();
});
$('#set-plk-test').addEventListener('click', async () => {
  $('#set-plk').dispatchEvent(new Event('change'));
  const st = $('#set-plk-status');
  if (!plkProxy) { st.textContent = 'Najpierw wklej adres pośrednika.'; return; }
  st.textContent = 'Sprawdzam…';
  try {
    const r = await fetch(plkProxy + '/health');
    const d = await r.json();
    st.textContent = d.ok ? '✓ Pośrednik działa i klucz PLK jest przyjęty.' : `✗ ${d.error || d.plk?.error || 'Pośrednik odpowiada, ale PLK odrzuca klucz.'}`;
  } catch { st.textContent = '✗ Brak połączenia z pośrednikiem – sprawdź adres.'; }
});
