'use strict';

/* =========================================================
   Karty podróży 1:1 jak w filmie instruktażowym:
   górna wyspa z odcinkami, a na dole jedna karta na każdy etap –
   dojście, dworzec, czekanie, wejście, jazda, wysiadka, przesiadka,
   dojście do celu i „Jesteś u celu”. Pytania Wsiadłem / Wysiadłem
   są przyciskami w karcie.
   ========================================================= */

const TF = { key: '', topKey: '' };

const tfI = {
  walk: '<circle cx="13" cy="4.5" r="2"/><path d="M10 21l2.2-6.5L9.5 12l1.2-4 3.3 3.2h3M9.6 12.4 7 14.5V18"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  flag: '<path d="M6 21V4h11l-2 4 2 4H6"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5zM10 20.5h4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  undo: '<path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2"/>',
  exit: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
};
const tfSvg = (path, c = '#f2f2f7', s = 16, w = 2.2) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const tfIc = (k, c, s, w) => tfSvg(tfI[k], c, s, w);
const tfVeh = (mode, c = '#fff', s = 14) => tfSvg(ICONS[VEH[mode]?.i || 'bus'], c, s, 2.2);
const tfE = (x) => escapeHtml(String(x ?? ''));
const tfBase = (n) => String(n || '').replace(/\s+\d{1,3}[a-z]?$/i, '');
const tfMin = (ms) => Math.max(0, Math.round(ms / 60000));
const tfIn = (ms) => { const m = tfMin(ms); return m <= 0 ? 'teraz' : m < 60 ? `za ${m} min` : `za ${Math.floor(m / 60)} h ${m % 60} min`; };
const tfBd = (leg) => `<span class="tf-bd" style="background:${leg.color}">${tfVeh(leg.mode)}${tfE(leg.line || '•')}</span>`;
const tfWb = () => `<span class="tf-bd tf-wb">${tfIc('walk', '#f2f2f7', 15)}</span>`;
const tfRule = (t) => `<div class="tf-rule">${tfIc('lock', '#7ee2a0', 14)}<span>${tfE(t)}</span></div>`;
const tfBtns = (no, yes, k, white) => `<div class="tf-btns"><button data-a="${k}" data-y="0">${tfE(no)}</button><button class="y${white ? ' w' : ''}" data-a="${k}" data-y="1">${tfE(yes)}</button></div>`;
const tfSteps = (rows, k) => `<div class="tf-st">${rows.map((r, i) => `<div class="${i < k ? 'd' : i === k ? 'n' : ''}"><i>${i < k ? tfIc('check', '#08130b', 12, 3) : ''}</i><p><span>${tfE(r[0])}</span>${r[1] ? `<small>${tfE(r[1])}</small>` : ''}</p></div>`).join('')}</div>`;
const tfVD = (leg) => VEH[leg.mode]?.d || 'pojazdu';           // „pociągu”, „tramwaju”
const tfIn6 = (leg) => ({ rail: 'pociągu', metro: 'metrze', tram: 'tramwaju', bus: 'autobusie', ferry: 'promie' })[leg.mode] || 'pojeździe';
const tfTrackShort = (t) => { const m = String(t || '').match(/^\s*(\w+)\s*t\.\s*(\w+)\s*$/); return m ? `peron ${m[1]}, tor ${m[2]}` : t ? `peron ${t}` : ''; };
const tfPlace = (leg) => (leg.mode === 'rail' ? 'dworzec' : leg.mode === 'metro' ? 'metro' : 'przystanek');

function tfStrip(names, P, d, color) {
  const n = names.length;
  let nx = P.findIndex((p) => p > d + 30); if (nx < 0) nx = n - 1;
  let i = 0; while (i < n - 2 && P[i + 1] <= d) i++;
  const f = n > 1 ? clamp((i + clamp((d - P[i]) / Math.max(1, P[i + 1] - P[i]), 0, 1)) / (n - 1), 0, 1) : 1;
  const dots = names.map((_, k) => `<b class="${k < nx ? 'p' : ''}" style="left:${(k / Math.max(1, n - 1)) * 100}%;border-color:${color}"></b>`).join('');
  return `<div class="tf-strip"><i style="width:${(f * 100).toFixed(1)}%;background:${color}"></i>${dots}</div><div class="tf-sl"><span>${tfE(tfBase(names[0]))}</span><b>${tfE(tfBase(names[nx]))}</b><span>${tfE(tfBase(names[n - 1]))}</span></div>`;
}

// co dalej po wyjściu z pojazdu
function tfAfter(it, b) {
  const rest = it.legs.slice(b + 1);
  const walk = rest[0] && rest[0].walk ? rest[0] : null;
  const next = rest.find((l) => !l.walk);
  const wm = walk ? Math.max(1, Math.round(walk.dur / 60)) : 0;
  if (next) return `<div class="tf-box tf-row">${tfWb()}<span class="tf-f">${walk ? `Potem ${wm} min do: ${tfE(tfBase(next.from.name))}` : `Potem przesiadka: ${tfE(tfBase(next.from.name))}`}</span>${tfBd(next)}<b>${fmtClock(next.start)}</b></div>`;
  return `<div class="tf-box tf-row">${tfWb()}<span class="tf-f">${walk ? `Potem ${wm} min pieszo do celu` : 'Potem jesteś u celu'}</span>${tfIc('flag', '#30d158', 18)}<b>${fmtClock(it.end)}</b></div>`;
}

function tfLiveTxt(it, t) {
  if (TRK.sim) return { c: '', t: 'symulacja' };
  const dl = typeof tripDelay === 'function' ? tripDelay(it, t) : null;
  if (dl == null) return { c: 'n', t: 'wg rozkładu' };
  return dl > 0 ? { c: 'o', t: `opóźnienie ${dl} min` } : { c: '', t: 'na czas' };
}

function tfWalkLen(it) {
  let m = 0;
  it.legs.forEach((l) => { if (!l.walk) return; for (let i = 1; i < l.coords.length; i++) m += tfHav(l.coords[i - 1][1], l.coords[i - 1][0], l.coords[i][1], l.coords[i][0]); });
  return m;
}
function tfHav(la1, lo1, la2, lo2) {
  const r = Math.PI / 180, a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(a));
}

/* ---------- Karta ---------- */

function tfCard(ph, d, t) {
  const it = TRK.it, route = TRK.route, legs = it.legs;
  const firstBoard = route.steps.find((x) => x.type === 'board');
  const destName = state.trackDest?.name || it.station || legs[legs.length - 1].to.name || 'cel';

  if (ph.kind === 'walk' || ph.kind === 'wait') {
    const leg = ph.leg, left = Math.max(0, ph.board.at - d), fd = fmtDist(left), mins = Math.max(1, Math.round(left / 75));
    const dep = leg.start.getTime() - t, xf = ph.board !== firstBoard;
    const prev = xf ? legs.slice(0, ph.board.leg).reverse().find((l) => !l.walk) : null;
    const trk = tfTrackShort(leg.track);
    if (ph.kind === 'wait') {
      const m = tfMin(dep), lv = tfLiveTxt(it, t);
      return `<div class="tf-row">${tfBd(leg)}<span class="tf-hd">${trk ? `Czekaj na ${tfE(trk)}` : `Czekaj: ${tfE(leg.line)} → ${tfE(tfBase(leg.headsign || leg.to.name))}`}</span></div>
        <div class="tf-row"><div><div class="tf-big">${m > 0 ? m + ' min' : 'teraz'}</div><div class="tf-mut">odjazd ${fmtClock(leg.start)} · ${tfE(tfBase(leg.from.name))}${leg.headsign ? ' · → ' + tfE(tfBase(leg.headsign)) : ''}</div></div><span class="tf-pill ${lv.c}">${tfE(lv.t)}</span></div>
        ${tfBtns('Nie wsiadłem', 'Wsiadłem', 'board')}
        ${tfRule(`Karta zostaje, dopóki nie wejdziesz do ${tfVD(leg)}`)}`;
    }
    if (xf) {
      // przesiadka: wysiadłeś – idź na następny pojazd
      const k = left > 150 ? 1 : 2;
      return `<div class="tf-row">${tfBd(leg)}<span class="tf-hd">Idź na ${leg.mode === 'metro' ? 'metro ' : ''}${tfE(tfBase(leg.from.name))}</span><span class="tf-pill">wysiadłeś</span></div>
        ${tfSteps([[`Wysiadłeś z ${prev ? prev.line : 'pojazdu'}, ${tfBase(prev ? prev.to.name : '')}`], [`Idź do: ${tfBase(leg.from.name)}`, left > 20 ? `jeszcze ${fd.v} ${fd.u}` : ''], [trk ? `${trk[0].toUpperCase() + trk.slice(1)} – kierunek ${tfBase(leg.headsign || leg.to.name)}` : `Kierunek: ${tfBase(leg.headsign || leg.to.name)}`, `odjazd ${fmtClock(leg.start)} · ${tfIn(dep)}`]], k)}`;
    }
    if (left < 250) {
      // przy dworcu / przystanku: prowadzę na peron, nie do drzwi
      const k = left > 120 ? 0 : left > 30 ? 1 : 2;
      const rows = leg.mode === 'rail'
        ? [['Wejdź na dworzec'], [trk ? `Idź na ${trk}` : 'Znajdź swój peron', trk ? '' : 'numer peronu jest na tablicy odjazdów'], [`Czekaj na ${leg.line}`, `→ ${tfBase(leg.headsign || leg.to.name)}`]]
        : [[`Dojdź do: ${tfBase(leg.from.name)}`, left > 20 ? `jeszcze ${fd.v} ${fd.u}` : ''], [`Stań na przystanku w kierunku ${tfBase(leg.headsign || leg.to.name)}`], [`Czekaj na ${leg.line}`]];
      return `<div class="tf-row">${tfBd(leg)}<span class="tf-hd">${trk ? `Idź na ${tfE(trk)}` : `Idź na ${tfE(tfBase(leg.from.name))}`}</span><span class="tf-pill">${tfE(tfIn(dep))}</span></div>
        ${tfSteps(rows, k)}
        ${tfRule(leg.mode === 'rail' ? 'Nie kończę na dworcu – prowadzę na peron' : `Prowadzę aż do wejścia do ${tfVD(leg)}`)}`;
    }
    return `<div class="tf-row">${tfWb()}<span class="tf-hd">Idź na ${tfPlace(leg)} ${tfE(tfBase(leg.from.name))}</span></div>
      <div class="tf-row tf-bl"><span class="tf-big">${fd.v} ${fd.u}</span><span class="tf-mut">${mins} min pieszo</span></div>
      <div class="tf-box tf-row">${tfBd(leg)}<span class="tf-f tf-mut">→ ${tfE(tfBase(leg.headsign || leg.to.name))}</span><b>${fmtClock(leg.start)}</b><span class="tf-g">${tfE(tfIn(dep))}</span></div>
      ${tfRule(`Prowadzę aż do wejścia do ${tfVD(leg)}`)}`;
  }

  if (ph.kind === 'ride') {
    const { board, alight, leg } = ph;
    const P = [board.at, ...alight.stopsAt];
    const names = [leg.from.name, ...leg.stops.map((s) => s.name), leg.to.name];
    const times = [leg.start, ...leg.stops.map((s) => s.time), leg.end];
    const n = P.length;
    let nx = P.findIndex((p) => p > d + 30); if (nx < 0) nx = n - 1;
    const left = n - nx, near = left <= 1, rail = leg.mode === 'rail';
    const bt = TRK.boardT[board.leg];
    // tuż po wejściu: potwierdzenie z możliwością cofnięcia
    if (bt && t - bt < (TRK.sim ? 240000 : 60000) && !ph.exit && !near) {
      return `<div class="tf-ok"><span>${tfIc('check', '#08130b', 22, 3)}</span><div class="tf-f"><b>Jesteś w ${tfIn6(leg)}</b><small>${tfE(leg.line)} · odjazd ${fmtClock(leg.start)}${TRK.boardAuto[board.leg] ? ' · wykryte samo' : ''}</small></div><button class="tf-undo" data-a="undo" aria-label="Cofnij – jednak nie wsiadłem">${tfIc('undo', '#f2f2f7', 18)}</button></div>
        <div class="tf-row tf-two"><div class="tf-box"><small>Następna</small><b>${tfE(tfBase(names[nx]))}</b><small>${fmtClock(times[nx])}</small></div><div class="tf-box"><small>Wysiadasz</small><b>${tfE(tfBase(leg.to.name))}</b><small>${fmtClock(leg.end)} · ${left} ${plural(left, 'stacja', 'stacje', 'stacji')}</small></div></div>`;
    }
    // na przystanku wysiadki: wysiadłeś? – sam potwierdza, gdy idziesz
    if (ph.exit) {
      const k = board.leg;
      if (!TRK.exitT[k]) TRK.exitT[k] = t;
      const AUTO = TRK.sim ? 120000 : 20000, el = t - TRK.exitT[k];
      const sp = state.here?.speed;
      const walking = TRK.sim || !trkGps() || sp == null || sp < 3;
      const a = TRK.noAuto.has(k) ? 0 : clamp(el / AUTO, 0, 1);
      if (a >= 1 && walking && !TRK.noAuto.has(k)) setTimeout(() => tfAnswer('ride', true), 0);
      return `<div class="tf-row">${tfBd(leg)}<span class="tf-hd">Wysiadłeś na ${tfE(tfBase(leg.to.name))}?</span></div>
        <div class="tf-pbar"><i style="width:${(a * 100).toFixed(0)}%"></i></div>
        <div class="tf-mut">${TRK.noAuto.has(k) ? 'Jedziesz dalej – potwierdź, gdy wysiądziesz.' : `Gdy idziesz po peronie, za ${Math.max(1, Math.ceil((AUTO - el) / (TRK.sim ? 40000 : 1000)))} s uznam, że tak. Nic nie musisz klikać.`}</div>
        ${tfBtns('Jadę dalej', 'Tak, wysiadłem', 'ride')}
        ${rail ? '' : tfRule(`Bez potwierdzenia karta dalej prowadzi do wyjścia z ${tfVD(leg)}`)}`;
    }
    const soon = tfMin(leg.end.getTime() - t);
    if (near && !rail) {
      // tramwaj / metro / autobus: duży alarm
      return `<div class="tf-alarm"><span>${tfIc('bell', '#1b1206', 16)}Następny przystanek – przygotuj się</span><b>Wysiadaj: ${tfE(tfBase(leg.to.name))}</b><small>${tfE(leg.line)} → ${tfE(tfBase(leg.headsign || leg.to.name))} · ${fmtClock(leg.end)}${TRK.sim ? '' : ` · za ok. ${Math.max(1, soon)} min`}</small></div>
        ${tfStrip(names, P, d, leg.color)}
        ${tfAfter(it, board.leg)}
        ${tfBtns('Jadę dalej', 'Wysiadłem', 'ride')}`;
    }
    return `<div class="tf-row">${tfBd(leg)}<span class="tf-hd">${near ? 'Wysiadasz na następnej' : `Wysiadasz za ${left} ${plural(left, 'stację', 'stacje', 'stacji')}`}</span>${near && !TRK.sim ? `<span class="tf-pill o">za ${Math.max(1, soon)} min</span>` : ''}</div>
      <div class="tf-name">${tfE(tfBase(leg.to.name))}</div>
      ${tfStrip(names, P, d, leg.color)}
      ${tfAfter(it, board.leg)}
      ${near ? tfBtns('Jadę dalej', 'Wysiadłem', 'ride') : rail ? '' : tfRule(`Karta zostaje, aż wyjdziesz z ${tfVD(leg)}`)}`;
  }

  if (ph.kind === 'final') {
    const left = Math.max(0, route.total - d), fd = fmtDist(left);
    const prev = legs.slice().reverse().find((l) => !l.walk);
    const k = left > 60 ? 1 : 2;
    return `<div class="tf-row">${tfWb()}<span class="tf-hd">Idź do celu: ${tfE(destName)}</span>${prev ? '<span class="tf-pill">wysiadłeś</span>' : ''}</div>
      ${tfSteps([[prev ? `Wysiadłeś z ${prev.line} – ${tfBase(prev.to.name)}` : 'Start'], ['Idź pieszo do celu', left > 20 ? `jeszcze ${fd.v} ${fd.u}` : ''], [destName, fmtClock(it.end)]], k)}
      <div class="tf-row tf-bl"><span class="tf-big" style="font-size:30px">${fd.v} ${fd.u}</span><span class="tf-mut">${Math.max(1, Math.round(left / 80))} min pieszo · cel ${fmtClock(it.end)}</span></div>`;
  }

  // u celu
  const rides = legs.filter((l) => !l.walk).length;
  const dur = Math.max(1, Math.round(((TRK.doneAt || t) - (TRK.sim ? it.start.getTime() : Math.min(TRK.t0real || t, it.start.getTime()))) / 60000));
  const durTxt = dur >= 60 ? `${Math.floor(dur / 60)} h ${dur % 60} min` : `${dur} min`;
  const wl = tfWalkLen(it), wf = fmtDist(wl);
  return `<div class="tf-row"><span class="tf-flag">${tfIc('flag', '#08130b', 24, 2.6)}</span><div class="tf-f"><b style="font-size:22px">Jesteś u celu</b><div class="tf-mut">${tfE(destName)} · ${fmtClock(new Date(TRK.doneAt || t))}</div></div></div>
    <div class="tf-row tf-tiles"><div class="tf-box"><b>${durTxt}</b><small>w podróży</small></div><div class="tf-box"><b>${Math.max(0, rides - 1)}</b><small>${plural(Math.max(0, rides - 1), 'przesiadka', 'przesiadki', 'przesiadek')}</small></div><div class="tf-box"><b>${wf.v} ${wf.u}</b><small>pieszo</small></div></div>
    ${tfRule('Koniec tylko u celu albo gdy sam zakończysz')}`;
}

/* ---------- Górna wyspa ---------- */

function tfTop(ph, d, t) {
  const it = TRK.it, legs = it.legs;
  const cur = trkLegNow(ph);
  const short = (l) => { const s = String(l || '•'); return s.length > 5 ? s.split(/\s+/)[0].slice(0, 5) : s; };
  const items = legs.map((l, k) => {
    const st = k < cur ? ' done' : k === cur && ph.kind !== 'done' ? ' now' : '';
    const top = l.walk ? `<span class="tf-lb">${tfIc('walk', '#f2f2f7', 13)}</span>` : `<span class="tf-lb" style="background:${l.color}">${tfVeh(l.mode, '#fff', 12)}${tfE(short(l.line))}</span>`;
    return `<div class="tf-leg${st}">${top}<small>${l.walk ? Math.max(1, Math.round(l.dur / 60)) + ' min' : fmtClock(l.start)}</small></div><span class="tf-ln"></span>`;
  }).join('');
  const pct = ph.kind === 'done' ? 100 : Math.round(clamp(d / Math.max(1, TRK.route.total), 0, 1) * 100);
  const name = state.trackDest?.name || it.station || legs[legs.length - 1].to.name || 'cel';
  const left = it.end.getTime() - t;
  return `<div class="tf-legs">${items}<div class="tf-leg">${tfIc('flag', '#30d158', 18)}<small>${fmtClock(it.end)}</small></div></div>
    <div class="tf-isr"><span>Do <b>${tfE(name)}</b> · ${ph.kind === 'done' ? 'na miejscu' : `cel ${fmtClock(it.end)}${left > 0 ? ' · ' + tfIn(left) : ''}`}</span><b>${pct}%</b></div>
    <div class="tf-bar"><i style="width:${pct}%"></i></div>`;
}

/* ---------- Spięcie z kartą podróży ---------- */

function tfRender() {
  if (!TRK.on) return;
  const card = $('#trk'), top = $('#trk-top');
  card.classList.add('film'); top.classList.add('film');
  let box = $('#tf'); if (!box) { box = document.createElement('div'); box.id = 'tf'; card.appendChild(box); }
  let tb = $('#tf-top'); if (!tb) { tb = document.createElement('div'); tb.id = 'tf-top'; top.appendChild(tb); }
  const t = trkNow(), d = TRK.d, ph = trkPhase(d, t);
  if (ph.kind === 'done' && !TRK.doneAt) TRK.doneAt = t;
  const html = tfCard(ph, d, t);
  if (html !== TF.key) { TF.key = html; box.innerHTML = html; }
  const th = tfTop(ph, d, t);
  if (th !== TF.topKey) { TF.topKey = th; tb.innerHTML = th; }
  $('#trk-ask').hidden = true;
}

function tfAnswer(kind, yes) {
  if (!TRK.on) return;
  const ph = trkPhase(TRK.d, trkNow());
  if (kind === 'board' && (ph.kind === 'walk' || ph.kind === 'wait')) TRK.ask = { k: 'board', ph };
  else if (kind === 'ride' && ph.kind === 'ride') TRK.ask = { k: 'ride', ph };
  else return;
  try { navigator.vibrate && navigator.vibrate(20); } catch {}
  trkAnswer(yes);
  TF.key = ''; tfRender();
}

$('#trk').addEventListener('click', (e) => {
  const b = e.target.closest('#tf button');
  if (!b) return;
  e.stopPropagation();
  if (b.dataset.a === 'undo') {
    const ph = trkPhase(TRK.d, trkNow());
    if (ph.kind === 'ride') {
      const k = ph.board.leg;
      TRK.boarded.delete(k); TRK.undo.add(k); delete TRK.boardT[k];
      TRK.floor = 0; TRK.d = Math.min(TRK.d, ph.board.at - 1);
      toast('Cofnięte – czekasz dalej');
      setTimeout(() => TRK.undo.delete(k), 120000);
    }
    TF.key = ''; tfRender();
    return;
  }
  tfAnswer(b.dataset.a, b.dataset.y === '1');
}, true);
/* ---------- Menu po dotknięciu wyspy u góry lub karty na dole ---------- */
// dotknięcie nie oddala już mapy – pokazuje przyciski (styl mapy, cała trasa, moja pozycja, koniec)
const TFI = {
  sat: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5M12 3.5C9.4 5.9 8.2 8.7 8.2 12s1.2 6.1 3.8 8.5"/></svg>',
  all: '<svg viewBox="0 0 24 24"><path d="M4 7.5 9 5l6 2.5 5-2.5v11.5L15 19l-6-2.5-5 2.5zM9 5v11.5M15 7.5V19"/></svg>',
  me: '<svg viewBox="0 0 24 24"><path d="M20.5 3.5 3.8 10.6l7 2.6 2.6 7z" class="fill"/></svg>',
  end: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};
function tfMenu(show, from) {
  let m = $('#tf-menu');
  if (!m) {
    m = document.createElement('div'); m.id = 'tf-menu'; m.className = 'tf-menu'; m.hidden = true;
    document.body.appendChild(m);
    m.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      e.stopPropagation();
      const a = b.dataset.m;
      if (a === 'sat') { if (typeof setSatellite === 'function') setSatellite(!(typeof SAT !== 'undefined' && SAT.on)); setTimeout(() => TRK.on && trkFollow(true), 350); tfMenu(true, TF.menuFrom); return; }
      tfMenu(false);
      if (a === 'all') trkOverview();
      else if (a === 'me') { TRK.dragT = 0; trkFollow(true); }
      else if (a === 'end') { if (confirm('Zakończyć podróż?')) stopTracking(); }
    });
  }
  clearTimeout(TF.menuT);
  if (show === undefined) show = m.hidden || TF.menuFrom !== from;
  if (!show || !TRK.on) { m.hidden = true; document.body.classList.remove('tfm-top'); return; }
  TF.menuFrom = from;
  const sat = typeof SAT !== 'undefined' && SAT.on;
  m.innerHTML = `
    <button data-m="sat" class="${sat ? 'on' : ''}"><span class="ic">${TFI.sat}</span><small>${sat ? 'Zwykła mapa' : 'Satelita'}</small></button>
    <button data-m="all"><span class="ic">${TFI.all}</span><small>Cała trasa</small></button>
    <button data-m="me"><span class="ic">${TFI.me}</span><small>Moja pozycja</small></button>
    <button data-m="end" class="end"><span class="ic">${TFI.end}</span><small>Zakończ</small></button>`;
  m.classList.toggle('low', from === 'card');
  if (from === 'card') { const r = $('#trk').getBoundingClientRect(); m.style.top = 'auto'; m.style.bottom = Math.round(window.innerHeight - r.top + 8) + 'px'; }
  else { const r = $('#trk-top').getBoundingClientRect(); m.style.bottom = 'auto'; m.style.top = Math.round(r.bottom + 8) + 'px'; }
  m.hidden = false;
  document.body.classList.toggle('tfm-top', from !== 'card');
  TF.menuT = setTimeout(() => tfMenu(false), 8000);
}
$('#trk-top').removeEventListener('click', trkOverview);
$('#trk-top').addEventListener('click', (e) => { e.stopPropagation(); tfMenu(undefined, 'top'); });
$('#trk').addEventListener('click', (e) => {
  if (TRK.lp) return;
  if (e.target.closest('#tf') && !e.target.closest('button')) tfMenu(undefined, 'card');
});
// dotknięcie mapy chowa menu
setTimeout(function hookMenu() {
  if (!state.map) return setTimeout(hookMenu, 300);
  state.map.on('click', () => tfMenu(false));
  state.map.on('dragstart', () => tfMenu(false));
}, 300);

// symulacja: bez oddalania do całej trasy – kamera od początku jedzie za Tobą
{
  const baseOv = trkOverview;
  let quiet = false;
  trkOverview = function () { if (quiet) return; return baseOv.apply(this, arguments); };
  const baseStart = startTracking;
  startTracking = function (it, sim) {
    if (!sim) return baseStart.apply(this, arguments);
    quiet = true;
    try { baseStart.apply(this, arguments); } finally { setTimeout(() => { quiet = false; }, 200); }
    TRK.dragT = 0;
    setTimeout(() => { if (TRK.on) trkFollow(true); }, 120);
  };
  const baseAns = trkAnswer;
  trkAnswer = function () {
    if (!TRK.sim) return baseAns.apply(this, arguments);
    quiet = true;
    try { return baseAns.apply(this, arguments); } finally { quiet = false; }
  };
}

// mała mapka nie jest już potrzebna – mapa główna prowadzi
trkMini = function () {};
trkMiniHide = function () {};

{
  const base = trkRender;
  trkRender = function () { base(); try { tfRender(); } catch (e) { console.warn(e); } };
  const baseStop = stopTracking;
  stopTracking = function (...a) { tfMenu(false); TF.key = ''; TF.topKey = ''; TRK.doneAt = 0; return baseStop.apply(this, a); };
}
