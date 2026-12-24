'use strict';

/* =========================================================
   Dane gotowe przed dotknięciem: sklepy, przystanki, pogoda i droga do domu
   pobierają się w tle po starcie i po powrocie do aplikacji.
   ========================================================= */

const PRE = { shopsWait: 0, shopsNext: 0, busy: false };

// połączenia do domu, pracy i ostatniego celu czekają gotowe; po jednym naraz, bo serwer jest społecznościowy
let preQ = Promise.resolve();
function prePlan(from, to, min) {
  if (state.when || state.arriveBy || haversine(from, to) < 400) return;
  const k = planKey(from, to), c = PLANS.get(k);
  if (c && Date.now() - c.t < (c.v.list.length ? min : 30) * 60000) return;
  preQ = preQ.then(() => (document.hidden || state.when || state.arriveBy ? null : planFetch(k, () => fetchTransit(new Date(), from, to)))).catch(() => {});
}
async function preload() {
  const p = state.here || lastPos;
  if (PRE.busy || !p || document.hidden || !navigator.onLine || state.nav || (typeof TRK !== 'undefined' && TRK.on)) return;
  PRE.busy = true;
  const run = [];
  if (!(nearOk(p) && Date.now() - NEAR.t < 6 * 3600000 && haversine(NEAR, p) < 250)) run.push(loadNear(p));
  run.push(forecastAt(p.lat, p.lon, new Date()));
  if (!shops.busy && !shopsFresh(p) && Date.now() > PRE.shopsNext) {
    run.push(loadShops(false).then(() => {
      // nie udało się: kolejne próby coraz rzadziej, żeby nie męczyć darmowego serwera
      PRE.shopsWait = shopsFresh(p) ? 0 : Math.min(30, (PRE.shopsWait || 1) * 2);
      PRE.shopsNext = Date.now() + PRE.shopsWait * 60000;
    }));
  }
  const f = getFavs(), L = [f.home, f.work, getRecents()[0]].filter((p) => p && p.lat != null);
  if (L.length && state.here && state.mode === 'transit' && document.body.classList.contains('home-mini')) {
    L.forEach((p) => prePlan(state.here, p, p === f.home ? 5 : 8));
  }
  await Promise.allSettled(run);
  PRE.busy = false;
}

// lista przystanków otwarta: odjazdy z trzech najbliższych też czekają gotowe
function preloadBoards() {
  if (!sheetOpen('#sheet-stops') || !nearOk(nearPos())) return;
  const L = nearList();
  if (DW.pick) L.filter((s) => !s.near).slice(0, 2).forEach((s) => { const p = dwParams(s, false); if (!stCached(p)) stFetch(p).catch(() => {}); });
  else L.slice(0, 3).forEach((s) => { const p = boardParams(s, false); if (!stCached(p)) stFetch(p).catch(() => {}); });
}
renderStopsDefault = ((orig) => function () { const r = orig.apply(this, arguments); setTimeout(preloadBoards, 400); return r; })(renderStopsDefault);

setTimeout(preload, 600);
(function first() { if (!state.here) return setTimeout(first, 400); setTimeout(preload, 300); })();
setInterval(preload, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(preload, 300); });
