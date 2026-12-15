'use strict';

/* =========================================================
   Style ekranu nawigacji (5 wariantów) i kafelek manewru w rogu
   z podglądem skrzyżowania w perspektywie
   ========================================================= */

const NAV_STYLES = [
  { k: 'corner', n: 'Narożnik', d: 'Mały kafelek z podglądem skrzyżowania w lewym rogu' },
  { k: 'compact', n: 'Kompakt', d: 'Niewielka karta skrętu po lewej, reszta to mapa' },
  { k: 'pill', n: 'Pigułka', d: 'Jedna cienka belka u góry' },
  { k: 'zen', n: 'Zen', d: 'Prawie sama mapa, skręt przy dolnej krawędzi' },
  { k: 'classic', n: 'Klasyczny', d: 'Duża karta na całą szerokość' },
];
let navStyle = store.get('navStyle', 'corner');
if (!NAV_STYLES.some((s) => s.k === navStyle)) navStyle = 'corner';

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

// miniatury w ustawieniach
$('#nav-styles').innerHTML = NAV_STYLES.map((s) => `
  <button class="ns-opt" data-k="${s.k}">
    <span class="ns-prev p-${s.k}"><i class="a"></i><i class="b"></i><i class="c"></i></span>
    <b>${s.n}</b><small>${s.d}</small>
  </button>`).join('');
document.querySelectorAll('#nav-styles .ns-opt').forEach((b) => b.addEventListener('click', () => setNavStyle(b.dataset.k)));
$('#nav-style').addEventListener('click', () => {
  const i = NAV_STYLES.findIndex((s) => s.k === navStyle);
  const next = NAV_STYLES[(i + 1) % NAV_STYLES.length];
  setNavStyle(next.k);
  toast(`Styl: ${next.n}`, 1400);
});
applyNavStyle();

/* ---------------- Kafelek manewru ---------------- */

const tile = { key: '', step: null, j: -1, last: 0, dist: 0, leg: 1 };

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
    $('#mt-ic').innerHTML = $('#nav-icon').innerHTML;
  }
  const f = fmtDist(c.dist);
  $('#mt-dist').textContent = f.s;
  $('#mt-bar').style.width = `${clamp(100 - (c.dist / Math.min(c.leg, 800)) * 100, 3, 100)}%`;
  Object.assign(tile, { step: c.s, j: c.j, dist: c.dist, leg: c.leg });
}

// rysowanie: skrzyżowanie widziane zza auta, trasa świeci, boczne drogi przygaszone
function drawTile() {
  requestAnimationFrame(drawTile);
  if (navStyle !== 'corner' || !state.nav || $('#nav').hidden) return;
  const now = performance.now();
  if (now - tile.last < 66) return; // ~15 kl./s wystarcza i oszczędza baterię
  tile.last = now;
  updateTile();
  const cv = $('#mt-cv'), route = state.route, nav = state.nav, s = tile.step;
  if (!cv || !route || !s) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);

  // układ lokalny: auto w (0,0), oś Y do przodu według kierunku jazdy
  const ahead = Math.min(tile.dist, 70);           // skrzyżowanie podjeżdża, gdy się zbliżamy
  const carD = Math.max(0, s.at - ahead);
  const pc = pointAt(route, carD);
  const h = bearingAt(route, Math.max(0, carD - 8), carD + 8);
  const sin = Math.sin(h), cos = Math.cos(h);
  const local = (x, y) => { const dx = x - pc.x, dy = y - pc.y; return [dx * cos - dy * sin, dx * sin + dy * cos]; };
  // perspektywa: kamera 26 m za autem, nisko
  const CAM = 26, F = W * 0.95, HZ = H * 0.12, GY = H * 0.86;
  const proj = (lx, ly) => {
    const z = Math.max(4, ly + CAM);
    return [W / 2 + (lx * F) / z, HZ + ((GY - HZ) * CAM) / z, F / z];
  };
  // jezdnia jako jeden wypełniony pas (lewa i prawa krawędź w perspektywie)
  const road = (pts, width, style) => {
    pts = pts.filter((p) => p[1] > -CAM + 6);
    if (pts.length < 2) return;
    const L = [], R = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
      let dx = q[0] - o[0], dy = q[1] - o[1];
      const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
      L.push(proj(p[0] - dy * width / 2, p[1] + dx * width / 2));
      R.push(proj(p[0] + dy * width / 2, p[1] - dx * width / 2));
    }
    g.beginPath();
    L.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    for (let i = R.length - 1; i >= 0; i--) g.lineTo(R[i][0], R[i][1]);
    g.closePath(); g.fillStyle = style; g.fill();
  };
  const line = (pts, px, style, glow) => {
    pts = pts.filter((p) => p[1] > -CAM + 6);
    if (pts.length < 2) return;
    g.beginPath();
    pts.forEach((p, i) => { const q = proj(p[0], p[1]); if (i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); });
    g.lineWidth = px; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = style;
    g.shadowColor = glow || 'transparent'; g.shadowBlur = glow ? 14 : 0; g.stroke(); g.shadowBlur = 0;
  };
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#30d158';
  // boczne drogi skrzyżowania z kierunków OSRM (stopnie od północy)
  const pi = pointAt(route, s.at), [ix, iy] = local(pi.x, pi.y);
  for (const b of s.roads || []) {
    const rad = (b * Math.PI) / 180 - h;
    const pts = [];
    for (let t = 0; t <= 90; t += 6) pts.push([ix + Math.sin(rad) * t, iy + Math.cos(rad) * t]);
    road(pts, 8, 'rgba(255,255,255,0.10)');
  }
  // trasa: przed manewrem i za nim
  const pts = [];
  for (let dd = Math.max(0, carD - 12); dd <= Math.min(route.total, s.at + 110); dd += 3) { const p = pointAt(route, dd); pts.push(local(p.x, p.y)); }
  road(pts, 9, 'rgba(255,255,255,0.14)');
  road(pts, 3, accent + '55');
  line(pts, 3, accent, accent);
  // gradient podłogi i mgła u horyzontu
  // daleki plan rozpływa się w tle kafelka
  g.globalCompositeOperation = 'destination-out';
  const fog = g.createLinearGradient(0, 0, 0, H * 0.5);
  fog.addColorStop(0, 'rgba(0,0,0,1)'); fog.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fog; g.fillRect(0, 0, W, H * 0.5);
  g.globalCompositeOperation = 'source-over';
  const floor = g.createRadialGradient(W / 2, H * 1.05, 4, W / 2, H * 1.05, H * 0.7);
  floor.addColorStop(0, accent + '66'); floor.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = floor; g.fillRect(0, 0, W, H);
  // auto (strzałka)
  const [cx, cy] = proj(0, 0);
  g.save(); g.translate(cx, cy); g.scale(1, 0.62);
  g.beginPath(); g.moveTo(0, -15); g.lineTo(11, 9); g.lineTo(0, 4); g.lineTo(-11, 9); g.closePath();
  g.fillStyle = '#fff'; g.shadowColor = accent; g.shadowBlur = 16; g.fill();
  g.restore();
}
requestAnimationFrame(drawTile);

{
  const base = updateNavUi;
  updateNavUi = function () { base(); try { updateTile(); } catch (e) { console.warn(e); } };
  const baseStart = startNav;
  startNav = function (sim) { tile.key = ''; baseStart(sim); applyNavStyle(); };
}
