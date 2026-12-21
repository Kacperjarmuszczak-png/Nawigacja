'use strict';
/* Dworce: ekran dworca w stylu szklanych kart – perony z torami, odjazdy i przyjazdy z numerami pociągów,
   wyszukiwanie „Dokąd jedziesz?”, wybór godziny i prowadzenie na peron (widok peronu albo trasa na dworzec).
   Perony i tory: Transitous (rozkład PKP PLK, „3 t. 5”), awaryjnie pośrednik PKP PLK. */

const DW = { stop: null, kind: 'dep', at: null, rows: [], q: '', via: new Map(), sel: '', more: new Set(), open: false, req: 0, pick: false, timer: 0, viaBusy: false };
const dwE = (x) => escapeHtml(String(x ?? ''));
const dwNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/\bgl\.?\b/g, 'glowny').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const dwPl = (n, one, few, many) => `${n} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;
const DW_SVC = /^(?:Ex|Px?|P)\d+$/i; // oznaczenia ofertowe PKP IC (Ex04, P42) – nie są nazwą pociągu

// „IC 35122/3 Nida (P42)” -> { cat: 'IC', num: '35122', name: 'Nida' }
function dwTrain(st) {
  const raw = String(st.routeShortName || st.displayName || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const num = (String(st.tripShortName || '').match(/\d{1,6}/) || raw.match(/\d{2,6}/) || [''])[0];
  const w = raw.split(' ');
  const cat = w[0] && !/^\d/.test(w[0]) ? w[0] : '';
  const rest = raw.replace(cat, '').replace(/^[\s\d\/-]+/, '').trim();
  const name = DW_SVC.test(rest) ? '' : rest.replace(/\s+(?:Ex|Px?)\d+$/i, '');
  return { cat, num, name };
}
function dwPlat(x) {
  const m = String(x.track || '').match(/^\s*(\w+)\s*t\.\s*(\w+)/);
  if (m) return { p: m[1], t: m[2] };
  if (x.track) return { p: '', t: String(x.track) };
  if (x.plk && !x.plk.none && (x.plk.platform || x.plk.track)) return { p: x.plk.platform || '', t: x.plk.track || '' };
  return { p: '', t: '' };
}
const dwKey = (x) => x.tripId + '|' + x.sched.getTime();
const dwLabel = (x) => [x.tr.cat, x.tr.num].filter(Boolean).join(' ');
const dwGoTxt = (pl) => pl.p && pl.t ? `peron ${pl.p}, tor ${pl.t}` : pl.p ? `peron ${pl.p}` : pl.t ? `tor ${pl.t}` : '';

/* ---------------- Dane ---------------- */

async function dwLoad(silent) {
  const s = DW.stop; if (!s) return;
  const req = ++DW.req, arr = DW.kind === 'arr';
  const p = new URLSearchParams({ stopId: s.id, n: '60', arriveBy: String(arr), direction: 'LATER' });
  if (DW.at) p.set('time', DW.at.toISOString());
  if (!silent) { DW.rows = []; dwRender(); }
  try {
    const r = await fetch(`${TR_API}stoptimes?${p}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (req !== DW.req || DW.stop !== s) return;
    const from = DW.at ? DW.at.getTime() - 60000 : Date.now() - 60000;
    const prev = new Map(DW.rows.filter((x) => x.plk).map((x) => [dwKey(x), x.plk]));
    const seen = new Map();
    (d.stopTimes || []).forEach((st) => {
      const x = parseStopTime(st, arr);
      if (!x.time || x.time < from) return;
      x.tr = dwTrain(st);
      x.plk = prev.get(dwKey(x));
      // ten sam pociąg od dwóch przewoźników (np. EC/IC 131) – zostaje wersja z peronem
      const k = Math.round(x.sched / 60000) + '|' + (x.tr.num || x.tripId);
      const o = seen.get(k);
      if (!o || (!o.track && x.track) || (!o.rt && x.rt && !!o.track === !!x.track)) seen.set(k, x);
    });
    DW.rows = [...seen.values()].sort((a, b) => a.time - b.time);
    DW.err = '';
    if (!s.lat && d.place) { s.lat = d.place.lat; s.lon = d.place.lon; }
    dwRender();
    dwPlk(s, req).catch(() => {});
    if (DW.q) dwVia();
  } catch {
    if (req !== DW.req) return;
    DW.err = 'Nie udało się pobrać odjazdów. Sprawdź internet.';
    if (!silent) dwRender();
  }
}

// perony z pośrednika PKP PLK dla pociągów, przy których Transitous ich nie podał
async function dwPlk(s, req) {
  if (!plkProxy) return;
  const miss = DW.rows.filter((x) => !x.track && !x.plk);
  if (!miss.length) return;
  for (const date of [...new Set(miss.map((x) => localDate(x.sched)))].slice(0, 2)) {
    let data; try { data = await fetchPlatforms(s.name, date); } catch { continue; }
    if (req !== DW.req) return;
    miss.filter((x) => localDate(x.sched) === date).forEach((x) => { x.plk = plkMatch(x, data, DW.kind === 'arr') || { none: true }; });
  }
  dwRender();
}

// „Dokąd jedziesz?” – poza kierunkiem sprawdzamy też stacje po drodze (przebieg kursu, z pamięci podręcznej)
function dwStops(x, d) {
  const leg = (d.legs || []).find((l) => l.tripId === x.tripId) || (d.legs || [])[0];
  if (!leg) return [];
  const pts = [leg.from, ...(leg.intermediateStops || []), leg.to].filter(Boolean);
  let k = pts.findIndex((p) => p.name === x.stop);
  if (k < 0) k = pts.findIndex((p) => stopBase(p.name) === stopBase(x.stop));
  return k < 0 ? pts : DW.kind === 'arr' ? pts.slice(0, k) : pts.slice(k + 1);
}
async function dwVia() {
  if (DW.viaBusy) return;
  DW.viaBusy = true;
  try {
    for (;;) {
      const todo = DW.rows.filter((x) => !DW.via.has(x.tripId)).slice(0, 3);
      if (!todo.length || !DW.q || !DW.open || DW.rows.indexOf(todo[0]) > 40) break;
      await Promise.all(todo.map(async (x) => {
        try { DW.via.set(x.tripId, dwStops(x, await fetchTrip(x.tripId)).map((p) => p.name)); } catch { DW.via.set(x.tripId, []); }
      }));
      dwRender();
    }
  } finally { DW.viaBusy = false; dwRender(); }
}
function dwMatch(x) {
  if (!DW.q) return { ok: true };
  const q = dwNorm(DW.q);
  if (dwNorm(x.head).includes(q) || dwNorm(dwLabel(x) + ' ' + x.tr.name).includes(q)) return { ok: true };
  const via = DW.via.get(x.tripId);
  if (!via) return { ok: false, wait: true };
  const hit = via.find((n) => dwNorm(n).includes(q));
  return hit ? { ok: true, via: hit } : { ok: false };
}

/* ---------------- Widok ---------------- */

function dwRowHtml(x, m) {
  const pl = dwPlat(x), key = dwKey(x), sel = DW.sel === key, arr = DW.kind === 'arr';
  const late = Math.round((x.time - x.sched) / 60000);
  const chg = x.track && x.schedTrack && x.track !== x.schedTrack;
  const st = x.cancelled ? '<em class="dw-bad">odwołany</em>' : late > 0 ? `<em class="dw-${late > 5 ? 'bad' : 'warn'}">+${late} min</em>` : x.rt ? '<em class="dw-ok">na czas</em>' : '<em class="dw-plan">wg rozkładu</em>';
  const mins = minsUntil(x.time);
  return `<button class="dw-row${sel ? ' on' : ''}${x.cancelled ? ' cx' : ''}" data-k="${dwE(key)}" aria-pressed="${sel}">
    <span class="dw-tb${sel ? ' on' : ''}" aria-label="tor ${dwE(pl.t || 'nieznany')}">${dwE(pl.t || '?')}</span>
    <span class="dw-t"><b>${arr ? 'z: ' : ''}${dwE(x.head)}</b><small><span class="dw-no">${dwE(dwLabel(x))}</span>${x.tr.name ? ' ' + dwE(x.tr.name) : ''}${m.via ? ` · przez ${dwE(tfBase(m.via))}` : ''}${chg ? ' · <em class="dw-warn">zmiana toru!</em>' : ''}</small></span>
    <span class="dw-h"><b${late > 0 ? ` class="dw-${late > 5 ? 'bad' : 'warn'}"` : ''}>${fmtClock(x.time)}</b><small>${!DW.at && mins >= 0 && mins < 60 && !x.cancelled ? (mins <= 0 ? 'teraz' : `za ${mins} min`) + ' · ' : ''}${st}</small></span>
  </button>${sel ? `<div class="dw-det" data-k="${dwE(key)}"></div>` : ''}`;
}

function dwRender() {
  const o = $('#dw'); if (!o || !DW.stop) return;
  const arr = DW.kind === 'arr';
  // nagłówek: liczba peronów i torów z rozkładu tego dworca
  const ps = new Set(), ts = new Set();
  DW.rows.forEach((x) => { const pl = dwPlat(x); if (pl.p) ps.add(pl.p); if (pl.t) ts.add(pl.t); });
  o.querySelector('.dw-meta').textContent = ['Dworzec', ps.size ? dwPl(ps.size, 'peron', 'perony', 'peronów') : '', ts.size ? dwPl(ts.size, 'tor', 'tory', 'torów') : '', fmtClock(new Date())].filter(Boolean).join(' · ');
  o.querySelector('.dw-name').textContent = DW.stop.name;
  const inp = o.querySelector('.dw-q input');
  inp.placeholder = arr ? 'Skąd przyjeżdża?' : 'Dokąd jedziesz?';
  inp.setAttribute('aria-label', inp.placeholder);
  o.querySelectorAll('.dw-kind button').forEach((b) => { const on = b.dataset.k === DW.kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  o.querySelector('.dw-when b').textContent = DW.at ? `od ${fmtClock(DW.at)}` : 'Teraz';
  o.querySelector('.dw-now').hidden = !DW.at;

  const box = o.querySelector('.dw-list');
  const sc = box.scrollTop;
  let html = '';
  if (DW.err) html = `<div class="dw-empty">${dwE(DW.err)}<br><button class="dw-chip" data-dw="retry">Spróbuj ponownie</button></div>`;
  else if (!DW.rows.length) html = `<div class="dw-empty"><span class="spinner"></span>Wczytuję ${arr ? 'przyjazdy' : 'odjazdy'}…</div>`;
  else {
    const groups = new Map(); let wait = 0, hits = 0;
    DW.rows.forEach((x) => {
      const m = dwMatch(x);
      if (m.wait) wait++;
      if (!m.ok) return;
      hits++;
      const p = dwPlat(x).p || '';
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push([x, m]);
    });
    const keys = [...groups.keys()].sort((a, b) => (a === '') - (b === '') || (parseInt(a, 10) || 99) - (parseInt(b, 10) || 99) || a.localeCompare(b));
    keys.forEach((p) => {
      const list = groups.get(p);
      const hi = list.some(([x]) => dwKey(x) === DW.sel);
      const tracks = [...new Set(list.map(([x]) => dwPlat(x).t).filter(Boolean))].sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));
      const open = DW.more.has(p) || !!DW.q;
      const selIdx = list.findIndex(([x]) => dwKey(x) === DW.sel);
      const lim = open ? list.length : Math.max(3, selIdx + 1);
      html += `<section class="dw-card${hi ? ' on' : ''}"><div class="dw-ch"><b>${p ? 'Peron ' + dwE(p) : 'Peron jeszcze nieznany'}</b>${tracks.length ? `<small>${tracks.length > 1 ? 'tory' : 'tor'} ${tracks.map(dwE).join(' · ')}</small>` : ''}</div>`
        + list.slice(0, lim).map(([x, m]) => dwRowHtml(x, m)).join('')
        + (list.length > lim ? `<button class="dw-more" data-p="${dwE(p)}">Pokaż jeszcze ${list.length - lim}</button>` : '')
        + '</section>';
    });
    if (DW.q && wait && DW.viaBusy) html += `<div class="dw-empty small"><span class="spinner"></span>Sprawdzam, które pociągi jadą przez „${dwE(DW.q)}”…</div>`;
    else if (DW.q && !hits) html = `<div class="dw-empty">Brak ${arr ? 'przyjazdów z' : 'pociągów do'} „${dwE(DW.q)}” w najbliższym czasie.<br><button class="dw-chip" data-dw="later">Później</button></div>`;
    html += `<div class="dw-src">Perony, tory i godziny wg rozkładu PKP PLK (Transitous)${DW.rows.some((x) => x.rt) ? ', opóźnienia na żywo' : ''}.</div>`;
  }
  box.innerHTML = html;
  box.scrollTop = sc;
  dwGoBtn();
  if (DW.sel) dwDetail();
}

function dwSelRow() { return DW.rows.find((x) => dwKey(x) === DW.sel) || null; }
function dwFar() { const s = DW.stop; if (!state.here) return true; return !!s.lat && haversine(state.here, s) > 700; }
function dwGoBtn() {
  const b = $('#dw .dw-go'), x = dwSelRow();
  b.hidden = !x || DW.kind === 'arr';
  $('#dw').classList.toggle('has-go', !b.hidden);
  if (!x) return;
  const g = dwGoTxt(dwPlat(x));
  b.textContent = dwFar() ? `Prowadź na dworzec${g ? ' · ' + g : ''}` : g ? `Prowadź na ${g}` : 'Prowadź na peron';
}

async function dwDetail() {
  const x = dwSelRow(), el = $(`#dw .dw-det[data-k="${CSS.escape(DW.sel)}"]`);
  if (!x || !el) return;
  const leg = dwLeg(x);
  const btns = `<div class="dw-acts">${DW.kind === 'dep' ? '<button class="dw-chip" data-dw="pv">Widok peronu i wagon</button>' : ''}${DW.kind === 'dep' ? ticketLinks(leg) : ''}</div>`;
  el.innerHTML = `<div class="dw-stops muted small"><span class="spinner"></span> Wczytuję przebieg…</div>${btns}`;
  try {
    const pts = dwStops(x, await fetchTrip(x.tripId));
    if (DW.sel !== dwKey(x) || !el.isConnected) return;
    const show = pts.length > 6 ? [...pts.slice(0, 4), null, pts[pts.length - 1]] : pts;
    el.querySelector('.dw-stops').innerHTML = show.length ? `<span class="dw-sl">${DW.kind === 'arr' ? 'Skąd jedzie' : 'Zatrzymuje się'}:</span> ` + show.map((p) => p ? `${dwE(tfBase(p.name))}${(DW.kind === 'arr' ? p.departure : p.arrival) ? ' <i>' + fmtClock(new Date(DW.kind === 'arr' ? p.departure : p.arrival)) + '</i>' : ''}` : '…').join(' · ') : '';
  } catch { const s = el.querySelector('.dw-stops'); if (s) s.textContent = ''; }
}

// pociąg z ekranu dworca jako odcinek podróży – dla widoku peronu, składu i biletów
function dwLeg(x) {
  return {
    mode: 'rail', line: x.line, lineName: x.lineName, agency: x.agency, tripId: x.tripId, cancelled: x.cancelled,
    start: x.time, sched: x.sched, track: x.track || (dwPlat(x).p ? `${dwPlat(x).p} t. ${dwPlat(x).t}` : dwPlat(x).t),
    headsign: x.head, from: { name: DW.stop.name, lat: DW.stop.lat, lon: DW.stop.lon }, to: { name: x.head },
  };
}

function dwGo() {
  const x = dwSelRow(); if (!x) return;
  const g = dwGoTxt(dwPlat(x)), s = DW.stop;
  if (dwFar() && s.lat) {
    dwClose();
    selectDest({ name: s.name, sub: g ? `Dworzec · ${dwLabel(x)} · ${g}` : 'Dworzec', lat: s.lat, lon: s.lon }, true);
    toast(`Trasa na dworzec. ${dwLabel(x)} odjeżdża o ${fmtClock(x.time)}${g ? ' z: ' + g : ''}`, 3500);
    return;
  }
  pvOpen(dwLeg(x));
}

/* ---------------- Otwieranie ---------------- */

function dwBuild() {
  const o = document.createElement('div');
  o.id = 'dw'; o.hidden = true;
  o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', 'Dworzec');
  o.innerHTML = `<header class="dw-hd">
      <div class="dw-r1"><span class="dw-meta"></span><button class="dw-x" data-dw="close" aria-label="Zamknij"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <h2 class="dw-name"></h2>
      <label class="dw-q"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input type="search" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><button class="dw-clr" data-dw="clr" aria-label="Wyczyść" hidden>✕</button></label>
      <div class="dw-bar"><div class="dw-kind"><button data-k="dep">Odjazdy</button><button data-k="arr">Przyjazdy</button></div><span class="dw-sp"></span>
        <button class="dw-now" data-dw="now" aria-label="Wróć do teraz" hidden>✕</button>
        <label class="dw-when"><b>Teraz</b> ▾<input type="time" aria-label="Godzina odjazdu"></label></div>
    </header>
    <div class="dw-list"></div>
    <button class="dw-go" data-dw="go" hidden></button>`;
  document.body.appendChild(o);
  const inp = o.querySelector('.dw-q input'), clr = o.querySelector('.dw-clr');
  inp.addEventListener('input', () => {
    DW.q = inp.value.trim(); clr.hidden = !inp.value;
    if (DW.sel && !dwMatch(dwSelRow() || { head: '', tr: {} }).ok) DW.sel = '';
    dwRender(); if (DW.q.length >= 2) dwVia();
  });
  const tm = o.querySelector('.dw-when input');
  o.querySelector('.dw-when').addEventListener('click', () => { try { tm.showPicker && tm.showPicker(); } catch {} });
  tm.addEventListener('change', () => {
    const m = tm.value.match(/^(\d{1,2}):(\d{2})/); if (!m) return;
    const d = new Date(); d.setHours(+m[1], +m[2], 0, 0);
    if (d < Date.now() - 30 * 60000) d.setDate(d.getDate() + 1); // wcześniejsza godzina = jutro
    DW.at = d; DW.sel = ''; DW.more.clear(); dwLoad();
  });
  o.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.dw;
    if (a === 'close') return dwClose();
    if (a === 'go') return dwGo();
    if (a === 'pv') { const x = dwSelRow(); if (x) pvOpen(dwLeg(x)); return; }
    if (a === 'retry') return dwLoad();
    if (a === 'clr') { inp.value = ''; DW.q = ''; clr.hidden = true; dwRender(); return; }
    if (a === 'now') { DW.at = null; tm.value = ''; DW.sel = ''; dwLoad(); return; }
    if (a === 'later') { const l = DW.rows[DW.rows.length - 1]; DW.at = new Date((l ? l.time.getTime() : Date.now()) + 60000); dwLoad(); return; }
    if (b.dataset.k && b.closest('.dw-kind')) { if (DW.kind !== b.dataset.k) { DW.kind = b.dataset.k; DW.sel = ''; DW.more.clear(); DW.via.clear(); dwLoad(); } return; }
    if (b.classList.contains('dw-more')) { DW.more.add(b.dataset.p); dwRender(); return; }
    if (b.classList.contains('dw-row')) {
      DW.sel = DW.sel === b.dataset.k ? '' : b.dataset.k;
      try { navigator.vibrate && navigator.vibrate(10); } catch {}
      dwRender();
      const r = o.querySelector('.dw-row.on'); r && r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && DW.open && !PV.open && !($('#pv') && !$('#pv').hidden)) dwClose(); });
  return o;
}

function dwOpen(s) {
  const o = $('#dw') || dwBuild();
  if (!DW.stop || DW.stop.id !== s.id) { DW.sel = ''; DW.q = ''; DW.at = null; DW.kind = 'dep'; DW.via.clear(); DW.more.clear(); o.querySelector('.dw-q input').value = ''; o.querySelector('.dw-clr').hidden = true; o.querySelector('.dw-when input').value = ''; }
  DW.stop = s; DW.open = true; DW.rows = []; DW.err = '';
  o.hidden = false; o.classList.remove('out');
  o.querySelector('.dw-list').scrollTop = 0;
  dwLoad();
  clearInterval(DW.timer);
  DW.timer = setInterval(() => { if (DW.open && !document.hidden) dwLoad(true); }, 30000);
  setTimeout(() => { const x = o.querySelector('.dw-x'); x && x.focus({ preventScroll: true }); }, 50);
}
function dwClose() {
  const o = $('#dw'); if (!o || o.hidden) return;
  DW.open = false; clearInterval(DW.timer);
  pvClose();
  o.classList.add('out');
  setTimeout(() => { if (!DW.open) { o.hidden = true; o.classList.remove('out'); } }, 220);
}

/* ---------------- Wejścia: ekran główny, wyspa, tablica odjazdów ---------------- */

const DW_STOPS_T = [$('#sheet-stops .route-titles h2').textContent, $('#sheet-stops .route-titles p').textContent];
function dwPick() {
  openStops();
  DW.pick = true;
  $('#sheet-stops .route-titles h2').textContent = 'Dworce';
  $('#sheet-stops .route-titles p').textContent = 'Wybierz dworzec – pokażę perony, tory i odjazdy';
  $('#stops-input').placeholder = 'Np. Warszawa Centralna, Kraków Główny';
}
$('#home-boards-btn').addEventListener('click', () => {
  DW.pick = false;
  $('#sheet-stops .route-titles h2').textContent = DW_STOPS_T[0];
  $('#sheet-stops .route-titles p').textContent = DW_STOPS_T[1];
  $('#stops-input').placeholder = 'Np. Warszawa Centralna, Centrum, Rondo ONZ';
}, true);
$('#home-dw-btn').addEventListener('click', dwPick);

// w trybie „Dworce” stacja kolejowa otwiera ekran dworca zamiast zwykłej tablicy
const dwBaseBoard = openBoard;
openBoard = function (s) {
  if (DW.pick && s && (isRailStop(s) || !(s.modes || []).length)) return dwOpen(s);
  const r = dwBaseBoard.apply(this, arguments);
  const b = $('#board-dw'); if (b) b.hidden = !isRailStop(s);
  return r;
};
(() => {
  const b = document.createElement('button');
  b.id = 'board-dw'; b.className = 'dw-link'; b.hidden = true;
  b.innerHTML = '<span>Widok dworca</span><small>perony, tory, wybór pociągu</small><span class="chev">›</span>';
  b.addEventListener('click', () => board.stop && dwOpen(board.stop));
  $('#board-kind').before(b);
})();

const dwBaseIsland = renderIsland;
renderIsland = function () {
  const r = dwBaseIsland.apply(this, arguments);
  const box = $('#ti-chips'), at = box.querySelector('.ti-chip.board');
  const c = islandChip('Dworce', '<svg viewBox="0 0 24 24"><path d="M4 19V9l8-5 8 5v10"/><path d="M8 19v-6h8v6M4 19h16"/></svg>', 'tool dw', dwPick);
  at ? at.after(c) : box.appendChild(c);
  return r;
};
if (document.body.classList.contains('home-mini')) renderIsland();

const dwBaseStop = stopTracking;
stopTracking = function (...a) { dwClose(); return dwBaseStop.apply(this, a); };
