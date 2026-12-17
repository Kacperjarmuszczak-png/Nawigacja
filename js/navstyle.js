'use strict';

/* =========================================================
   Style ekranu nawigacji (5 wariantów) i kafelek manewru w rogu
   z podglądem skrzyżowania w perspektywie
   ========================================================= */

const NAV_STYLES = [
  { k: 'petal', n: 'Petal', d: 'Niebieski baner, podgląd skrzyżowania i biały panel' },
  { k: 'dock', n: 'Oś na dole', d: 'Prędkość, manewr i kolejne skręty w karcie na dole' },
  { k: 'corner', n: 'Narożnik', d: 'Mały kafelek z podglądem skrzyżowania w lewym rogu' },
  { k: 'compact', n: 'Kompakt', d: 'Niewielka karta skrętu po lewej, reszta to mapa' },
  { k: 'pill', n: 'Pigułka', d: 'Jedna cienka belka u góry' },
  { k: 'zen', n: 'Zen', d: 'Prawie sama mapa, skręt przy dolnej krawędzi' },
  { k: 'classic', n: 'Klasyczny', d: 'Duża karta na całą szerokość' },
];
// jeden styl nawigacji: „Oś na dole” (wybór stylów usunięty)
let navStyle = 'petal';

function applyNavStyle() {
  const el = $('#nav');
  NAV_STYLES.forEach((s) => el.classList.toggle('ns-' + s.k, s.k === navStyle));
  document.querySelectorAll('#nav-styles .ns-opt').forEach((b) => b.classList.toggle('active', b.dataset.k === navStyle));
  if (state.nav) requestAnimationFrame(() => { if (typeof placePuck === 'function') placePuck(); });
}
function setNavStyle(k) {
  navStyle = k;
  store.set('navStyle', k);
  applyNavStyle();
  tile.key = '';
}

applyNavStyle();

/* ---------------- Kafelek manewru ---------------- */

const tile = { key: '', icon: null, step: null, j: -1, last: 0, dist: 0, leg: 1 };

function currentStep() {
  const nav = state.nav, route = state.route;
  if (!nav || !route || !route.steps || !route.steps.length) return null;
  const steps = route.steps, d = nav.d;
  let j = steps.findIndex((s, k) => k > 0 && s.at > d + 2);
  if (j < 0) j = steps.length - 1;
  const prevAt = j > 0 ? steps[j - 1].at : 0;
  return { j, s: steps[j], dist: Math.max(0, steps[j].at - d), leg: Math.max(1, steps[j].at - prevAt) };
}

function updateTile() {
  if (navStyle !== 'corner' || !state.nav) return;
  const c = currentStep();
  if (!c) return;
  const desc = describe(c.s);
  const key = c.j + '|' + desc.title;
  if (key !== tile.key) {
    tile.key = key;
    const hasName = desc.title && desc.title !== desc.verb;
    $('#mt-cap').textContent = hasName ? desc.label : 'Następny manewr';
    $('#mt-name').textContent = hasName ? desc.title : desc.verb;
  }
  const src = $('#nav-icon');
  if (src.innerHTML !== tile.icon) {
    tile.icon = src.innerHTML;
    $('#mt-ic').innerHTML = tile.icon;
    $('#mt-ic').classList.toggle('rb', src.classList.contains('rb'));
  }
  const f = fmtDist(c.dist);
  $('#mt-dist').textContent = f.s;
  $('#mt-bar').style.width = `${clamp(100 - (c.dist / Math.min(c.leg, 800)) * 100, 3, 100)}%`;
  Object.assign(tile, { step: c.s, j: c.j, dist: c.dist, leg: c.leg });
}

// małe okno: duża ikona manewru (rondo z numerem zjazdu, skręt, zjazd…), odświeżana na bieżąco
function drawTile() {
  requestAnimationFrame(drawTile);
  if (navStyle !== 'corner' || !state.nav || $('#nav').hidden) return;
  const now = performance.now();
  if (now - tile.last < 200) return;
  tile.last = now;
  updateTile();
}
requestAnimationFrame(drawTile);

{
  const base = updateNavUi;
  updateNavUi = function () { base(); try { updateTile(); } catch (e) { console.warn(e); } };
  const baseStart = startNav;
  startNav = function (sim) { tile.key = ''; tile.icon = null; baseStart(sim); applyNavStyle(); };
}
