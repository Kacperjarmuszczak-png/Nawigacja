'use strict';

/* =========================================================
   „Jadę dalej”: nie wysiadasz na zaplanowanej stacji. Aplikacja sama wybiera,
   na której z następnych stacji najlepiej wysiąść i jak stamtąd dojechać do celu.
   Działa też bez klikania, gdy pociąg wyraźnie wiezie Cię za stację wysiadania.
   ========================================================= */

const RO = { busy: false, k: -1, it: null, msg: '', next: 0, req: 0, back: null, past: 0, last: null };
const RO_STOPS = 4; // tyle kolejnych stacji porównujemy

async function roPlan(p, to, at, m) {
  const q = new URLSearchParams({ fromPlace: p.stopId || `${p.lat},${p.lon}`, toPlace: `${to.lat},${to.lon}`, time: new Date(at).toISOString(), maxPostTransitTime: '1800', maxDirectTime: '3600' });
  if (m) q.set('minTransferTime', String(m));
  const r = await fetch(`${TRANSITOUS}?${q}`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// najlepsze połączenie dla kogoś, kto został w pojeździe za stacją leg.to; null = to była ostatnia stacja
async function roFind(leg, to, sim) {
  const t = trnBuild(await fetchTrip(leg.tripId), leg.tripId), n = t.pts.length - 1;
  let i = t.pts.findIndex((p) => p.name === leg.to.name);
  if (i < 0) i = t.pts.reduce((b, p, k) => (haversine(p, leg.to) < haversine(t.pts[b], leg.to) ? k : b), 0);
  // odcinek zaczyna się tam, gdzie teraz jesteś; w symulacji i bez GPS – na tej stacji
  if (sim || !t.gps) t.cur = i;
  const cand = [];
  for (let k = Math.max(i, t.cur) + 1; k <= n && cand.length < RO_STOPS; k++) if (!t.pts[k].cancelled && t.pts[k].dropoffType !== 'NOT_ALLOWED') cand.push(k);
  if (!cand.length) return null;
  t.cur = Math.min(t.cur, n - 1);
  let fail = 0;
  const all = await Promise.all(cand.map(async (k) => {
    const s = t.pts[k], ride = trnRide(t, k);
    Object.assign(ride, { mode: leg.mode, color: leg.color, line: leg.line, headsign: ride.headsign || leg.headsign });
    if (haversine(s, to) < 250) return [finishItin([ride])];
    const build = (d) => {
     const keep = state.dest; state.dest = to; // nazwa ostatniego odcinka
     try {
      return [...(d.itineraries || []), ...(d.direct || [])]
        .filter((x) => x.legs && x.legs.length && !x.legs.some((l) => l.tripId && l.tripId === leg.tripId))
        .map((x) => { const L = parseItinerary(x), y = isSettlement(to) ? snapToStation(L, to, s) : L; return Object.assign(finishItin([ride, ...y.legs]), { station: y.station || null }); });
     } finally { state.dest = keep; }
    };
    // tylko połączenia, na które naprawdę zdążysz przejść z peronu na peron
    try { return (await xferFit((m) => roPlan(s, to, t.arr[k] + Math.max(1, m) * 60000, m), build)).list.filter(xferOk); } catch { fail++; return []; }
  }));
  const L = all.flat().filter((x) => !x.legs.some((l) => l.cancelled));
  if (!L.length) throw new Error(fail ? 'sieć' : 'brak');
  // najwcześniej u celu; każda przesiadka musi dać co najmniej 5 minut zysku
  L.sort((a, b) => (a.end - b.end) + (a.transfers - b.transfers) * 300000);
  return Object.assign(L[0], { onboard: true });
}

async function roStart(k, auto) {
  const it = TRK.it, leg = it.legs[k], to = state.trackDest || it.legs[it.legs.length - 1].to, sim = TRK.sim, req = ++RO.req;
  if (!leg.tripId) return;
  Object.assign(RO, { busy: true, it, k, msg: 'Szukam, gdzie najlepiej wysiąść…' });
  TF.key = ''; tfRender();
  const mine = () => TRK.on && TRK.it === it && req === RO.req;
  try {
    const o = await roFind(leg, to, sim);
    // w międzyczasie kliknięte „Wysiadłem” – zostaje stara trasa
    if (!mine() || (!auto && TRK.alighted.has(k))) return;
    if (!o) {
      TRK.noAuto.delete(k); TRK.exitT[k] = trkNow(); RO.msg = ''; RO.it = null;
      if (!auto) speak('To ostatnia stacja – wysiądź tutaj.');
      return;
    }
    const back = { it, k, boarded: new Set(TRK.boarded), alighted: new Set(TRK.alighted), at: leg.to, t: Date.now(), dest: to, auto };
    state.dest = to; state.from = null; state.when = null; state.arriveBy = false;
    startTracking(o, sim);
    RO.back = back; RO.it = null; RO.msg = '';
    const r = o.legs[0], nx = o.legs.slice(1).find((l) => !l.walk);
    speak(`Jedziesz dalej. Wysiądź: ${trkBase(r.to.name)} o ${fmtClock(r.end)}${nx ? `, potem ${nx.line} o ${fmtClock(nx.start)}` : ''}.`);
  } catch (e) {
    console.warn('jadę dalej', e);
    if (mine()) { RO.msg = e.message === 'brak' ? 'Nie widzę jeszcze połączenia z następnych stacji. Szukam dalej…' : 'Brak internetu – spróbuję ponownie za chwilę.'; RO.next = Date.now() + 12000; }
  } finally {
    if (req === RO.req) RO.busy = false;
    if (TRK.on) { TF.key = ''; tfRender(); }
  }
}

// teksty na karcie
const roMsg = (k) => (RO.it === TRK.it && RO.k === k && RO.msg) || '';
function roBackRow() {
  const b = RO.back;
  if (!b) return '';
  const h = state.here, near = !TRK.sim && trkGps() ? haversine(h, b.at) < 500 : Date.now() - b.t < 30000;
  if (!near || b.auto) return '';
  return `<div class="tf-box tf-row tf-next tf-back"><span class="tf-f tf-mut">Jednak wysiadasz: ${tfE(trkBase(b.at.name))}?</span><button data-a="off">Wysiadam</button></div>`;
}
// „Jednak wysiadłem”: wraca poprzednia trasa, od tej stacji dalej pieszo albo z przesiadką
function roBack() {
  const b = RO.back;
  if (!b) return;
  RO.back = null; RO.req++;
  state.dest = b.dest;
  startTracking(b.it, TRK.sim);
  TRK.boarded = b.boarded; TRK.alighted = b.alighted; TRK.boarded.add(b.k); TRK.alighted.add(b.k); TRK.alarmed.add(b.k); trkAlarmClose();
  TRK.floor = TRK.route.steps.find((s) => s.type === 'alight' && s.leg === b.k).at + 1;
  TRK.d = Math.max(TRK.d, TRK.floor); TRK.idx = segIndex(TRK.route, TRK.d);
  if (TRK.sim) { TRK.s0 = b.it.legs[b.k].end.getTime() + 5000; TRK.t0 = performance.now(); }
  speak(`Wysiadasz: ${trkBase(b.at.name)}. Prowadzę dalej.`);
  TF.key = ''; tfRender();
}

trkAnswer = ((base) => function (yes) {
  const a = TRK.ask, r = base.apply(this, arguments);
  if (a && a.k === 'ride' && !yes && TRK.on) roStart(a.ph.board.leg, false);
  return r;
})(trkAnswer);

// bez klikania: minęła stacja wysiadania, a jedziesz szybko dalej po torach tego samego pociągu
async function roWatch() {
  if (!TRK.on || document.hidden) return;
  const it = TRK.it;
  if (RO.back && RO.last !== it) { if (RO.last && RO.last !== RO.back.it) RO.back = null; RO.last = it; }
  if (RO.busy) return;
  if (RO.it === it && RO.msg && TRK.noAuto.has(RO.k)) { if (Date.now() > RO.next) roStart(RO.k, false); return; }
  if (TRK.sim || !trkGps()) { RO.past = 0; return; }
  const h = state.here, ph = trkPhase(TRK.d, trkNow());
  const k = ph.kind === 'final' ? it.legs.length - 1 : ph.kind === 'walk' || ph.kind === 'wait' ? ph.board.leg - 1 : -1;
  let j = k; while (j >= 0 && it.legs[j].walk) j--;
  const l = it.legs[j];
  if (!l || l.mode !== 'rail' || !l.tripId || !TRK.alighted.has(j) || !(h.speed > 9) || haversine(h, l.to) < 500 || Date.now() - l.end > 25 * 60000 || Date.now() < RO.next) { RO.past = 0; return; }
  if (!RO.past) RO.past = Date.now();
  if (Date.now() - RO.past < 8000) return;
  RO.past = 0; RO.next = Date.now() + 30000;
  const t = trnBuild(await fetchTrip(l.tripId), l.tripId), q = trnOff(h, t.C);
  let i = t.pts.findIndex((p) => p.name === l.to.name); if (i < 0) return;
  if (q.off > 150 || q.i <= t.at[i].i || TRK.it !== it) return;
  // następny pociąg z planu jedzie tą samą trasą – to pewnie on
  if (ph.board && trnOff(h, ph.leg.coords).off < 200) return;
  roStart(j, true);
}
setInterval(() => { roWatch().catch((e) => console.warn(e)); }, 1000);
