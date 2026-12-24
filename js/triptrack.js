'use strict';

/* =========================================================
   Podróż komunikacją bez osobnego ekranu nawigacji:
   zostajemy na ekranie głównym, a na dole jest mała karta.
   - dojście / przesiadka pieszo: mała mapka z drogą do przystanku,
   - czekanie: odliczanie do odjazdu,
   - jazda: następna stacja, „wysiadasz za N stacji” i pasek linii,
   - przystanek przed wysiadką: alarm „Wysiadaj” (głos + wibracja).
   Pozycja: GPS przyciągnięty do trasy, a bez GPS — wg rozkładu.
   ========================================================= */

const TRK = { on: false, it: null, route: null, sim: false, t0: 0, s0: 0, d: 0, idx: 0, key: '', alarmed: new Set(), xfer: new Set(), mini: null, miniKey: '', drawn: false, last: 0, done: 0, rt: null, boarded: new Set(), alighted: new Set(), undo: new Set(), noAuto: new Set(), boardT: {}, boardAuto: {}, exitT: {} };
const TRK_SIM = 40; // symulacja: 40× szybciej niż w rzeczywistości

const trkNow = () => (TRK.sim ? TRK.s0 + (performance.now() - TRK.t0) * TRK_SIM : Date.now());
const trkI = (k) => svgIcon(k).replace('<svg ', '<svg aria-hidden="true" ');
const trkIn = (ms) => {
  const m = Math.round(ms / 60000);
  if (m <= 0) return 'teraz';
  return m < 60 ? `za ${m} min` : `za ${Math.floor(m / 60)} h ${m % 60} min`;
};
const trkBase = (n) => String(n || '').replace(/\s+\d{1,3}[a-z]?$/i, '');

// Kotwice czas → odległość wzdłuż trasy (na nich opiera się pozycja bez GPS)
function trkAnchors(it, route) {
  const st = route.steps, out = [[it.start.getTime(), 0]];
  let d = 0;
  it.legs.forEach((l, i) => {
    if (l.walk) {
      const nb = st.find((s) => s.type === 'board' && s.leg > i);
      const endD = nb ? nb.at : route.total;
      out.push([l.start.getTime(), d], [l.end.getTime(), endD]);
      d = endD;
      return;
    }
    const b = st.find((s) => s.type === 'board' && s.leg === i), a = st.find((s) => s.type === 'alight' && s.leg === i);
    out.push([l.start.getTime(), b.at]);
    l.stops.forEach((s, k) => out.push([s.time.getTime(), a.stopsAt[k]]));
    out.push([l.end.getTime(), a.at]);
    d = a.at;
  });
  out.push([it.end.getTime(), route.total]);
  return out.sort((x, y) => x[0] - y[0]);
}
function trkTimeD(t) {
  const A = TRK.anchors;
  if (t <= A[0][0]) return 0;
  for (let k = 1; k < A.length; k++) {
    if (t <= A[k][0]) {
      const [t0, d0] = A[k - 1], [t1, d1] = A[k];
      return t1 > t0 ? d0 + (d1 - d0) * ((t - t0) / (t1 - t0)) : d1;
    }
  }
  return TRK.route.total;
}

function trkPosition() {
  const route = TRK.route, t = trkNow();
  let d = trkTimeD(t);
  const h = state.here;
  if (trkGps()) {
    // z GPS liczy się tylko to, gdzie naprawdę jesteś – zegar z rozkładu niczego nie przesuwa
    d = TRK.d;
    const [x, y] = route.toXY(h.lon, h.lat);
    let nr = nearest(route, x, y, Math.max(0, TRK.idx - 300), Math.min(route.xy.length - 1, TRK.idx + 6000));
    const rail = TRK.phKind === 'ride' && ['rail', 'metro'].includes(trkPhase(TRK.d, t).leg?.mode);
    // telefon był długo uśpiony (np. kilka godzin w pociągu): szukamy na całej dalszej trasie
    if (nr.off > 1000 && TRK.idx + 6000 < route.xy.length - 1) nr = nearest(route, x, y, TRK.idx, route.xy.length - 1);
    // w pociągu tor z rozkładu bywa narysowany kilkaset metrów obok
    if (nr.off < (rail || (TRK.it.onboard && !TRK.alighted.has(0)) ? 600 : 150)) { d = nr.d; TRK.idx = nr.i; }
  }
  // „Wsiadłem” / „Wysiadłem” przesuwają pozycję co najmniej do tego miejsca
  if (TRK.floor) d = Math.max(d, TRK.floor);
  // bez cofania się po drobnych skokach GPS
  if (d < TRK.d - 60 || d > TRK.d) TRK.d = d;
  return TRK.d;
}

// GPS świeży i dokładny – wtedy prowadzenie kończy się tylko tym, co naprawdę zrobisz
function trkGps() {
  const h = state.here;
  return !TRK.sim && !!h && (h.acc || 0) < 150 && (!h.t || Date.now() - h.t < 45000);
}
// Do samego końca: pociąg – aż wejdziesz, tramwaj i metro – aż wyjdziesz, koniec – tylko u celu
function trkPhase(d, t) {
  const st = TRK.route.steps, gps = trkGps();
  for (let k = 0; k < st.length; k++) {
    const b = st[k];
    if (b.type !== 'board') continue;
    const a = st[k + 1], leg = TRK.it.legs[b.leg];
    let boarded = TRK.boarded.has(b.leg);
    if (!boarded && !TRK.undo.has(b.leg)) {
      if (gps) {
        // wykrycie wejścia: jedziesz wzdłuż trasy pojazdu albo ruszyłeś z prędkością pojazdu przy przystanku po odjeździe
        const sp = state.here.speed;
        boarded = d > b.at + 150 || (d >= b.at - 60 && t > leg.start.getTime() && sp != null && sp > 4);
      } else boarded = d > b.at + 40 || (t > leg.start.getTime() + 30000 && d >= b.at - 80);
      if (boarded) { TRK.boarded.add(b.leg); TRK.boardT[b.leg] = trkNow(); TRK.boardAuto[b.leg] = true; }
    }
    if (!boarded) return { kind: d >= b.at - (gps ? 40 : 30) ? 'wait' : 'walk', board: b, leg };
    let out = TRK.alighted.has(b.leg);
    if (!out) {
      if (TRK.noAuto.has(b.leg)) out = false; // „Jadę dalej” – dopóki sam nie potwierdzisz wyjścia
      else if (gps) out = d > a.at + 60; // idziesz już dalej pieszo
      else out = d >= a.at - 25 || t >= leg.end.getTime() + 90000;
      if (out) TRK.alighted.add(b.leg);
    }
    if (!out) return { kind: 'ride', board: b, alight: a, leg, exit: d >= a.at - 40 };
  }
  // u celu: przy pinezce celu (z GPS liczy się odległość od niej, nie tylko koniec linii trasy)
  let gpsDone = d >= TRK.route.total - 25;
  const dst = state.trackDest, h = state.here;
  if (gps && dst && dst.lat != null && h) {
    const m = haversine({ lat: h.lat, lon: h.lon }, { lat: dst.lat, lon: dst.lon });
    gpsDone = m < 30 || (gpsDone && m < 60);
  }
  return { kind: gpsDone || (!gps && t > TRK.it.end.getTime() + 120000) ? 'done' : 'final' };
}

/* ---------- Mała mapka dojścia ---------- */

function trkMini(from, to, coords, ride) {
  const box = $('#trk-mini');
  box.hidden = false;
  if (!window.maplibregl || !state.map) return;
  if (!TRK.mini) {
    let style;
    try { style = state.map.getStyle(); } catch { return; }
    TRK.mini = new maplibregl.Map({ container: box, style, interactive: false, attributionControl: false, center: [to.lon, to.lat], zoom: 14 });
    TRK.mini.on('styleimagemissing', (e) => { try { TRK.mini.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); } catch {} });
    TRK.mini.on('load', () => {
      TRK.mini.addSource('walk', { type: 'geojson', data: emptyFC() });
      TRK.mini.addLayer({ id: 'walk', type: 'line', source: 'walk', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 4, 'line-dasharray': [0.4, 1.8] } });
      TRK.mini.addSource('ride', { type: 'geojson', data: emptyFC() });
      TRK.mini.addLayer({ id: 'ride-c', type: 'line', source: 'ride', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b0f1a', 'line-width': 8 } });
      TRK.mini.addLayer({ id: 'ride', type: 'line', source: 'ride', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'c'], '#ff7a1a'], 'line-width': 5 } });
      TRK.miniKey = '';
      trkMiniData();
    });
    const me = document.createElement('div'); me.className = 'trk-me';
    const st = document.createElement('div'); st.className = 'trk-stop';
    TRK.meMk = new maplibregl.Marker({ element: me }).setLngLat([from.lon, from.lat]).addTo(TRK.mini);
    TRK.stMk = new maplibregl.Marker({ element: st }).setLngLat([to.lon, to.lat]).addTo(TRK.mini);
  }
  TRK.miniData = { from, to, coords, ride: ride || null };
  trkMiniData();
}
function trkMiniData() {
  const m = TRK.mini, md = TRK.miniData;
  if (!m || !md) return;
  TRK.meMk.setLngLat([md.from.lon, md.from.lat]);
  TRK.stMk.setLngLat([md.to.lon, md.to.lat]);
  const key = md.coords.length + '|' + md.to.lat.toFixed(5) + '|' + (md.ride || '');
  if (m.getSource('walk') && key !== TRK.miniKey) {
    const line = md.coords.length > 1 ? { type: 'Feature', properties: { c: md.ride }, geometry: { type: 'LineString', coordinates: md.coords } } : emptyFC();
    m.getSource('walk').setData(md.ride ? emptyFC() : line);
    m.getSource('ride').setData(md.ride ? line : emptyFC());
  }
  const b = new maplibregl.LngLatBounds([md.from.lon, md.from.lat], [md.from.lon, md.from.lat]);
  b.extend([md.to.lon, md.to.lat]);
  if (key !== TRK.miniKey || performance.now() - (TRK.miniFit || 0) > 5000) {
    TRK.miniFit = performance.now();
    try { m.resize(); m.fitBounds(b, { padding: 36, maxZoom: 15, duration: key !== TRK.miniKey ? 0 : 600 }); } catch {}
  }
  if (m.getSource('walk')) TRK.miniKey = key;
}
function trkMiniHide() { $('#trk-mini').hidden = true; }

/* ---------- Karta ---------- */

function trkRender() {
  if (!TRK.on) return;
  const it = TRK.it, route = TRK.route, t = trkNow();
  const d = trkPosition(), ph = trkPhase(d, t);
  const badge = $('#trk-badge'), strip = $('#trk-strip');
  strip.hidden = true; if (ph.kind !== 'ride') $('#trk-ride').hidden = true;
  const setBadge = (leg) => {
    if (leg) { badge.innerHTML = `${trkI(VEH[leg.mode]?.i || 'bus')}<b>${escapeHtml(leg.line || '•')}</b>`; badge.style.setProperty('--c', leg.color); }
    else { badge.innerHTML = trkI('walk'); badge.style.setProperty('--c', 'rgba(255,255,255,0.14)'); }
  };
  const big = (leg, sub) => {
    $('#trk-big').hidden = !leg; $('#trk .trk-head').hidden = !!leg;
    if (!leg) return;
    $('#tb-time').textContent = fmtClock(leg.start);
    const tb = $('#tb-badge');
    tb.innerHTML = `${trkI(VEH[leg.mode]?.i || 'bus')}${escapeHtml(leg.line || '•')}`;
    tb.style.setProperty('--c', leg.color);
    $('#tb-from').textContent = `z ${leg.from.name}`;
    $('#tb-sub').textContent = sub;
  };
  let pre = '', etaTxt = '', liveTxt = '';
  if (ph.kind !== 'walk') { $('#trk').classList.remove('xf'); $('#trk-xf').hidden = true; }
  const cap = (leg, txt, val) => {
    const cb = $('#tc-badge');
    cb.innerHTML = leg ? `${trkI(VEH[leg.mode]?.i || 'bus')}${escapeHtml(leg.line || '')}` : trkI('walk');
    cb.style.setProperty('--c', leg ? leg.color : '#2f7cf6');
    $('#tc-txt').textContent = txt; $('#tc-val').textContent = val;
  };
  const pos = TRK.sim ? route.fromXY(pointAt(route, d).x, pointAt(route, d).y) : state.here ? [state.here.lon, state.here.lat] : route.fromXY(pointAt(route, d).x, pointAt(route, d).y);
  const me = { lon: pos[0], lat: pos[1] };

  if (ph.kind === 'walk' || ph.kind === 'final') {
    strip.hidden = true; TRK.key = '';
    const target = ph.kind === 'walk' ? ph.leg.from : { name: state.trackDest?.name || it.station || 'Cel', lat: it.legs[it.legs.length - 1].to.lat, lon: it.legs[it.legs.length - 1].to.lon };
    const endD = ph.kind === 'walk' ? ph.board.at : route.total;
    const left = Math.max(0, endD - d), f = fmtDist(left);
    setBadge(null);
    $('#trk-t1').textContent = ph.kind === 'walk' ? `Idź do: ${ph.leg.from.name}` : `Idź do celu: ${target.name}`;
    $('#trk-t2').textContent = ph.kind === 'walk'
      ? `${VEH[ph.leg.mode]?.n || 'Linia'} ${ph.leg.line} odjeżdża ${fmtClock(ph.leg.start)} · ${trkIn(ph.leg.start - t)}`
      : `ok. ${Math.max(1, Math.round(left / 80))} min pieszo`;
    $('#trk-n').textContent = f.v; $('#trk-nu').textContent = f.u;
    const isXf = ph.kind === 'walk' && ph.board !== route.steps.find((x) => x.type === 'board');
    $('#trk').classList.toggle('xf', isXf); $('#trk-xf').hidden = !isXf;
    $('#trk-dist').hidden = !isXf;
    if (isXf) {
      big(null); $('#trk .trk-head').hidden = true;
      const L = ph.leg, xb = $('#xf-badge');
      xb.innerHTML = `${trkI(VEH[L.mode]?.i || 'bus')}${escapeHtml(L.line || '•')}`;
      xb.style.setProperty('--c', L.color);
      $('#xf-t').textContent = `Idź na ${L.from.name}`;
      $('#trk-dist').textContent = `${f.v} ${f.u} · ${Math.max(1, Math.round(left / 80))} min`;
      etaTxt = `Odjazd ${fmtClock(L.start)}`; liveTxt = trkIn(L.start - t);
      cap(L, `Idź na ${trkBase(L.from.name)}`, trkIn(L.start - t));
    } else if (ph.kind === 'walk') {
      big(ph.leg, `dojście ${f.v} ${f.u} · ${Math.max(1, Math.round(left / 80))} min`); pre = 'odjazd ' + trkIn(ph.leg.start - t) + ' · ';
      cap(ph.leg, `Odjazd ${fmtClock(ph.leg.start)} · ${f.v} ${f.u}`, trkIn(ph.leg.start - t));
    } else { big(null); cap(null, `Do celu: ${target.name}`, `${f.v} ${f.u}`); }
    // droga do celu dojścia: od bieżącej pozycji wzdłuż trasy
    const i0 = segIndex(route, d), i1 = segIndex(route, endD);
    const coords = [pos, ...route.coords.slice(i0 + 1, i1 + 1), [target.lon, target.lat]];
    trkMini(me, target, coords);
  } else if (ph.kind === 'wait') {
    strip.hidden = true; TRK.key = '';
    const leg = ph.leg;
    trkMini(me, { lat: leg.from.lat, lon: leg.from.lon }, [pos, [leg.from.lon, leg.from.lat]]);
    setBadge(leg);
    $('#trk-t1').textContent = `Czekaj: ${leg.line} → ${leg.headsign || leg.to.name}`;
    $('#trk-t2').textContent = `${leg.from.name}${leg.track ? ' · ' + fmtTrack(leg.track) : ''} · odjazd ${fmtClock(leg.start)}`;
    const m = Math.max(0, Math.round((leg.start - t) / 60000));
    $('#trk-n').textContent = m ? String(m) : 'teraz'; $('#trk-nu').textContent = m ? 'min' : '';
    big(leg, `${leg.track ? fmtTrack(leg.track) + ' · ' : ''}czekaj na przystanku`); pre = (m ? `odjazd za ${m} min` : 'odjeżdża teraz') + ' · ';
    cap(leg, `Odjazd ${fmtClock(leg.start)} · ${trkBase(leg.from.name)}`, m ? `${m} min` : 'teraz');
  } else if (ph.kind === 'ride') {
    big(null);
    $('#trk .trk-head').hidden = true;
    const { board, alight, leg } = ph;
    {
      // mapka: dalsza trasa pojazdu aż do wysiadki
      const i0 = segIndex(route, d), i1 = segIndex(route, alight.at);
      trkMini(me, { lat: leg.to.lat, lon: leg.to.lon }, [pos, ...route.coords.slice(i0 + 1, i1 + 1), [leg.to.lon, leg.to.lat]], leg.color);
    }
    const P = [board.at, ...alight.stopsAt];
    const names = [leg.from.name, ...leg.stops.map((s) => s.name), leg.to.name];
    const times = [leg.start, ...leg.stops.map((s) => s.time), leg.end];
    const n = P.length;
    let nx = P.findIndex((p) => p > d + 30);
    if (nx < 0) nx = n - 1;
    const left = n - nx;
    setBadge(leg);
    $('#trk-t1').textContent = left <= 1 ? `Wysiadasz: ${leg.to.name}` : `Następna: ${names[nx]} · ${fmtClock(times[nx])}`;
    $('#trk-t2').textContent = left <= 1 ? `To następna stacja · ${fmtClock(leg.end)}` : `Wysiadasz za ${left} ${plural(left, 'stację', 'stacje', 'stacji')}: ${leg.to.name} · ${fmtClock(leg.end)}`;
    $('#trk-n').textContent = String(left); $('#trk-nu').textContent = plural(left, 'stacja', 'stacje', 'stacji');
    cap(leg, left <= 1 ? `Wysiadasz: ${trkBase(leg.to.name)}` : `Następna: ${trkBase(names[nx])}`, left <= 1 ? 'teraz' : `${left} ${plural(left, 'stacja', 'stacje', 'stacji')}`);
    let i = 0;
    while (i < n - 2 && P[i + 1] <= d) i++;
    const f = n > 1 ? clamp((i + clamp((d - P[i]) / Math.max(1, P[i + 1] - P[i]), 0, 1)) / (n - 1), 0, 1) : 1;
    const key = `${board.leg}|${nx}|${n}|${fmtClock(times[n - 1])}`;
    if (TRK.key !== key) {
      TRK.key = key;
      const tb = $('#rd-badge');
      tb.innerHTML = `${trkI(VEH[leg.mode]?.i || 'bus')}${escapeHtml(leg.line || '•')}`;
      tb.style.setProperty('--c', leg.color);
      $('#rd-head').textContent = `→ ${leg.headsign || leg.to.name}`;
      const row = (k, cls, label) => `<div class="rd-row ${cls}" style="--c:${leg.color}"><i></i><span>${escapeHtml(label || names[k])}</span><em>${fmtClock(times[k])}</em></div>`;
      const last = n - 1, upto = Math.min(nx + 2, last);
      let h = '';
      for (let k = nx; k < upto; k++) h += row(k, k === nx ? 'next' : '');
      if (last - upto > 0) h += `<div class="rd-more">… jeszcze ${last - upto} ${plural(last - upto, 'stacja', 'stacje', 'stacji')}</div>`;
      h += row(last, 'end' + (nx === last ? ' next' : ''), `${names[last]} · wysiadasz`);
      $('#rd-list').innerHTML = h;
    }
    $('#trk-ride').hidden = false;
    if (left === 1 && !TRK.alarmed.has(board.leg)) { TRK.alarmed.add(board.leg); trkAlarm(ph); }
  } else {
    strip.hidden = true; big(null);
    setBadge(null);
    { const L = it.legs[it.legs.length - 1]; trkMini(me, { lat: L.to.lat, lon: L.to.lon }, [pos, [L.to.lon, L.to.lat]]); }
    $('#trk-t1').textContent = 'Jesteś u celu';
    $('#trk-t2').textContent = state.trackDest?.name || it.station || '';
    $('#trk-n').textContent = ''; $('#trk-nu').textContent = '';
    cap(null, 'Jesteś u celu', '');
    if (!TRK.done) { TRK.done = performance.now(); speak('Jesteś u celu'); if (typeof clearActive === 'function') clearActive(); }
    else if (performance.now() - TRK.done > 60000) stopTracking();
  }
  trkTop(ph, t);
  trkAsk(ph);
  $('#trk').classList.toggle('riding', ph.kind === 'ride');
  if (ph.kind !== 'ride' && !$('#trk-alarm').hidden) trkAlarmClose();
  // przesiadka: po wyjściu z pojazdu sam komunikat, bez klikania
  if ((ph.kind === 'walk' || ph.kind === 'wait') && ph.board !== TRK.route.steps.find((x) => x.type === 'board') && !TRK.xfer.has(ph.board.leg)) {
    TRK.xfer.add(ph.board.leg);
    const L = ph.leg, vn = VEH[L.mode]?.n || 'Linia';
    if (TRK.min) trkMin(false);
    speak(`Przesiadka. ${ph.kind === 'walk' ? `Idź na przystanek ${trkBase(L.from.name)}. ` : ''}${vn} ${L.line} odjeżdża o ${fmtClock(L.start)}.`);
    try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {}
    if (typeof notify === 'function') notify(`Przesiadka: ${L.line} o ${fmtClock(L.start)}`, `${L.from.name}${L.track ? ' · ' + fmtTrack(L.track) : ''}`);
  }

  $('#trk-eta').textContent = etaTxt || `Cel ${fmtClock(it.end)}`;
  const dl = typeof tripDelay === 'function' ? tripDelay(it, t) : null;
  const live = $('#trk-live');
  live.textContent = liveTxt || pre + (TRK.sim ? 'symulacja' : dl == null ? 'wg rozkładu' : dl > 0 ? `opóźnienie ${dl} min` : 'na czas');
  live.className = 'trk-live' + (!TRK.sim && dl != null ? (dl > 0 ? ' late' : ' ok') : '');
}

/* ---------- Mała wysepka z pytaniem nad kartą ---------- */

function trkAsk(ph) {
  const box = $('#trk-ask');
  const t = trkNow(), d = TRK.d || 0;
  let q = null;
  // pytamy dopiero, gdy to ma sens: przy przystanku albo tuż przed odjazdem / przed stacją wysiadania
  if ((ph.kind === 'walk' || ph.kind === 'wait')
    && (ph.kind === 'wait' || d >= ph.board.at - 300 || t >= ph.leg.start.getTime() - 10 * 60000)) {
    q = { k: 'board', q: `${ph.leg.line} · ${fmtClock(ph.leg.start)}`, no: 'Nie wsiadłem', yes: 'Wsiadłem' };
  } else if (ph.kind === 'ride' && (d >= ph.alight.at - 1500 || t >= ph.leg.end.getTime() - 4 * 60000)) {
    q = { k: 'ride', q: trkBase(ph.leg.to.name), no: 'Jadę dalej', yes: 'Wysiadłem' };
  }
  TRK.ask = q ? { ...q, ph } : null;
  box.hidden = !q;
  if (!q) return;
  $('#ta-q').textContent = q.q; $('#ta-no').textContent = q.no; $('#ta-yes').textContent = q.yes;
  trkAskPlace();
}
// wysepka z pytaniem zawsze tuż nad kartą (albo nad kapsułką) – także w trakcie rozwijania/zwijania
function trkAskPlace() {
  const box = $('#trk-ask');
  if (box.hidden) return;
  const ref = TRK.min ? $('#trk-cap') : $('#trk');
  const r = ref.getBoundingClientRect();
  if (r.height) box.style.bottom = Math.round(window.innerHeight - r.top + 8) + 'px';
}
if (window.ResizeObserver) {
  const ro = new ResizeObserver(() => trkAskPlace());
  ro.observe($('#trk')); ro.observe($('#trk-cap'));
}
['#trk', '#trk-cap'].forEach((sel) => $(sel).addEventListener('transitionend', trkAskPlace));
function trkAnswer(yes) {
  const a = TRK.ask;
  if (!a) return;
  const ph = a.ph;
  if (a.k === 'board') {
    if (yes) {
      // wsiadłem: od razu jazda i cała trasa na mapie
      TRK.floor = Math.max(TRK.floor || 0, ph.board.at + 45);
      TRK.boarded.add(ph.board.leg); TRK.undo.delete(ph.board.leg); TRK.boardT[ph.board.leg] = trkNow(); TRK.boardAuto[ph.board.leg] = false;
      if (TRK.sim && trkNow() < ph.leg.start.getTime()) { TRK.s0 = ph.leg.start.getTime() + 31000; TRK.t0 = performance.now(); }
      trkOverview();
      speak(`Jedziesz: ${ph.leg.line} w kierunku ${trkBase(ph.leg.headsign || ph.leg.to.name)}.`);
    } else {
      // nie wsiadłem: nowe połączenie do celu od teraz
      const dest = state.trackDest;
      stopTracking();
      if (dest) {
        toast('Szukam nowego połączenia…');
        state.when = null; state.mode = 'transit'; store.set('mode', 'transit');
        document.querySelectorAll('#pl-modes button').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'transit'));
        selectDest(dest, false);
      }
      return;
    }
  } else if (a.k === 'ride') {
    if (yes) {
      // wysiadłem: pokaż drogę dalej (przesiadka albo cel)
      TRK.floor = Math.max(TRK.floor || 0, ph.alight.at + 1);
      TRK.alighted.add(ph.board.leg);
      TRK.alarmed.add(ph.board.leg); trkAlarmClose();
      if (TRK.min) trkMin(false);
    } else {
      trkAlarmClose();
      TRK.noAuto.add(ph.board.leg);
      toast('OK, jedziesz dalej');
    }
  }
  TRK.key = '';
  trkRender();
}
$('#ta-yes').addEventListener('click', () => trkAnswer(true));
$('#ta-no').addEventListener('click', () => trkAnswer(false));

/* ---------- Postęp u góry ---------- */

function trkLegNow(ph) {
  const legs = TRK.it.legs;
  if (ph.kind === 'done') return legs.length;
  if (ph.kind === 'final') { const k = legs.length - 1; return legs[k].walk ? k : legs.length; }
  const b = ph.board.leg;
  if (ph.kind === 'walk') return b > 0 && legs[b - 1].walk ? b - 1 : b;
  return b;
}
function trkTop(ph, t) {
  const it = TRK.it, legs = it.legs, box = $('#tt-legs');
  const key = it.start.getTime() + '|' + legs.length;
  if (box.dataset.k !== key) {
    box.dataset.k = key;
    const short = (l) => { const s = String(l || '•'); return s.length > 5 ? s.split(/\s+/)[0].slice(0, 5) : s; };
    box.innerHTML = legs.map((l, k) => (l.walk
      ? `<div class="tt-n walk" data-k="${k}"><span class="tt-ic">${trkI('walk')}</span><small>${Math.max(1, Math.round(l.dur / 60))} min</small></div>`
      : `<div class="tt-n" data-k="${k}" style="--c:${l.color}"><span class="tt-ic">${trkI(VEH[l.mode]?.i || 'bus')}${escapeHtml(short(l.line))}</span><small>${fmtClock(l.start)}</small></div>`)
      + `<span class="tt-c"><i></i></span>`).join('')
      + `<div class="tt-n dst"><span class="tt-ic"></span><small>${fmtClock(it.end)}</small></div>`;
  }
  const cur = trkLegNow(ph);
  box.querySelectorAll('.tt-n').forEach((n, k) => { n.classList.toggle('done', k < cur); n.classList.toggle('now', k === cur && ph.kind !== 'done'); });
  box.querySelectorAll('.tt-c i').forEach((c, k) => {
    const l = legs[k], s = l.start.getTime(), e = l.end.getTime();
    const f = k < cur ? 1 : k > cur ? 0 : clamp((t - s) / Math.max(1, e - s), 0, 1);
    c.style.width = (f * 100).toFixed(0) + '%';
  });
  const tot = clamp((t - it.start.getTime()) / Math.max(1, it.end - it.start), 0, 1);
  const pct = ph.kind === 'done' ? 100 : Math.round(tot * 100);
  $('#tt-fill').style.width = pct + '%';
  $('#tt-pct').textContent = pct + '%';
  const name = state.trackDest?.name || it.station || legs[legs.length - 1].to.name || 'cel';
  const left = it.end.getTime() - t;
  $('#tt-to').innerHTML = `Do <b>${escapeHtml(name)}</b> · ${ph.kind === 'done' ? 'na miejscu' : `cel ${fmtClock(it.end)}${left > 0 ? ' · ' + trkIn(left) : ''}`}`;
}

function trkAlarm(ph) {
  const { leg, board } = ph, it = TRK.it;
  $('#trk-al-name').textContent = `Wysiadaj na ${trkBase(leg.to.name)}`;
  $('#trk-al-sub').textContent = `${VEH[leg.mode]?.n || 'Linia'} ${leg.line} · ${fmtClock(leg.end)}`;
  const rest = it.legs.slice(board.leg + 1);
  const nextRide = rest.find((l) => !l.walk), walk = rest[0] && rest[0].walk ? rest[0] : null;
  const chips = [];
  if (walk) chips.push(`Pieszo ${Math.max(1, Math.round(walk.dur / 60))} min`);
  if (nextRide) chips.push(`Przesiadka: ${nextRide.line} o ${fmtClock(nextRide.start)}`);
  chips.push('Komunikat + wibracja');
  $('#trk-al-chips').innerHTML = chips.map((c) => `<span>${escapeHtml(c)}</span>`).join('');
  $('#trk-al-next').innerHTML = nextRide
    ? `${trkI(VEH[nextRide.mode]?.i || 'bus')}<span>Potem ${escapeHtml(nextRide.line)} z ${escapeHtml(nextRide.from.name)}</span><b>${fmtClock(nextRide.start)}</b>`
    : `${trkI('walk')}<span>Potem ${walk ? Math.max(1, Math.round(walk.dur / 60)) + ' min pieszo' : 'jesteś'} do celu</span><b>${fmtClock(it.end)}</b>`;
  // bez dużego okna: tylko głos, wibracja i powiadomienie (karta z mapą zostaje)
  speak(`Następny przystanek: ${trkBase(leg.to.name)}. Przygotuj się do wysiadania.`);
  try { navigator.vibrate && navigator.vibrate([350, 150, 350, 150, 350]); } catch {}
  if (typeof notify === 'function') notify('Wysiadaj na następnym', `${leg.to.name} · ${leg.line}`);
}
function trkAlarmClose() { clearTimeout(TRK.alT); $('#trk-alarm').hidden = true; }

/* ---------- Start / koniec ---------- */

// linia trasy na mapie. Po otwarciu aplikacji podróż wraca, zanim mapa się wczyta –
// wtedy trasa zostaje „nienarysowana” i pojawia się, gdy tylko mapa jest gotowa
const trkSrc = () => (state.mapReady && state.map && state.map.getSource('transit')) || null;
function trkDraw() {
  TRK.src = trkSrc();
  TRK.drawn = !!TRK.src;
  setTransitOnMap(TRK.it);
  setDestMarker(state.trackDest);
}
function startTracking(it, sim) {
  stopTracking(true);
  TRK.it = it; TRK.sim = !!sim;
  TRK.route = buildTransitRoute(it);
  TRK.anchors = trkAnchors(it, TRK.route);
  TRK.s0 = Math.min(Date.now(), it.start.getTime() - 60000);
  if (sim) TRK.s0 = it.start.getTime() - 30000;
  TRK.t0 = performance.now();
  TRK.d = 0; TRK.idx = 0; TRK.key = ''; TRK.done = 0; TRK.boarded = new Set(); TRK.alighted = new Set(); TRK.undo = new Set(); TRK.noAuto = new Set(); TRK.boardT = {}; TRK.boardAuto = {}; TRK.exitT = {}; TRK.t0real = Date.now(); TRK.alarmed = new Set(); TRK.xfer = new Set(); TRK.floor = 0; TRK.ask = null; TRK.on = true; TRK.drawn = false;
  // „Jestem w pociągu”: pierwszy odcinek już trwa – bez dojścia i bez pytania o wsiadanie
  if (it.onboard) { TRK.boarded.add(0); TRK.boardT[0] = 1; TRK.floor = TRK.route.steps.find((s) => s.type === 'board').at + 45; }
  // zostajemy na ekranie głównym: plan zamknięty, trasa narysowana na mapie
  const dest = state.dest;
  closeTrip();
  state.trackDest = dest;
  trkDraw();
  if (state.map) { setTimeout(() => { if (TRK.on) { trkOverview(); TRK.dragT = performance.now() - 12500; } }, 60); }
  $('#trk').hidden = false; $('#trk-top').hidden = false; trkMin(false);
  document.body.classList.add('tracking');
  if (!sim) {
    store.set('active', { mode: 'transit', dest, from: state.from, t: Date.now(), until: it.end.getTime() + 20 * 60000, trip: packTrip(it) });
    TRK.rt = setInterval(() => { refreshRealtime(it).then(() => { TRK.anchors = trkAnchors(it, TRK.route); }); }, 60000);
    setTimeout(() => refreshRealtime(it), 3000);
  }
  const fr = it.firstRide;
  if (it.onboard) speak(`Prowadzę z pociągu ${fr.line}. Wysiądź na stacji ${trkBase(fr.to.name)} o ${fmtClock(fr.end)}.`);
  else if (fr) speak(`Idź do przystanku ${trkBase(fr.from.name)}. ${VEH[fr.mode]?.n || 'Linia'} ${fr.line} odjeżdża o ${fmtClock(fr.start)}.`);
  trkRender();
}
function stopTracking(quiet) {
  if (!TRK.on) return;
  TRK.on = false;
  if (TRK.rt) clearInterval(TRK.rt); TRK.rt = null;
  $('#trk').hidden = true; $('#trk-top').hidden = true; $('#trk-cap').hidden = true; $('#trk-ask').hidden = true; trkAlarmClose(); trkMiniHide();
  document.body.classList.remove('tracking');
  try { state.map && state.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); } catch {}
  if (TRK.mini) { try { TRK.mini.remove(); } catch {} TRK.mini = null; }
  if (!quiet) {
    if (typeof clearActive === 'function') clearActive();
    if (!state.dest) { setTransitOnMap(null); setDestMarker(null); }
  }
}

// „Prowadź” i „Symulacja” w planie połączenia uruchamiają kartę zamiast osobnego ekranu
startTransitNav = function (sim) {
  const it = state.trip;
  if (!it) return;
  // sama trasa pieszo – prowadzą Mapy Petal, Google lub Apple
  if (!it.legs.some((l) => !l.walk)) { toast('Pieszo prowadzą Mapy Petal, Google lub Apple'); return; }
  startTracking(it, sim);
};

// zwijanie karty do kapsułki (zamiast X); zakończenie: przytrzymaj kartę lub kapsułkę
function trkMin(on) {
  if (TRK.min !== on) ghostOut(on ? $('#trk') : $('#trk-cap'));
  TRK.min = on;
  $('#trk').classList.toggle('min', on);
  $('#trk-cap').hidden = !on || !TRK.on;
  if (!on && TRK.mini) setTimeout(() => { try { TRK.mini.resize(); TRK.miniFit = 0; trkMiniData(); } catch {} }, 30);
  trkAskPlace(); requestAnimationFrame(trkAskPlace);
}
$('#trk-x').addEventListener('click', (e) => { e.stopPropagation(); trkMin(true); });
$('#trk-cap').addEventListener('click', () => { if (TRK.lp) { TRK.lp = false; return; } trkMin(false); });
['#trk', '#trk-cap'].forEach((sel) => {
  const el = $(sel);
  let tm = null;
  const end = () => { clearTimeout(tm); tm = null; };
  el.addEventListener('pointerdown', () => {
    end();
    tm = setTimeout(() => {
      tm = null; TRK.lp = true;
      try { navigator.vibrate && navigator.vibrate(30); } catch {}
      if (TRK.on && confirm('Zakończyć podróż?')) stopTracking();
      setTimeout(() => { TRK.lp = false; }, 400);
    }, 700);
  });
  ['pointerup', 'pointercancel', 'pointerleave', 'pointermove'].forEach((ev) => el.addEventListener(ev, (e) => { if (ev !== 'pointermove' || Math.abs(e.movementX) + Math.abs(e.movementY) > 6) end(); }));
});
$('#trk-al-ok').addEventListener('click', trkAlarmClose);
$('#trk-alarm').addEventListener('click', (e) => { if (e.target === e.currentTarget) trkAlarmClose(); });
function trkOverview() {
  if (!TRK.on || !state.map) return;
  setFollow(false); TRK.dragT = performance.now();
  trkPadding();
  const b = new maplibregl.LngLatBounds();
  TRK.it.legs.forEach((l) => l.coords.forEach((c) => b.extend(c)));
  // kamera dla trasy w szczelinie między górną wyspą a kartą
  const m = state.map, pd = m.getPadding(), W = m.getContainer().clientWidth, Hh = m.getContainer().clientHeight;
  const save = { center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() };
  m.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  const cam0 = m.cameraForBounds(b, { padding: { top: pd.top + 24, bottom: pd.bottom + 24, left: 36, right: 36 }, maxZoom: 16, bearing: 0 });
  let c2 = null, z = save.zoom;
  if (cam0) {
    z = Math.min(cam0.zoom, 16);
    m.jumpTo({ center: cam0.center, zoom: z, bearing: 0, pitch: 0 });
    c2 = m.unproject([W / 2, (pd.top + Hh - pd.bottom) / 2]);
  }
  m.jumpTo(save);
  m.setPadding(pd);
  m.jumpTo({ center: save.center });
  TRK.ov = performance.now() + 1300; TRK.ovMoved = false;
  if (c2) m.easeTo({ center: [c2.lng, c2.lat], zoom: z, bearing: 0, pitch: 0, duration: 1200, easing: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2) });
}
$('#trk-top').addEventListener('click', trkOverview);
$('#trk .trk-head').addEventListener('click', trkOverview);
$('#trk-ride').addEventListener('click', trkOverview);
$('#trk-xf').addEventListener('click', trkOverview);
$('#trk-big').addEventListener('click', trkOverview);

// nowe wyszukiwanie czyści mapę — po jego zamknięciu rysujemy podróż z powrotem
{
  const base = clearPlan;
  clearPlan = function () { base(); TRK.drawn = false; };
}

/* ---------- Mapa główna: ja zawsze na środku między górną wyspą a kartą ---------- */

function trkPadding(dry) {
  const map = state.map;
  if (!map) return;
  let p = { top: 0, bottom: 0, left: 0, right: 0 };
  if (TRK.on && !document.body.classList.contains('planning')) {
    const top = $('#trk-top'), card = TRK.min ? $('#trk-cap') : $('#trk'), ask = $('#trk-ask');
    const H = map.getContainer().getBoundingClientRect();
    // miejsce z układu, nie z chwilowego położenia w trakcie animacji wjazdu
    const box = (e) => (e.offsetHeight ? { top: e.offsetTop, bottom: e.offsetTop + e.offsetHeight, height: e.offsetHeight } : { height: 0 });
    const tr = top.hidden ? null : box(top);
    let cTop = box(card);
    cTop = cTop.height ? cTop.top : H.bottom;
    if (!ask.hidden && !ask.classList.contains('off')) { const a = ask.getBoundingClientRect(); if (a.height) cTop = Math.min(cTop, a.top); }
    p.top = Math.max(0, Math.round((tr && tr.height ? tr.bottom : H.top) - H.top));
    p.bottom = Math.max(0, Math.round(H.bottom - cTop));
  }
  const c = map.getPadding();
  if (Math.abs(c.top - p.top) > 3 || Math.abs(c.bottom - p.bottom) > 3 || c.left || c.right) { if (dry) return true; map.setPadding(p); }
  return false;
}
function trkZoom(ph) { return ph && ph.kind === 'ride' ? 14 : 16.5; }
function trkFollow(fly) {
  const map = state.map;
  if (!map || !TRK.on) return;
  setFollow(true);
  trkPadding();
  const pos = trkPos();
  if (!pos) return;
  if (typeof cam !== 'undefined') { cam.pLat = cam.tLat = pos[1]; cam.pLon = cam.tLon = pos[0]; }
  TRK.zk = TRK.phKind;
  const o = { center: pos, zoom: trkZoom({ kind: TRK.phKind }), pitch: TRK.phKind === 'ride' || (typeof SAT !== 'undefined' && SAT.on) ? 0 : 45, duration: fly ? 1300 : 1000, easing: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2) };
  if (TRK.sim && typeof TFS !== 'undefined' && TFS.b != null && (typeof cam === 'undefined' || cam.headingUp)) o.bearing = TFS.b;
  map.easeTo(o);
}
function trkPos() {
  const route = TRK.route;
  if (!route) return null;
  if (!TRK.sim && state.here) return [state.here.lon, state.here.lat];
  const q = pointAt(route, TRK.d);
  return route.fromXY(q.x, q.y);
}
function trkCamera() {
  const map = state.map;
  if (!map) return;
  // podgląd całej trasy: setPadding przerywa ruch kamery, więc czekamy do końca,
  // a gdy karta w tym czasie urosła – dosuwamy widok jeszcze raz
  if (!state.follow && TRK.ov) {
    if (performance.now() < TRK.ov) return;
    TRK.ov = 0;
    if (trkPadding(true) && !TRK.ovMoved) { const dt = TRK.dragT; trkOverview(); TRK.dragT = dt; return; }
  }
  trkPadding();
  if (!state.follow) {
    // po przesunięciu mapy palcem wraca do śledzenia po 15 s
    if (TRK.dragT && performance.now() - TRK.dragT > 15000) { TRK.dragT = 0; trkFollow(); }
    return;
  }
  if (!TRK.sim && (map.isMoving() || map.isEasing?.())) return;
  if (TRK.zk !== TRK.phKind) { trkFollow(); return; }
  // symulacja (i brak GPS): kamera sama idzie za pozycją z rozkładu
  if (TRK.sim || !state.here) {
    const pos = trkPos();
    if (!pos) return;
    if (TRK.sim) state.meMarker?.setLngLat(pos);
    // w symulacji podmieniamy cel kamery śledzącej (inaczej wracałaby do GPS)
    if (TRK.sim && typeof cam !== 'undefined' && state.here) { cam.tLat = pos[1]; cam.tLon = pos[0]; }
    else if (TRK.sim) map.jumpTo({ center: pos });
    else map.easeTo({ center: pos, duration: 900, easing: (x) => x });
  }
}
setTimeout(function hookDrag() {
  if (!state.map) return setTimeout(hookDrag, 300);
  state.map.on('dragstart', () => { if (TRK.on) { TRK.dragT = performance.now(); TRK.ovMoved = true; } });
}, 300);

function trkLoop() {
  if (TRK.on) {
    try {
      const v = typeof visibleSheet === 'function' ? visibleSheet() : null;
      const off = !!v && !(v === '#sheet-home' && document.body.classList.contains('home-mini'));
      $('#trk').classList.toggle('off', off); $('#trk-cap').classList.toggle('off', off); $('#trk-ask').classList.toggle('off', off);
      trkRender();
      TRK.phKind = trkPhase(TRK.d, trkNow()).kind;
      if (!off) trkCamera();
      if ((!TRK.drawn || TRK.src !== trkSrc()) && !state.route && !state.trip && !document.body.classList.contains('planning')) trkDraw();
    } catch (e) { console.warn(e); }
  }
  setTimeout(trkLoop, TRK.sim ? 400 : 1000);
}
trkLoop();

/* ---------- Pytanie „Kontynuować trasę?” jako pływająca wysepka ---------- */
// okno wznawiania z panelu startowego (schowanego w trybie mini) przenosimy nad mapę
{
  const r = $('#resume');
  if (r) { document.body.appendChild(r); r.classList.add('resume-float'); }
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    // powrót do aplikacji w trakcie podróży: bez pytania – podróż trwa, mapa wraca do Ciebie
    if (!TRK.on || TRK.sim || !hiddenAt || Date.now() - hiddenAt < 60000) return;
    if (!state.trkAskOnReturn) { trkFollow(true); return; }
    const it = TRK.it;
    $('#resume-title').textContent = `Kontynuować trasę do: ${state.trackDest?.name || it.station || 'celu'}?`;
    const ph = trkPhase(trkPosition(), trkNow());
    $('#resume-sub').textContent = ph.leg ? `${ph.kind === 'ride' ? 'Jedziesz' : 'Następnie'}: ${ph.leg.line} · cel ${fmtClock(it.end)}` : `Cel ${fmtClock(it.end)}`;
    r.hidden = false;
    $('#resume-yes').onclick = () => { r.hidden = true; trkFollow(true); };
    $('#resume-no').onclick = () => { r.hidden = true; stopTracking(); };
  });
}
