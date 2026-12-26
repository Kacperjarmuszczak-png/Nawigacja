'use strict';

/* =========================================================
   „Dojedziesz też”: inne linie (i kolejne kursy tej samej),
   które jadą z tego samego przystanku do tego samego celu —
   np. z Dw. Centralnego tramwajem 17, 19 albo 33.
   Odjazdy z przystanku (Transitous stoptimes, promień 250 m),
   a dla każdej linii sprawdzamy jej kurs: czy dojeżdża do
   przystanku wysiadki i o której.
   ========================================================= */

const ALT = { cache: new Map(), trips: new Map() };
const ALT_API = 'https://api.transitous.org/api/v1/';

// „Dw. Centralny 10” -> „dw. centralny” (bez numeru stanowiska)
const altBase = (n) => String(n || '').replace(/\s+\d{1,3}[a-z]?$/i, '').trim().toLowerCase();
const altSame = (p, place) => p && (altBase(p.name) === altBase(place.name) || haversine(p, place) < 300);

async function altTrip(id) {
  if (ALT.trips.has(id)) return ALT.trips.get(id);
  const pr = fetch(`${ALT_API}trip?${new URLSearchParams({ tripId: id })}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  ALT.trips.set(id, pr);
  return pr;
}

// Czy kurs jedzie od przystanku wsiadki do przystanku wysiadki; zwraca czas przyjazdu
async function altReaches(tripId, leg) {
  const d = await altTrip(tripId);
  const tl = d && d.legs && d.legs.find((x) => x.tripId === tripId) || (d && d.legs && d.legs[0]);
  if (!tl) return null;
  const pl = [tl.from, ...(tl.intermediateStops || []), tl.to].filter(Boolean);
  const a = pl.findIndex((p) => altSame(p, leg.from));
  if (a < 0) return null;
  const b = pl.findIndex((p, k) => k > a && altSame(p, leg.to));
  if (b < 0) return null;
  const t = tdate(pl[b].arrival, pl[b].scheduledArrival, pl[b].departure);
  return t ? { arr: t, toStop: pl[b].name } : null;
}

async function altLines(leg) {
  if (leg.walk || leg.mode === 'rail' || leg.mode === 'ferry' || !leg.fromId) return null;
  const key = leg.fromId + '|' + altBase(leg.to.name) + '|' + Math.round(leg.start / 60000);
  if (ALT.cache.has(key)) return ALT.cache.get(key);
  const pr = (async () => {
    const t0 = leg.start.getTime() - 2 * 60000;
    const p = new URLSearchParams({ stopId: leg.fromId, time: new Date(t0).toISOString(), n: '90', radius: '250' });
    const r = await fetch(`${ALT_API}stoptimes?${p}`);
    if (!r.ok) return null;
    const st = (await r.json()).stopTimes || [];
    const groups = new Map();
    for (const s of st) {
      const mk = modeKey(s.mode);
      if (!['tram', 'bus', 'metro'].includes(mk) || s.tripId === leg.tripId || s.cancelled || s.tripCancelled) continue;
      const dep = tdate(s.place.departure, s.place.scheduledDeparture);
      if (!dep || dep < t0 || dep - leg.start > 35 * 60000) continue;
      const line = shortLine(s.routeShortName || s.displayName || '').code;
      const g = line + '|' + (s.headsign || s.tripTo?.name || '');
      if (!groups.has(g)) groups.set(g, { line, mode: mk, color: legColor(s, mk), headsign: s.headsign || '', stop: s.place.name, deps: [] });
      groups.get(g).deps.push({ dep, tripId: s.tripId, rt: !!s.realTime });
    }
    // najpierw to samo stanowisko, potem ten sam środek transportu, na końcu reszta w pobliżu
    const rank = (g) => (g.stop === leg.from.name ? 0 : g.mode === leg.mode ? 1 : 2);
    const list = [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.deps[0].dep - b.deps[0].dep).slice(0, 20);
    const ok = await Promise.all(list.map(async (g) => {
      const res = await altReaches(g.deps[0].tripId, leg);
      return res ? Object.assign(g, res) : null;
    }));
    const out = ok.filter(Boolean);
    // ta sama linia + inne linie, łącznie po numerze (ten sam numer w obu kierunkach się nie zdarzy, bo kurs musi dojechać)
    const by = new Map();
    for (const g of out) {
      const b = by.get(g.line);
      if (!b) by.set(g.line, g); else { b.deps = b.deps.concat(g.deps).sort((x, y) => x.dep - y.dep); if (g.arr < b.arr) b.arr = g.arr; }
    }
    return [...by.values()].sort((a, b) => a.deps[0].dep - b.deps[0].dep);
  })().catch(() => null);
  ALT.cache.set(key, pr);
  return pr;
}

function altHtml(leg, list) {
  const same = list.find((g) => g.line === leg.line);
  const other = list.filter((g) => g.line !== leg.line);
  if (!other.length && !(same && same.deps.length)) return '';
  const times = (g) => g.deps.slice(0, 3).map((d) => `<span${d.rt ? ' class="on"' : ''}>${fmtClock(d.dep)}</span>`).join('');
  const rows = other.slice(0, 6).map((g) => {
    const plat = altBase(g.stop) === altBase(leg.from.name) && g.stop !== leg.from.name ? ` · ${escapeHtml(g.stop)}` : '';
    return `<div class="alt-row">${lineBadge(g)}<div class="alt-t">${times(g)}</div><small>wysiadka ${fmtClock(g.arr)}${plat}</small></div>`;
  });
  const nx = same && same.deps.length ? `<div class="alt-next">Kolejne ${escapeHtml(leg.line)}: ${same.deps.slice(0, 3).map((d) => fmtClock(d.dep)).join(', ')}</div>` : '';
  const head = other.length
    ? `Dojedziesz też ${other.length === 1 ? 'linią' : 'liniami'} ${other.slice(0, 6).map((g) => g.line).join(', ')}`
    : 'Jeśli nie zdążysz';
  return `<div class="alt-head">${svgIcon(VEH[leg.mode]?.i || 'bus')}<b>${escapeHtml(head)}</b></div>${rows.join('')}${nx}`;
}

async function loadAltLines(it, tl) {
  const legs = it.legs.map((l, i) => [l, i]).filter(([l]) => !l.walk && l.mode !== 'rail' && l.mode !== 'ferry' && l.fromId);
  for (const [l, i] of legs) {
    const box = tl.querySelector(`.alt-box[data-leg="${i}"]`);
    if (!box) continue;
    box.innerHTML = '<div class="alt-wait">Szukam innych linii…</div>';
    const list = await altLines(l);
    if (state.trip !== it || !box.isConnected) return;
    const h = list && list.length ? altHtml(l, list) : '';
    box.innerHTML = h;
    box.hidden = !h;
  }
}

{
  const base = renderTimeline;
  renderTimeline = function (it) {
    base(it);
    const tl = $('#trip-timeline');
    it.legs.forEach((l, i) => {
      if (l.walk || l.mode === 'rail' || l.mode === 'ferry' || !l.fromId) return;
      const board = tl.querySelectorAll('.tl-row.stop.board')[it.legs.slice(0, i).filter((x) => !x.walk).length];
      if (board) board.querySelector('.tl-body').insertAdjacentHTML('beforeend', `<div class="alt-box" data-leg="${i}"></div>`);
    });
    loadAltLines(it, tl);
  };
}
