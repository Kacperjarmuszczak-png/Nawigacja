'use strict';

/* =========================================================
   W pociągu, tramwaju i autobusie: kropka jedzie po trasie pojazdu.
   GPS w wagonie bywa kilkaset metrów obok torów, a kompas obraca się z telefonem.
   ========================================================= */

const RIDE_OFF = { rail: 600, metro: 600, tram: 150, bus: 150, ferry: 400 }; // do ilu metrów GPS uznajemy, że to nadal ta trasa

// { lon, lat, dir } na trasie pojazdu albo null (pieszo, symulacja, za daleko od trasy)
function ridePos() {
  if (typeof TRK === 'undefined' || !TRK.on || TRK.sim || TRK.phKind !== 'ride' || !state.here) return null;
  const h = state.here, ph = trkPhase(TRK.d, trkNow());
  if (ph.kind !== 'ride') return null;
  const C = ph.leg.coords, q = trnOff(h, C);
  if (q.off > (RIDE_OFF[ph.leg.mode] || 150)) return null;
  const a = C[q.i], b = C[q.i + 1] || a;
  return { lon: a[0] + (b[0] - a[0]) * q.f, lat: a[1] + (b[1] - a[1]) * q.f, dir: q.dx || q.dy ? normDeg(Math.atan2(q.dx, q.dy) * 180 / Math.PI) : null };
}
let rideAt = null;

updateMeMarker = ((base) => function () {
  rideAt = ridePos();
  const r = base.apply(this, arguments);
  if (rideAt) {
    cam.tLat = rideAt.lat; cam.tLon = rideAt.lon;
    if (!cam.active) state.meMarker?.setLngLat([rideAt.lon, rideAt.lat]);
  }
  return r;
})(updateMeMarker);

currentHeading = ((base) => function () { return rideAt && rideAt.dir != null ? rideAt.dir : base.apply(this, arguments); })(currentHeading);
trkPos = ((base) => function () { const r = ridePos(); return r ? [r.lon, r.lat] : base.apply(this, arguments); })(trkPos);

// po wyjściu z pojazdu od razu wraca zwykły GPS i kompas
setInterval(() => { if (rideAt && (!TRK.on || TRK.phKind !== 'ride')) updateMeMarker(); if (rideAt && TRK.sim) rideAt = null; }, 1000);
