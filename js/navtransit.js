'use strict';

/* =========================================================
   Prowadzenie komunikacją (projekty 4 + 8):
   u góry pasek linii z przystankami i pozycją pojazdu,
   na dole przyjazd do celu, a przystanek przed wysiadką
   duży alarm „Wysiadaj” z głosem i wibracją
   ========================================================= */

const TR = { key: '', alarmed: new Set(), last: 0 };

const trOn = () => $('#nav').classList.contains('ns-transit');
const trSvg = (k) => svgIcon(k).replace('<svg ', '<svg aria-hidden="true" ');

// Faza podróży w miejscu d: jazda (board..alight) albo dojście/czekanie przed kolejnym wsiadaniem
function trPhase(route, it, d) {
  const steps = route.steps;
  for (let k = 0; k < steps.length; k++) {
    const b = steps[k];
    if (b.type !== 'board') continue;
    const a = steps[k + 1];
    if (d < b.at - 2) return { kind: 'walk', board: b, leg: it.legs[b.leg] };
    if (d < a.at - 2) return { kind: 'ride', board: b, alight: a, leg: it.legs[b.leg] };
  }
  return { kind: 'final' };
}

function trMin(ms) { return Math.max(0, Math.round(ms / 60000)); }

function trUpdate() {
  const nav = state.nav, route = state.route, it = state.trip;
  if (!nav || !route || route.mode !== 'transit' || !it || !trOn()) return;
  const d = nav.d, ph = trPhase(route, it, d);
  const badge = $('#ptr-badge');

  if (ph.kind === 'ride') {
    const { board, alight, leg } = ph;
    const pos = [board.at, ...alight.stopsAt];
    const names = [leg.from.name, ...leg.stops.map((s) => s.name), leg.to.name];
    const times = [leg.start, ...leg.stops.map((s) => s.time), leg.end];
    const n = pos.length;
    let nx = pos.findIndex((p) => p > d + 15);
    if (nx < 0) nx = n - 1;
    const left = n - nx;
    badge.innerHTML = `${trSvg(VEH[leg.mode]?.i || 'bus')}<b>${escapeHtml(leg.line || '•')}</b>`;
    badge.style.setProperty('--c', leg.color);
    badge.hidden = false;
    $('#ptr-t1').textContent = left <= 1 ? `Wysiadasz: ${leg.to.name}` : `Następny: ${names[nx]}`;
    $('#ptr-t2').textContent = left <= 1 ? `${VEH[leg.mode]?.n || 'Linia'} ${leg.line} · ${fmtClock(leg.end)}` : `Wysiadka: ${leg.to.name} · ${fmtClock(leg.end)}`;
    $('#ptr-n').textContent = String(left);
    $('#ptr-nu').textContent = left === 1 ? 'przyst.' : 'przyst.';

    // pasek: kropki przystanków (proporcjonalnie), wypełnienie do pozycji pojazdu
    let i = 0;
    while (i < n - 2 && pos[i + 1] <= d) i++;
    const f = n > 1 ? clamp((i + clamp((d - pos[i]) / Math.max(1, pos[i + 1] - pos[i]), 0, 1)) / (n - 1), 0, 1) : 1;
    const dots = names.map((_, k) => `<i class="${k < nx ? 'done' : ''}${k === n - 1 ? ' end' : ''}" style="left:${(k / Math.max(1, n - 1)) * 100}%"></i>`).join('');
    const key = `${board.leg}|${nx}|${n}`;
    const strip = $('#ptr-strip');
    if (TR.key !== key) {
      TR.key = key;
      strip.style.setProperty('--c', leg.color);
      strip.classList.toggle('dense', n > 14);
      strip.innerHTML = `<div class="ptr-line"><div class="ptr-fill"></div>${dots}<span class="ptr-veh">${trSvg(VEH[leg.mode]?.i || 'bus')}</span></div>
        <div class="ptr-labels"><span>${escapeHtml(leg.from.name)}</span><b>${escapeHtml(names[nx])}</b><em>${escapeHtml(leg.to.name)}</em></div>`;
    }
    strip.hidden = false;
    strip.style.setProperty('--f', (f * 100).toFixed(1) + '%');

    // alarm: następny przystanek to wysiadka
    const ak = board.leg;
    if (left === 1 && !TR.alarmed.has(ak)) {
      TR.alarmed.add(ak);
      trAlarm(it, ph, times[n - 1]);
    }
  } else {
    const strip = $('#ptr-strip');
    strip.hidden = true;
    TR.key = '';
    const walkTo = ph.kind === 'walk' ? ph.board : null;
    const leftM = Math.max(0, (walkTo ? walkTo.at : route.total) - d);
    $('#ptr-n').textContent = fmtDist(leftM).v;
    $('#ptr-nu').textContent = fmtDist(leftM).u;
    badge.innerHTML = trSvg('walk');
    badge.style.setProperty('--c', 'rgba(255,255,255,0.14)');
    if (walkTo) {
      const leg = ph.leg, near = leftM < 40;
      const mins = nav.sim ? null : trMin(leg.start - Date.now());
      $('#ptr-t1').textContent = near ? `Czekaj na ${leg.line} → ${leg.headsign || leg.to.name}` : `Idź do: ${leg.from.name}`;
      $('#ptr-t2').textContent = `${VEH[leg.mode]?.n || 'Linia'} ${leg.line} odjeżdża ${fmtClock(leg.start)}${mins != null ? ` · za ${mins} min` : ''}${leg.track ? ' · ' + fmtTrack(leg.track) : ''}`;
      if (near) { badge.innerHTML = `${trSvg(VEH[leg.mode]?.i || 'bus')}<b>${escapeHtml(leg.line || '•')}</b>`; badge.style.setProperty('--c', leg.color); }
    } else {
      $('#ptr-t1').textContent = nav.arrived ? 'Jesteś u celu' : `Idź do celu`;
      $('#ptr-t2').textContent = state.dest?.name || it.station || '';
    }
  }

  // dolny pasek
  const eta = fmtClock(it.end);
  $('#ptr-eta').textContent = nav.arrived ? 'Na miejscu' : eta;
  $('#ptr-sub').textContent = `przyjazd do celu · ${$('#nav-rtime').textContent} ${$('#nav-rtime-u').textContent} · ${$('#nav-rdist').textContent} ${$('#nav-rdist-u').textContent}`;

  // alarm znika po wyjściu z pojazdu
  const al = $('#ptr-alarm');
  if (!al.hidden && +al.dataset.leg >= 0 && !(ph.kind === 'ride' && ph.board.leg === +al.dataset.leg)) trAlarmClose();
}

function trAlarm(it, ph, at) {
  const { leg } = ph;
  const al = $('#ptr-alarm');
  al.dataset.leg = ph.board.leg;
  $('#ptr-al-name').textContent = `Wysiadaj na ${leg.to.name.replace(/\s+\d{1,3}[a-z]?$/i, '')}`;
  const mins = state.nav?.sim ? null : trMin(leg.end - Date.now());
  $('#ptr-al-sub').textContent = `${VEH[leg.mode]?.n || 'Linia'} ${leg.line}${mins != null ? ` · za ok. ${Math.max(1, mins)} min` : ''} · ${fmtClock(at)}`;
  // co dalej: przesiadka albo dojście do celu
  const rest = it.legs.slice(ph.board.leg + 1);
  const nextRide = rest.find((l) => !l.walk);
  const walk = rest[0] && rest[0].walk ? rest[0] : null;
  const chips = [];
  if (walk) chips.push(`Pieszo ${Math.max(1, Math.round(walk.dur / 60))} min`);
  if (nextRide) chips.push(`Przesiadka: ${nextRide.line} o ${fmtClock(nextRide.start)}`);
  chips.push(settings.voice ? 'Głos + wibracja' : 'Wibracja');
  $('#ptr-al-chips').innerHTML = chips.map((c) => `<span>${escapeHtml(c)}</span>`).join('');
  $('#ptr-al-next').innerHTML = nextRide
    ? `${trSvg(VEH[nextRide.mode]?.i || 'bus')}<span>Potem ${escapeHtml(nextRide.line)} z ${escapeHtml(nextRide.from.name)}</span><b>${fmtClock(nextRide.start)}</b>`
    : `${trSvg('walk')}<span>Potem ${walk ? Math.max(1, Math.round(walk.dur / 60)) + ' min pieszo' : 'jesteś'} do celu</span><b>${fmtClock(it.end)}</b>`;
  al.hidden = false;
  try { navigator.vibrate && navigator.vibrate([350, 150, 350, 150, 350]); } catch {}
}
function trAlarmClose() { const al = $('#ptr-alarm'); al.hidden = true; al.dataset.leg = '-1'; }

$('#ptr-al-ok').addEventListener('click', trAlarmClose);
$('#ptr-alarm').addEventListener('click', (e) => { if (e.target === e.currentTarget) trAlarmClose(); });
$('#ptr-end').addEventListener('click', () => stopNav());
$('#ptr-more').addEventListener('click', () => setIsland(true));

function trLoop() {
  requestAnimationFrame(trLoop);
  if (!state.nav || $('#nav').hidden || !trOn()) return;
  const now = performance.now();
  if (now - TR.last < 250) return;
  TR.last = now;
  try { trUpdate(); } catch (e) { console.warn(e); }
}
requestAnimationFrame(trLoop);

{
  const baseStart = startNav;
  startNav = function (sim) {
    TR.key = ''; TR.alarmed = new Set(); trAlarmClose();
    $('#nav').classList.toggle('ns-transit', !!state.route && state.route.mode === 'transit');
    baseStart(sim);
    requestAnimationFrame(() => { trUpdate(); placePuck(); });
  };
  const baseStop = stopNav;
  stopNav = function (...a) { trAlarmClose(); $('#nav').classList.remove('ns-transit'); return baseStop.apply(this, a); };
}
