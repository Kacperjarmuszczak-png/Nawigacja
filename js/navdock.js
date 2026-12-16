'use strict';

/* =========================================================
   Styl nawigacji „Oś na dole” (projekt 5+10 F):
   karta na dole — prędkość, bieżący manewr, pozioma oś
   kolejnych manewrów aż do celu, przyjazd i „Zakończ”
   ========================================================= */

const FD = { key: '', last: 0 };

function fdShort(s) {
  switch (s.type) {
    case 'arrive': return 'cel';
    case 'board': return `${VEH[s.veh]?.n || 'Linia'} ${s.line || ''}`.trim();
    case 'alight': return 'wysiądź';
    case 'depart': return 'start';
    case 'roundabout': case 'rotary': case 'roundabout turn': return s.exit ? `${s.exit}. zjazd` : 'rondo';
    case 'exit roundabout': case 'exit rotary': return 'zjazd';
    case 'merge': return 'włącz się';
    case 'fork': return s.mod && s.mod.includes('left') ? 'trzymaj lewej' : s.mod && s.mod.includes('right') ? 'trzymaj prawej' : 'prosto';
  }
  if (s.mod === 'uturn') return 'zawróć';
  return DIR[s.mod] || 'prosto';
}

function fdIcon(s) {
  const d = describe(s);
  return svgIcon(['board', 'alight'].includes(s.type) ? d.icon : iconFor(s));
}

function fdUpdate() {
  const nav = state.nav, route = state.route;
  if (!nav || !route || !route.steps || !route.steps.length || !$('#nav').classList.contains('ns-dock')) return;
  const steps = route.steps, d = nav.d;
  let j = steps.findIndex((s, k) => k > 0 && s.at > d + 2);
  if (j < 0) j = steps.length - 1;
  const last = steps.length - 1;

  // bieżący manewr
  const src = $('#nav-icon'), ic = $('#fd-ic');
  if (ic.innerHTML !== src.innerHTML) { ic.innerHTML = src.innerHTML; ic.classList.toggle('rb', src.classList.contains('rb')); }
  $('#fd-dist').textContent = `${$('#nav-dist-v').textContent} ${$('#nav-dist-u').textContent}`;
  const instr = [$('#nav-instr').textContent, $('#nav-street').textContent].filter(Boolean).join(' · ');
  if ($('#fd-instr').textContent !== instr) $('#fd-instr').textContent = instr;

  // oś: bieżący + 2 kolejne + cel
  const idx = [j, j + 1, j + 2].filter((k) => k <= last);
  if (idx[idx.length - 1] !== last) idx.push(last);
  const items = idx.map((k, n) => {
    const s = steps[k];
    return `<div class="fd-st${n === 0 ? ' now' : ''}${k === last ? ' end' : ''}"><i>${fdIcon(s)}</i><b>${fmtDist(Math.max(0, s.at - d)).s}</b><small>${n === 0 ? 'teraz' : fdShort(s)}</small></div>`;
  });
  const html = items.join('<span class="fd-ln"></span>');
  if (html !== FD.key) { FD.key = html; $('#fd-axis').innerHTML = html; }

  // przyjazd
  $('#fd-eta').textContent = $('#nav-eta').textContent;
  $('#fd-rest').textContent = `${$('#nav-rtime').textContent} ${$('#nav-rtime-u').textContent} · ${$('#nav-rdist').textContent} ${$('#nav-rdist-u').textContent}`;

  // bieżąca ulica / linia
  const cur = $('#nav-current'), st = $('#fd-street');
  if (st.textContent !== cur.textContent) st.textContent = cur.textContent;
  st.classList.toggle('off', cur.classList.contains('off'));
  fdSpeed();
}

function fdSpeed() {
  const box = $('#speed-box'), sp = $('#fd-speed');
  const show = !box.hidden;
  sp.hidden = !show;
  if (!show) return;
  $('#fd-kmh').textContent = $('#speed-now-v').textContent;
  const lim = !$('#speed-limit').hidden ? $('#speed-limit-v').textContent : '';
  $('#fd-lim').textContent = lim ? `km/h · ${lim}` : 'km/h';
  sp.classList.toggle('over', box.classList.contains('over'));
}

$('#fd-end').addEventListener('click', () => stopNav());

function fdLoop() {
  requestAnimationFrame(fdLoop);
  if (!state.nav || $('#nav').hidden) return;
  const now = performance.now();
  if (now - FD.last < 300) return;
  FD.last = now;
  try { fdUpdate(); } catch (e) { console.warn(e); }
}
requestAnimationFrame(fdLoop);

{
  const base = updateNavUi;
  updateNavUi = function () { base(); try { fdUpdate(); } catch (e) { console.warn(e); } };
  const baseStart = startNav;
  startNav = function (sim) { FD.key = ''; baseStart(sim); requestAnimationFrame(() => { fdUpdate(); placePuck(); }); };
}
