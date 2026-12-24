'use strict';

/* =========================================================
   Tablica odjazdów: dworce, stacje metra, przystanki tramwajowe i autobusowe
   (Transitous / MOTIS: geocode, map/stops, stoptimes, trip)
   ========================================================= */

const BOARD_MODES = [
  ['all', 'Wszystko'], ['rail', 'Pociągi'], ['metro', 'Metro'], ['tram', 'Tramwaje'], ['bus', 'Autobusy'],
];
const board = { stationDis: [], stop: null, kind: 'dep', filter: 'all', rows: [], next: null, open: new Set(), timer: 0, req: 0, prev: null };

const isRailStop = (s) => (s.modes || []).some((m) => /RAIL|LONG_DISTANCE|HIGHSPEED|SUBURBAN/.test(m));
const modeIcons = (modes) => [...new Set((modes || []).map(modeKey))].filter((m) => m !== 'walk')
  .map((m) => `<span class="mode-dot" style="--c:${MODE_COLORS[m] || MODE_COLORS.bus}">${vehIcon(m)}</span>`).join('');

/* ---------------- Zapisane stacje ---------------- */

const savedBoards = () => store.get('boards', []);
const isSaved = (s) => savedBoards().some((b) => b.id === s.id);
function toggleSaved(s) {
  let list = savedBoards();
  if (list.some((b) => b.id === s.id)) list = list.filter((b) => b.id !== s.id);
  else list = [{ id: s.id, name: s.name, lat: s.lat, lon: s.lon, modes: s.modes || [], near: !!s.near }, ...list].slice(0, 8);
  store.set('boards', list);
  renderSavedBoards();
}
function renderSavedBoards() {
  const box = $('#home-saved-boards');
  const list = savedBoards();
  box.hidden = !list.length;
  box.innerHTML = '';
  list.forEach((s) => {
    const b = document.createElement('button');
    b.className = 'chip saved-board';
    b.innerHTML = `${modeIcons(s.modes).slice(0, 400) || vehIcon('bus')}<span></span>`;
    b.querySelector('span:last-child').textContent = s.name;
    b.addEventListener('click', () => openBoard(s));
    box.appendChild(b);
  });
}

/* ---------------- Wybór stacji ---------------- */

let stopsTimer = 0, stopsReq = 0;
function openStops() {
  board.prev = visibleSheet();
  showSheet('#sheet-stops');
  $('#stops-input').value = '';
  renderStopsDefault();
  setTimeout(() => $('#stops-input').focus(), 250);
}
function stopRow(s, sub) {
  const b = document.createElement('button');
  b.className = 'row-item stop-row';
  b.innerHTML = `<span class="ri-icon stop-ic">${modeIcons(s.modes) || vehIcon('bus')}</span><span class="ri-t"><b></b><small></small></span><span class="ri-d"></span>`;
  b.querySelector('b').textContent = s.name;
  b.querySelector('small').textContent = sub || '';
  b.querySelector('.ri-d').textContent = state.here && s.lat ? fmtDist(haversine(state.here, s)).s : '';
  b.addEventListener('click', () => openBoard(s));
  return b;
}
function stopsSection(title, items) {
  if (!items.length) return null;
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="group-title">${escapeHtml(title)}</div><div class="glass-card list"></div>`;
  items.forEach((x) => wrap.lastChild.appendChild(x));
  return wrap;
}
// przystanki w okolicy: zapamiętane, więc lista jest od razu, a świeża dociąga się w tle
const NEAR = Object.assign({ t: 0, lat: 0, lon: 0, stops: [] }, store.get('nearStops', {}));
let nearBusy = null;
const nearPos = () => state.here || lastPos;
const nearOk = (p) => p && NEAR.stops.length && haversine(NEAR, p) < 1500;
function loadNear(p) {
  return nearBusy || (nearBusy = (async () => {
    let L = await fetchNearbyStops(p, 2);
    if (L.length < 3) L = await fetchNearbyStops(p, 6);
    Object.assign(NEAR, { t: Date.now(), lat: p.lat, lon: p.lon, stops: L.slice(0, 80).map((s) => ({ stopId: s.stopId, parentId: s.parentId, name: s.name, lat: s.lat, lon: s.lon, modes: s.modes })) });
    store.set('nearStops', NEAR);
    return NEAR.stops;
  })().finally(() => { nearBusy = null; }));
}
function nearList() {
  const p = nearPos(), seen = new Set(), out = [];
  for (const s of NEAR.stops.map((x) => ({ ...x, dist: haversine(p, x) })).sort((a, b) => a.dist - b.dist)) {
    const rail = isRailStop(s), key = rail ? s.parentId || s.name : stopBase(s.name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: rail ? s.parentId || s.stopId : s.stopId, name: rail ? s.name : stopBase(s.name), lat: s.lat, lon: s.lon, modes: s.modes, near: !rail });
    if (out.length >= 10) break;
  }
  return out;
}
async function renderStopsDefault() {
  const box = $('#stops-list'), req = ++stopsReq, p = nearPos();
  let sig = '';
  const draw = (note) => {
    const L = nearOk(p) ? nearList() : [], k = note + L.map((s) => s.id).join();
    if (k === sig) return;
    sig = k; box.innerHTML = '';
    const saved = stopsSection('Zapisane', savedBoards().map((s) => stopRow(s, 'Zapisana stacja')));
    if (saved) box.appendChild(saved);
    const sec = stopsSection('W pobliżu', L.map((s) => stopRow(s, s.near ? 'Przystanek' : 'Stacja kolejowa')));
    if (sec) box.appendChild(sec);
    else if (note || !saved) { const e = document.createElement('div'); e.className = 'empty'; e.innerHTML = note || 'Brak przystanków w pobliżu.<br>Wpisz nazwę stacji.'; box.appendChild(e); }
  };
  if (!p) { draw('Wpisz nazwę stacji lub przystanku'); return; }
  const have = nearOk(p);
  draw(have ? '' : '<span class="spinner"></span>Szukam przystanków w pobliżu…');
  if (have && Date.now() - NEAR.t < 6 * 3600000 && haversine(NEAR, p) < 250) return;
  try { await loadNear(p); if (req === stopsReq) draw(''); }
  catch { if (req === stopsReq && !have) draw('Nie udało się pobrać przystanków w pobliżu'); }
}

// odjazdy z ostatnich 3 minut pokazujemy od razu i odświeżamy
const ST_CACHE = new Map(), ST_BUSY = new Map();
const stCached = (p) => { const c = ST_CACHE.get(String(p)); return c && Date.now() - c.t < 180000 ? c.d : null; };
function stFetch(p) {
  const k = String(p);
  if (!ST_BUSY.has(k)) ST_BUSY.set(k, (async () => {
    const r = await fetch(`${TR_API}stoptimes?${k}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    ST_CACHE.delete(k); ST_CACHE.set(k, { t: Date.now(), d });
    if (ST_CACHE.size > 12) ST_CACHE.delete(ST_CACHE.keys().next().value);
    return d;
  })().finally(() => ST_BUSY.delete(k)));
  return ST_BUSY.get(k);
}
function boardParams(s, arr) {
  const p = new URLSearchParams({ stopId: s.id, n: '40', arriveBy: String(arr), direction: 'LATER' });
  if (s.near) p.set('radius', '150'); // przystanek miejski: oba kierunki i sąsiednie słupki
  return p;
}
async function searchStops(q) {
  const req = ++stopsReq, box = $('#stops-list');
  box.innerHTML = '<div class="empty"><span class="spinner"></span>Szukam…</div>';
  try {
    const p = new URLSearchParams({ text: q, type: 'STOP', language: 'pl' });
    const c = state.here || (state.map ? { lat: state.map.getCenter().lat, lon: state.map.getCenter().lng } : null);
    if (c) p.set('place', `${c.lat.toFixed(4)},${c.lon.toFixed(4)}`);
    const list = await (await fetch(`${TR_API}geocode?${p}`)).json();
    if (req !== stopsReq) return;
    box.innerHTML = '';
    const items = (Array.isArray(list) ? list : []).filter((x) => x.type === 'STOP' && (!x.country || typeof CC === 'undefined' || !CC.cc || x.country.toLowerCase() === CC.cc)).slice(0, 15).map((x) => {
      const areas = x.areas || [];
      const city = (areas.find((a) => a.default) || areas[areas.length - 1] || {}).name || '';
      return stopRow({ id: x.id, name: x.name, lat: x.lat, lon: x.lon, modes: x.modes || [], near: !isRailStop(x) }, city);
    });
    const sec = stopsSection('Stacje i przystanki', items);
    if (sec) box.appendChild(sec);
    else box.innerHTML = '<div class="empty">Nic nie znaleziono.<br>Spróbuj innej nazwy.</div>';
  } catch { if (req === stopsReq) box.innerHTML = '<div class="empty">Nie udało się wyszukać. Sprawdź internet.</div>'; }
}
$('#stops-input').addEventListener('input', (e) => {
  clearTimeout(stopsTimer);
  const q = e.target.value.trim();
  stopsTimer = setTimeout(() => (q.length >= 2 ? searchStops(q) : renderStopsDefault()), 300);
});
$('#stops-close').addEventListener('click', () => showSheet(null));
$('#home-boards-btn').addEventListener('click', openStops);

/* ---------------- Tablica ---------------- */

function openBoard(s) {
  board.stop = s; board.stationDis = []; board.rows = []; board.next = null; board.open = new Set(); board.filter = 'all'; board.kind = 'dep';
  if (sheetOpen('#sheet-stops')) board.prev = '#sheet-stops';
  else if (!sheetOpen('#sheet-board')) board.prev = visibleSheet();
  $('#board-title').textContent = s.name;
  $('#board-sub').textContent = 'Wczytuję…';
  $('#board-star').classList.toggle('on', isSaved(s));
  setBoardKind(board.kind, false);
  showSheet('#sheet-board');
  $('#board-scroll').scrollTop = 0;
  if (s.lat && state.map) { setFollow(false); state.map.flyTo({ center: [s.lon, s.lat], zoom: 16, duration: 800 }); }
  loadBoard(false);
  clearInterval(board.timer);
  board.timer = setInterval(() => { if (!document.hidden && sheetOpen('#sheet-board')) loadBoard(false, true); }, 30000);
}

function setBoardKind(k, reload = true) {
  board.kind = k;
  document.querySelectorAll('#board-kind button').forEach((b) => b.classList.toggle('active', b.dataset.k === k));
  $('#board-kind .seg-thumb').style.transform = `translateX(${k === 'arr' ? 100 : 0}%)`;
  if (reload) { board.rows = []; board.next = null; board.open = new Set(); loadBoard(false); }
}
document.querySelectorAll('#board-kind button').forEach((b) => b.addEventListener('click', () => setBoardKind(b.dataset.k)));

function parseStopTime(st, arr) {
  const pl = st.place || {};
  const t = arr ? tdate(pl.arrival, pl.scheduledArrival) : tdate(pl.departure, pl.scheduledDeparture);
  const sched = arr ? tdate(pl.scheduledArrival, pl.arrival) : tdate(pl.scheduledDeparture, pl.departure);
  const mk = modeKey(st.mode);
  const sl = shortLine(st.routeShortName || st.displayName || st.tripShortName || '');
  return {
    tripId: st.tripId, mode: mk, line: sl.code, lineName: sl.name, color: legColor(st, mk),
    head: arr ? (st.tripFrom?.name || '') : headsignOf(st, ''),
    trip: st.tripShortName || '', stop: pl.name || '', track: pl.track || '', schedTrack: pl.scheduledTrack || '',
    time: t, sched: sched || t, rt: !!st.realTime, cancelled: !!(st.cancelled || st.tripCancelled || pl.cancelled),
    agency: st.agencyName || '',
  };
}

async function loadBoard(more, silent) {
  const s = board.stop;
  if (!s) return;
  const req = ++board.req;
  const arr = board.kind === 'arr';
  const p = boardParams(s, arr);
  if (more && board.next) p.set('pageCursor', board.next);
  const use = (d, silent) => {
    const now = Date.now();
    const rows = (d.stopTimes || []).map((x) => parseStopTime(x, arr)).filter((x) => x.time && x.time > now - 60000);
    // dane PLK z poprzedniego odświeżenia zostają przy wierszach (bez mrugania peronów)
    const prevPlk = new Map(board.rows.filter((x) => x.plk).map((x) => [x.tripId + '|' + x.sched.getTime(), x.plk]));
    rows.forEach((x) => { const p = prevPlk.get(x.tripId + '|' + x.sched.getTime()); if (p) x.plk = p; });
    if (more) {
      const seen = new Set(board.rows.map((x) => x.tripId + x.time));
      board.rows.push(...rows.filter((x) => !seen.has(x.tripId + x.time)));
    } else board.rows = rows;
    board.next = d.nextPageCursor || null;
    if (!s.lat && d.place) { s.lat = d.place.lat; s.lon = d.place.lon; }
    renderBoard(silent);
    // perony i utrudnienia z PKP PLK (gdy podany pośrednik) – dorysowujemy po chwili
    enrichBoard(s, board.rows, arr).then((ch) => { if (ch && req === board.req && board.stop === s) renderBoard(); }).catch(() => {});
  };
  const c = more || silent ? null : stCached(p);
  if (c) use(c, false);
  else if (!more && !silent) $('#board-list').innerHTML = '<div class="empty"><span class="spinner"></span>Wczytuję odjazdy…</div>';
  try {
    const d = await stFetch(p);
    if (req !== board.req || board.stop !== s) return;
    use(d, silent || !!c);
  } catch {
    if (req !== board.req || c) return;
    if (!silent) $('#board-list').innerHTML = '<div class="empty">Nie udało się pobrać odjazdów.<br><button class="btn secondary small" id="board-retry">Spróbuj ponownie</button></div>';
    $('#board-retry')?.addEventListener('click', () => loadBoard(false));
  }
}

function renderBoard(keepScroll) {
  const sc = $('#board-scroll').scrollTop;
  const arr = board.kind === 'arr';
  const present = new Set(board.rows.map((x) => x.mode));
  // filtry tylko dla rodzajów, które tu jeżdżą
  const chips = BOARD_MODES.filter(([k]) => k === 'all' || k === 'tram' || present.has(k)); // tramwaje zawsze pod ręką
  if (board.filter !== 'all' && board.filter !== 'tram' && !present.has(board.filter)) board.filter = 'all';
  $('#board-chips').hidden = false;
  $('#board-chips').innerHTML = chips.map(([k, n]) => `<button class="chip${board.filter === k ? ' active' : ''}" data-f="${k}">${k !== 'all' ? vehIcon(k) : ''}${n}</button>`).join('');
  $('#board-chips').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => { board.filter = b.dataset.f; renderBoard(); }));

  const rows = board.rows.filter((x) => board.filter === 'all' || x.mode === board.filter);
  const live = board.rows.some((x) => x.rt);
  $('#board-sub').textContent = `${arr ? 'Przyjazdy' : 'Odjazdy'}${live ? ' · na żywo' : ' · wg rozkładu'} · ${fmtClock(new Date())}`;
  const box = $('#board-list');
  if (!rows.length) {
    box.innerHTML = board.filter === 'tram' && !present.has('tram')
      ? '<div class="empty">Na tym przystanku nie jeżdżą tramwaje.<br>Tramwaje są m.in. w Warszawie, Poznaniu, Wrocławiu, Krakowie i Łodzi.</div>'
      : `<div class="empty">Brak ${arr ? 'przyjazdów' : 'odjazdów'} w najbliższym czasie.</div>`;
    return;
  }
  const many = new Set(rows.map((x) => x.stop)).size > 1;
  let day = '';
  const html = [];
  rows.forEach((x, i) => {
    const d = x.time.toDateString();
    if (d !== day && i > 0) html.push(`<div class="board-day">${x.time.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })}</div>`);
    day = d;
    const late = Math.round((x.time - x.sched) / 60000);
    const m = minsUntil(x.time);
    const trackChg = x.track && x.schedTrack && x.track !== x.schedTrack;
    const plkPl = !x.track && x.plk && !x.plk.none ? fmtPlkPlat(x.plk.platform, x.plk.track) : '';
    const plkDis = x.plk && x.plk.disruptions && x.plk.disruptions.length;
    const key = x.tripId + '|' + x.time.getTime();
    html.push(`<div class="board-row${x.cancelled ? ' cancelled' : ''}${board.open.has(key) ? ' open' : ''}" data-i="${i}" data-key="${escapeHtml(key)}">
      <button class="br-main">
        <span class="br-time"><b${late > 0 ? ` class="rt ${delayLevel(late)}"` : ''}>${fmtClock(x.time)}</b>${late > 0 ? `<s>${fmtClock(x.sched)}</s>` : ''}<small>${x.cancelled ? '' : m <= 0 ? 'teraz' : m < 60 ? `za ${m} min` : ''}</small></span>
        ${lineBadge(x)}
        <span class="br-t"><b>${arr ? 'z: ' : '→ '}${escapeHtml(x.head)}</b><small${plkPl || plkDis ? ' class="wrap"' : ''}>${[x.lineName, many ? x.stop : '', x.track ? fmtTrack(x.track, true) : plkPl ? plkPl[0].toUpperCase() + plkPl.slice(1) : ''].filter(Boolean).map(escapeHtml).join(' · ')}${trackChg ? ' <em class="warn">zmiana!</em>' : ''}${plkDis ? ' <em class="warn">⚠ utrudnienia</em>' : ''}</small></span>
        <span class="br-st">${x.cancelled ? '<span class="rt red">odwołany</span>' : late > 0 ? `<span class="rt ${delayLevel(late)}">+${late} min</span>` : x.rt ? '<span class="rt green">na czas</span>' : ''}</span>
      </button>
      <div class="br-more"${board.open.has(key) ? '' : ' hidden'}></div>
    </div>`);
  });
  if (board.next) html.push('<button class="btn secondary more" id="board-more">Pokaż późniejsze</button>');
  if (board.stationDis && board.stationDis.length && board.filter !== 'tram') html.unshift(disHtml(board.stationDis, 'Utrudnienia na stacji'));
  box.innerHTML = html.join('');
  box.querySelectorAll('.board-row').forEach((el) => {
    const x = rows[+el.dataset.i];
    el.querySelector('.br-main').addEventListener('click', () => toggleRow(el, x));
    if (board.open.has(el.dataset.key)) loadRowStops(el, x);
  });
  $('#board-more')?.addEventListener('click', (e) => { e.target.disabled = true; e.target.textContent = 'Wczytuję…'; loadBoard(true); });
  if (keepScroll !== false) $('#board-scroll').scrollTop = sc;
}

const tripCache = new Map();
async function fetchTrip(tripId) {
  const c = tripCache.get(tripId);
  if (c && Date.now() - c.t < 60000) return c.p;
  const p = fetch(`${TR_API}trip?${new URLSearchParams({ tripId })}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));
  tripCache.set(tripId, { t: Date.now(), p });
  p.catch(() => tripCache.delete(tripId));
  return p;
}
function toggleRow(el, x) {
  const key = el.dataset.key, more = el.querySelector('.br-more');
  if (board.open.has(key)) { board.open.delete(key); more.hidden = true; el.classList.remove('open'); return; }
  board.open.add(key);
  el.classList.add('open');
  more.hidden = false;
  loadRowStops(el, x);
}
async function loadRowStops(el, x) {
  const more = el.querySelector('.br-more');
  if (!more.innerHTML) more.innerHTML = '<div class="muted small"><span class="spinner"></span> Wczytuję przystanki…</div>';
  try {
    const d = await fetchTrip(x.tripId);
    const leg = (d.legs || []).find((l) => l.tripId === x.tripId) || (d.legs || [])[0];
    if (!leg) throw new Error('brak');
    const pts = [leg.from, ...(leg.intermediateStops || []), leg.to].filter(Boolean);
    const arr = board.kind === 'arr';
    let k = pts.findIndex((p) => p.name === x.stop);
    if (k < 0) k = pts.findIndex((p) => stopBase(p.name) === stopBase(x.stop));
    const part = k < 0 ? pts : arr ? pts.slice(0, k + 1) : pts.slice(k);
    const now = Date.now();
    const list = part.map((p, i) => {
      const here = (arr && i === part.length - 1) || (!arr && i === 0);
      const dep = here ? !arr : i === 0; // przy „naszej” stacji czas odjazdu/przyjazdu jak na tablicy
      const t = dep ? tdate(p.departure, p.arrival) : tdate(p.arrival, p.departure);
      const sch = dep ? tdate(p.scheduledDeparture, p.scheduledArrival, t) : tdate(p.scheduledArrival, p.scheduledDeparture, t);
      const late = t && sch ? Math.round((t - sch) / 60000) : 0;
      return `<div class="bs-row${here ? ' here' : ''}${t && t < now - 60000 ? ' passed' : ''}"><i></i><span class="bs-time${late > 0 ? ' rt ' + delayLevel(late) : ''}">${t ? fmtClock(t) : ''}</span><span class="bs-name">${escapeHtml(p.name)}</span>${p.track ? `<small>${escapeHtml(fmtTrack(p.track))}</small>` : ''}</div>`;
    }).join('');
    const legLike = { mode: x.mode, line: x.line, agency: x.agency, cancelled: x.cancelled, sched: x.sched, from: { name: arr ? pts[0].name : x.stop }, to: { name: arr ? x.stop : pts[pts.length - 1].name } };
    more.innerHTML = `${x.plk ? disHtml(x.plk.disruptions, 'Utrudnienia dla tego pociągu') : ''}<div class="bs-list" style="--c:${x.color}">${list}</div>
      <div class="br-actions">
        ${x.mode === 'rail' && x.time - Date.now() < 20 * 60000 ? trnBtn(x.tripId, 'btn secondary small') : ''}
        ${x.mode === 'rail' && !arr ? ticketLinks(legLike) : ''}
      </div>`;
  } catch { more.innerHTML = `${x.plk ? disHtml(x.plk.disruptions, 'Utrudnienia dla tego pociągu') : ''}<div class="muted small">Nie udało się pobrać przebiegu kursu</div>`; }
}

$('#board-back').addEventListener('click', () => {
  clearInterval(board.timer);
  showSheet(board.prev && board.prev !== '#sheet-board' ? board.prev : null);
  if (board.prev === '#sheet-stops') renderStopsDefault();
});
$('#board-star').addEventListener('click', () => {
  if (!board.stop) return;
  toggleSaved(board.stop);
  const on = isSaved(board.stop);
  $('#board-star').classList.toggle('on', on);
  toast(on ? 'Zapisano – stacja będzie na ekranie głównym' : 'Usunięto z zapisanych', 1800);
});
$('#board-map').addEventListener('click', () => {
  const s = board.stop;
  if (s && s.lat && state.map) { setFollow(false); state.map.flyTo({ center: [s.lon, s.lat], zoom: 17, duration: 800 }); }
});
$('#board-go').addEventListener('click', () => {
  const s = board.stop;
  if (!s || !s.lat) return;
  clearInterval(board.timer);
  selectDest({ name: s.name, sub: 'Przystanek', lat: s.lat, lon: s.lon }, true);
});

renderSavedBoards();
