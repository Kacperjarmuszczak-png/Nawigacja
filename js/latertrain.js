'use strict';

/* =========================================================
   Nie zdążysz na odjazd: na karcie od razu jest następne połączenie,
   na które zdążysz z miejsca, w którym jesteś. Jedno dotknięcie i prowadzę na nie.
   ========================================================= */

const LT = { it: null, key: '', opt: null, t: 0, busy: false, since: 0 };

// czy przy tempie z karty dojdziesz na pierwszy odjazd (minuta zapasu)
function ltReach(o, now) {
  const lead = o.legs.slice(0, o.legs.indexOf(o.firstRide)).reduce((a, l) => a + (l.dist || 0), 0);
  return o.firstRide.start.getTime() - now >= (lead / TF_MPM + 1) * 60000;
}

async function ltFind(leg, h, to, left) {
  // własne ustawienia wyszukiwania: zawsze „od teraz” i każdy środek transportu
  const get = (cur) => {
    const a = state.arriveBy, f = state.filter;
    state.arriveBy = false; state.filter = 'all';
    try { return fetchTransitOnce(new Date(), clamp(Math.round(left / TF_MPM * 60) + 900, 1800, 5400), cur, h, to); }
    finally { state.arriveBy = a; state.filter = f; }
  };
  const same = (l) => !l.walk && ((l.tripId && l.tripId === leg.tripId) || (l.line === leg.line && Math.abs(l.sched - leg.sched) < 60000));
  let cur = null;
  for (let k = 0; k < 3; k++) {
    const d = await get(cur);
    let L = (d.itineraries || []).map(parseItinerary).filter((i) => i.legs.length && i.firstRide && !i.legs.some((l) => l.cancelled) && !i.legs.some(same) && !itLoop(i, to) && xferOk(i));
    L = L.filter((i) => {
      const s = (w) => i.legs.reduce((a, l) => a + (l.walk === w ? l.dur : 0), 0);
      return !(s(false) < 300 && s(true) > 900);
    });
    if (isSettlement(to)) L = L.map((i) => snapToStation(i, to, h));
    L = L.filter((i) => i.firstRide && ltReach(i, Date.now())).sort((a, b) => a.end - b.end || a.transfers - b.transfers);
    if (L.length) return L[0];
    cur = d.nextPageCursor;
    if (!cur) break;
  }
  return null;
}

async function ltWatch() {
  if (!TRK.on || TRK.sim || document.hidden) return;
  if (LT.it !== TRK.it) Object.assign(LT, { it: TRK.it, opt: null, t: 0, since: 0, key: '' });
  const t = trkNow(), ph = trkPhase(TRK.d, t), by = tfShort(ph, TRK.d, t);
  if (by == null) return;
  if (by <= 0) { LT.since = 0; if (by < -2) LT.opt = null; return; }
  if (!LT.since) LT.since = Date.now();
  if (LT.busy || Date.now() - LT.since < 3000) return;
  // odświeżenie co 3 min albo gdy i na to połączenie już nie zdążysz
  const lost = LT.opt && LT.opt.firstRide.start.getTime() - t < 60000;
  if (LT.t && Date.now() - LT.t < (lost ? 20000 : LT.opt ? 180000 : 45000)) return;
  const it = TRK.it, h = { lat: state.here.lat, lon: state.here.lon }, to = state.trackDest || it.legs[it.legs.length - 1].to;
  LT.busy = true;
  try {
    const o = await ltFind(ph.leg, h, to, Math.max(0, ph.board.at - TRK.d));
    if (TRK.it !== it) return;
    if (o) { const e = o.legs[o.legs.length - 1]; if (e.walk) e.to = { ...e.to, name: to.name }; }
    LT.opt = o;
    TF.key = ''; tfRender();
  } catch (e) { console.warn('późniejsze połączenie', e); if (lost) LT.opt = null; }
  finally { LT.t = Date.now(); LT.busy = false; }
}

// wiersz na karcie pod ostrzeżeniem
function ltRow() {
  const o = LT.it === TRK.it && LT.opt;
  if (!o) return '';
  const l = o.firstRide, x = o.transfers;
  return `<div class="tf-box tf-row tf-next">${tfBd(l)}<div class="tf-f"><b>${dayTag(l.start)}${fmtClock(l.start)}</b><small>u celu ${fmtClock(o.end)}${x ? ` · ${x} ${plural(x, 'przesiadka', 'przesiadki', 'przesiadek')}` : ''}</small></div><button data-a="later" aria-label="Zmień na ${tfE(l.line)} o ${fmtClock(l.start)}">Zmień</button></div>`;
}

function ltSwitch() {
  const o = LT.opt, dest = state.trackDest;
  if (!TRK.on || LT.it !== TRK.it || !o || !dest) return;
  LT.opt = null;
  try { navigator.vibrate && navigator.vibrate(20); } catch {}
  state.from = null; state.when = null; state.arriveBy = false; state.dest = dest;
  startTracking(o, false);
}

setInterval(() => { ltWatch().catch((e) => console.warn(e)); }, 1000);
