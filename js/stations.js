'use strict';
/* Dworce: ekran dworca – schemat torów i peronów w rzeczywistej kolejności i szuflada z odjazdami; perony z torami, odjazdy i przyjazdy z numerami pociągów,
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
    dwFetchOsm(s);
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

/* ---------------- Układ dworca: rzeczywista kolejność torów i peronów ---------------- */
// 1) OpenStreetMap (Overpass): położenie peronów (ref) i torów (railway:track_ref) – kolejność w poprzek stacji
// 2) awaryjnie z rozkładu na żywo: który tor jest przy którym peronie („3 t. 5”), tory po obu stronach peronu

const dwRef = (v) => (String(v || '').match(/\d+[a-z]?/i) || [''])[0].toLowerCase();
const dwNum = (a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || String(a).localeCompare(String(b));
const DW_OSM = new Map();

function dwOsmLayout(d, s) {
  const k = Math.cos(s.lat * Math.PI / 180) * 111320;
  const xy = (p) => [(p.lon - s.lon) * k, (p.lat - s.lat) * 111320];
  const ptsOf = (e) => (e.geometry || (e.members || []).flatMap((m) => m.geometry || [])).filter((p) => p && p.lat != null).map(xy);
  const els = d.elements || [];
  // kierunek torów: suma odcinków szyn blisko stacji (ze zgodnym zwrotem)
  let dx = 0, dy = 0;
  els.filter((e) => e.tags && e.tags.railway === 'rail').forEach((e) => {
    const p = ptsOf(e);
    for (let i = 1; i < p.length; i++) {
      if (Math.hypot(p[i][0], p[i][1]) > 250) continue;
      let vx = p[i][0] - p[i - 1][0], vy = p[i][1] - p[i - 1][1];
      if (vx * dx + vy * dy < 0) { vx = -vx; vy = -vy; }
      dx += vx; dy += vy;
    }
  });
  const L = Math.hypot(dx, dy); if (!L) return null;
  const nx = -dy / L, ny = dx / L;
  const proj = (p, r) => { const q = p.filter((a) => Math.hypot(a[0], a[1]) < r); return q.length ? q.reduce((t, a) => t + a[0] * nx + a[1] * ny, 0) / q.length : null; };
  const plat = new Map(), trk = new Map();
  const add = (m, ref, v) => { if (!ref || v == null) return; if (!m.has(ref)) m.set(ref, []); m.get(ref).push(v); };
  els.forEach((e) => {
    const t = e.tags || {}, p = ptsOf(e);
    if (t.railway === 'platform') add(plat, dwRef(t.ref || t['railway:platform_ref'] || t.local_ref), proj(p, 350));
    else if (t.railway === 'rail') add(trk, dwRef(t['railway:track_ref']), proj(p, 180));
    else if (t.railway === 'platform_edge') add(trk, dwRef(t.ref || t['railway:track_ref']), proj(p, 350));
  });
  // tylko położenia (m w poprzek stacji) – o kolejności decyduje dwLayout po sprawdzeniu z rozkładem
  const med = (a) => { a = [...a].sort((x, y) => x - y); return a[a.length >> 1]; };
  const pos = (m) => Object.fromEntries([...m].map(([ref, v]) => [ref, med(v)]));
  return { p: pos(plat), t: pos(trk) };
}

async function dwFetchOsm(s) {
  if (!s.lat || DW_OSM.has(s.id)) return;
  const saved = store.get('dwLay2:' + s.id, null);
  if (saved && Date.now() - saved.t < 30 * 864e5) { DW_OSM.set(s.id, saved.v); return; }
  DW_OSM.set(s.id, null);
  const d = 320 / 111320, dl = d / Math.cos(s.lat * Math.PI / 180);
  const bb = `${(s.lat - d).toFixed(5)},${(s.lon - dl).toFixed(5)},${(s.lat + d).toFixed(5)},${(s.lon + dl).toFixed(5)}`;
  const q = `[out:json][timeout:20];(way["railway"="platform"](${bb});relation["railway"="platform"](${bb});way["railway"="platform_edge"](${bb});way["railway"="rail"]["railway:track_ref"](${bb}););out tags geom(${bb});`;
  try {
    const r = await fetch(OVERPASS, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const v = dwOsmLayout(await r.json(), s);
    DW_OSM.set(s.id, v);
    store.set('dwLay2:' + s.id, { t: Date.now(), v });
    if (DW.stop === s) dwRender();
  } catch { setTimeout(() => DW_OSM.delete(s.id), 120000); }
}

// pary peron–tor z rozkładu (najczęstszy peron dla toru)
function dwPairs(rows = DW.rows) {
  const c = new Map();
  rows.forEach((x) => { const pl = dwPlat(x); if (!pl.t) return; const k = pl.p + '|' + pl.t; c.set(k, (c.get(k) || 0) + 1); });
  const best = new Map();
  [...c].forEach(([k, n]) => { const [p, t] = k.split('|'); const b = best.get(t); if (!b || n > b.n) best.set(t, { p, n }); });
  return [...best].map(([t, b]) => ({ p: b.p, t }));
}
// Pokazujemy tylko perony i tory, z których odjeżdżają pociągi (rozkład na żywo). OpenStreetMap ustala kolejność
// peronów i stronę toru tylko wtedy, gdy zgadza się z rozkładem: każdy tor leży tuż przy swoim peronie.
function dwLayout(rows = DW.rows, stop = DW.stop) {
  const pairs = dwPairs(rows).map((x) => ({ p: dwRef(x.p), t: dwRef(x.t) })).filter((x) => x.t);
  const byP = new Map();
  pairs.forEach((x) => { if (!byP.has(x.p)) byP.set(x.p, []); byP.get(x.p).push(x.t); });
  const plats = [...byP.keys()].filter(Boolean);
  const osm = DW_OSM.get(stop.id);
  let ok = false;
  if (osm && osm.p && plats.length && plats.every((p) => osm.p[p] != null)) {
    const chk = pairs.filter((x) => x.p && osm.t[x.t] != null);
    const good = chk.filter((x) => Math.abs(osm.t[x.t] - osm.p[x.p]) <= 14).length;
    ok = chk.length >= Math.min(2, pairs.length) && good === chk.length;
    // perony nie mogą się nakładać (każdy w innym miejscu w poprzek stacji)
    const ss = plats.map((p) => osm.p[p]).sort((a, b) => a - b);
    for (let i = 1; i < ss.length; i++) if (ss[i] - ss[i - 1] < 6) ok = false;
  }
  const items = [];
  if (ok) {
    const order = [...plats].sort((a, b) => osm.p[a] - osm.p[b]);
    if (order.length > 1 && dwNum(order[0], order[order.length - 1]) > 0) order.reverse();
    const dir = order.length > 1 && osm.p[order[0]] > osm.p[order[order.length - 1]] ? -1 : 1;
    order.forEach((p) => {
      const ts = byP.get(p), at = (t) => (osm.t[t] != null ? (osm.t[t] - osm.p[p]) * dir : null);
      const before = ts.filter((t) => at(t) != null && at(t) < 0).sort((a, b) => at(a) - at(b));
      const after = ts.filter((t) => !before.includes(t)).sort((a, b) => (at(a) ?? 99) - (at(b) ?? 99));
      items.push(...before.map((t) => ({ k: 't', ref: t })), { k: 'p', ref: p }, ...after.map((t) => ({ k: 't', ref: t })));
    });
  } else {
    plats.sort(dwNum).forEach((p) => {
      const ts = byP.get(p).sort(dwNum);
      items.push({ k: 't', ref: ts[0] }, { k: 'p', ref: p }, ...ts.slice(1).map((t) => ({ k: 't', ref: t })));
    });
  }
  (byP.get('') || []).sort(dwNum).forEach((t) => items.push({ k: 't', ref: t })); // tory bez znanego peronu
  return { items, src: ok ? 'osm' : 'live' };
}

/* ---------------- Widok: schemat + szuflada ---------------- */

function dwRowHtml(x, m) {
  const pl = dwPlat(x), key = dwKey(x), sel = DW.sel === key, arr = DW.kind === 'arr';
  const late = Math.round((x.time - x.sched) / 60000);
  const chg = x.track && x.schedTrack && x.track !== x.schedTrack;
  const st = x.cancelled ? '<em class="dw-bad">odwołany</em>' : late > 0 ? `<em class="dw-${late > 5 ? 'bad' : 'warn'}">+${late} min</em>` : x.rt ? '<em class="dw-ok">na czas</em>' : '<em class="dw-plan">wg rozkładu</em>';
  const mins = minsUntil(x.time);
  return `<button class="dw-row${sel ? ' on' : ''}${x.cancelled ? ' cx' : ''}" data-k="${dwE(key)}" aria-pressed="${sel}">
    <span class="dw-tb${sel ? ' on' : ''}" aria-label="tor ${dwE(pl.t || 'nieznany')}">${dwE(pl.t || '?')}</span>
    <span class="dw-t"><b>${arr ? 'z: ' : ''}${dwE(x.head)}</b><small><span class="dw-no">${dwE(dwLabel(x))}</span>${x.tr.name ? ' ' + dwE(x.tr.name) : ''}${m.via ? ` · przez ${dwE(tfBase(m.via))}` : ''}${chg ? ' · <em class="dw-warn">zmiana toru!</em>' : ''}</small></span>
    <span class="dw-pe">${pl.p ? 'per. ' + dwE(pl.p) : ''}</span>
    <span class="dw-h"><b${late > 0 ? ` class="dw-${late > 5 ? 'bad' : 'warn'}"` : ''}>${fmtClock(x.time)}</b><small>${!DW.at && mins >= 0 && mins < 60 && !x.cancelled ? (mins <= 0 ? 'teraz · ' : `za ${mins} min · `) : ''}${st}</small></span>
  </button>${sel ? `<div class="dw-det" data-k="${dwE(key)}"></div>` : ''}`;
}

function dwMapHtml(list) {
  const lay = dwLayout();
  if (!lay.items.length) return { html: '', src: '' };
  const sel = dwSelRow(), sp = sel ? dwRef(dwPlat(sel).p) : '', stt = sel ? dwRef(dwPlat(sel).t) : '';
  const now = Date.now(), arr = DW.kind === 'arr';
  const next = new Map();
  list.forEach(([x]) => { const t = dwRef(dwPlat(x).t); if (t && !next.has(t) && !x.cancelled) next.set(t, x); });
  const used = new Set(DW.rows.map((x) => dwRef(dwPlat(x).t)));
  const html = lay.items.map((it) => {
    if (it.k === 'p') return `<div class="dw-pf${it.ref === sp ? ' on' : ''}"><span>PERON ${dwE(it.ref.toUpperCase())}</span></div>`;
    const x = next.get(it.ref), on = it.ref === stt, m = x ? (x.time - now) / 60000 : 99;
    const soon = x && !DW.at && m < 6 && m > -2; // pociąg wjeżdża lub stoi przy peronie (wg rozkładu i opóźnień)
    const lab = x ? `<span class="dw-nx${soon ? ' soon' : ''}${on ? ' on' : ''}">${soon ? '<i class="dw-train" aria-hidden="true"></i>' : ''}${fmtClock(x.time)} ${arr ? 'z: ' : ''}${dwE(tfBase(x.head))}<small> · ${dwE(dwLabel(x))}</small></span>` : '';
    return `<button class="dw-trk${on ? ' on' : ''}${!used.has(it.ref) ? ' idle' : ''}${DW.q && !x ? ' dim' : ''}" data-t="${dwE(it.ref)}"${x ? ` data-k="${dwE(dwKey(x))}"` : ' tabindex="-1"'} aria-label="tor ${dwE(it.ref)}${x ? ', ' + fmtClock(x.time) + ' ' + dwE(x.head) : ''}"><i class="dw-rail"></i>${lab}<span class="dw-tn">${dwE(it.ref)}</span></button>`;
  }).join('');
  return { html, src: lay.src };
}

function dwRender() {
  const o = $('#dw'); if (!o || !DW.stop) return;
  const arr = DW.kind === 'arr';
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

  const list = [];
  let wait = 0;
  DW.rows.forEach((x) => { const m = dwMatch(x); if (m.wait) wait++; if (m.ok) list.push([x, m]); });
  const map = o.querySelector('.dw-map'), lay = o.querySelector('.dw-lay');
  const mh = DW.rows.length ? dwMapHtml(list) : { html: '', src: '' };
  map.hidden = !mh.html;
  const msc = map.scrollTop;
  lay.innerHTML = mh.html;
  map.scrollTop = msc;
  o.classList.toggle('mapmin', !!DW.min && !!mh.html);

  const box = o.querySelector('.dw-list');
  const sc = box.scrollTop;
  let html = '';
  if (DW.err) html = `<div class="dw-empty">${dwE(DW.err)}<br><button class="dw-chip" data-dw="retry">Spróbuj ponownie</button></div>`;
  else if (!DW.rows.length) html = `<div class="dw-empty"><span class="spinner"></span>Wczytuję ${arr ? 'przyjazdy' : 'odjazdy'}…</div>`;
  else {
    html = list.map(([x, m]) => dwRowHtml(x, m)).join('');
    if (DW.q && wait && DW.viaBusy) html += `<div class="dw-empty small"><span class="spinner"></span>Sprawdzam, które pociągi jadą przez „${dwE(DW.q)}”…</div>`;
    else if (DW.q && !list.length) html = `<div class="dw-empty">Brak ${arr ? 'przyjazdów z' : 'pociągów do'} „${dwE(DW.q)}” w najbliższym czasie.<br><button class="dw-chip" data-dw="later">Później</button></div>`;
    html += `<div class="dw-src">${mh.src === 'osm' ? 'Układ torów i peronów wg OpenStreetMap. ' : mh.src ? 'Kolejność peronów wg numerów, tory przy peronach wg rozkładu. ' : ''}Perony, tory i godziny wg rozkładu PKP PLK (Transitous)${DW.rows.some((x) => x.rt) ? ', opóźnienia na żywo' : ''}.</div>`;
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
    mode: 'rail', line: dwLabel(x) || x.line, lineName: x.lineName, agency: x.agency, tripId: x.tripId, cancelled: x.cancelled,
    start: x.time, sched: x.sched, track: x.track || (dwPlat(x).p ? `${dwPlat(x).p} t. ${dwPlat(x).t}` : dwPlat(x).t),
    headsign: x.head, from: { name: DW.stop.name, lat: DW.stop.lat, lon: DW.stop.lon }, to: { name: x.head },
  };
}

function dwGo() {
  const x = dwSelRow(); if (!x) return;
  const g = dwGoTxt(dwPlat(x)), s = DW.stop;
  if (dwFar() && s.lat) {
    dwClose();
    // trasa z przyjazdem na dworzec ok. 5 min przed odjazdem pociągu
    const by = x.time.getTime() - 5 * 60000;
    if (by > Date.now() + 10 * 60000) { state.when = new Date(by); state.arriveBy = true; }
    selectDest({ name: s.name, sub: g ? `Dworzec · ${dwLabel(x)} · ${g}` : 'Dworzec', lat: s.lat, lon: s.lon }, true);
    // szacunek pieszo (ok. 4,8 km/h, drogi ~30% dłuższe niż w linii prostej) – ostrzeżenie, gdy możesz nie zdążyć
    const walkMin = state.here ? Math.round(haversine(state.here, s) * 1.3 / 80) : 0;
    const left = minsUntil(x.time);
    toast(walkMin && walkMin + 3 > left
      ? `Uwaga: pieszo to ok. ${walkMin} min, a ${dwLabel(x)} odjeżdża za ${Math.max(0, left)} min – możesz nie zdążyć.`
      : `Trasa na dworzec. ${dwLabel(x)} odjeżdża o ${fmtClock(x.time)}${g ? ' z: ' + g : ''}`, 4500);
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
    <div class="dw-map"><div class="dw-lay"></div></div>
    <div class="dw-sheet"><button class="dw-grab" data-dw="grab" aria-label="Zwiń lub rozwiń schemat"><i></i></button><div class="dw-list"></div></div>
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
    if (a === 'grab') { DW.min = !DW.min; dwRender(); return; }
    if (b.classList.contains('dw-trk')) { if (!b.dataset.k) return; DW.sel = DW.sel === b.dataset.k ? '' : b.dataset.k; dwRender(); const r = o.querySelector('.dw-row.on'); r && r.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    if (b.classList.contains('dw-row')) {
      DW.sel = DW.sel === b.dataset.k ? '' : b.dataset.k;
      try { navigator.vibrate && navigator.vibrate(10); } catch {}
      dwRender();
      const r = o.querySelector('.dw-row.on'); r && r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const t = o.querySelector('.dw-trk.on'); t && t.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && DW.open && !PV.open && !($('#pv') && !$('#pv').hidden)) dwClose(); });
  return o;
}

function dwOpen(s) {
  const o = $('#dw') || dwBuild();
  if (!DW.stop || DW.stop.id !== s.id) { DW.sel = ''; DW.q = ''; DW.at = null; DW.kind = 'dep'; DW.via.clear(); DW.more.clear(); DW.min = false; o.querySelector('.dw-q input').value = ''; o.querySelector('.dw-clr').hidden = true; o.querySelector('.dw-when input').value = ''; }
  DW.stop = s; DW.open = true; DW.rows = []; DW.err = '';
  o.hidden = false; o.classList.remove('out');
  o.querySelector('.dw-list').scrollTop = 0;
  dwLoad();
  dwFetchOsm(s);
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
  if ($('#ti-chips .dw')) return r;
  const box = $('#ti-chips'), at = box.querySelector('.ti-chip.board');
  const c = islandChip('Dworce', '<svg viewBox="0 0 24 24"><path d="M4 19V9l8-5 8 5v10"/><path d="M8 19v-6h8v6M4 19h16"/></svg>', 'tool dw', dwPick);
  at ? at.before(c) : box.appendChild(c);
  return r;
};
if (document.body.classList.contains('home-mini')) renderIsland();

const dwBaseStop = stopTracking;
stopTracking = function (...a) { dwClose(); return dwBaseStop.apply(this, a); };
