/* Pogoda na ekranie startowym: animacja spływająca od góry ekranu (deszcz, śnieg, burza, mgła,
   chmury, słońce, gwiazdy) pod przyciskami oraz rysowana ikona w osobnej kapsułce. */

// Ikony rysowane w SVG – emoji mgły na iPhonie to kwadratowy obrazek. Bez gradientów z id, bo ikona występuje na stronie kilka razy.
function wxIcon(code, day) {
  const cloud = (y, f) => `<path d="M7.2 ${17 + y}a4.1 4.1 0 0 1-.5-8.2 5.6 5.6 0 0 1 10.8-.9 4.6 4.6 0 0 1 .1 9.1z" fill="${f}"/>`;
  const rays = (cx, cy, r) => [...Array(8)].map((_, i) => {
    const a = i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
    return `<path d="M${(cx + c * (r + 1.8)).toFixed(1)} ${(cy + s * (r + 1.8)).toFixed(1)}L${(cx + c * (r + 3.6)).toFixed(1)} ${(cy + s * (r + 3.6)).toFixed(1)}"/>`;
  }).join('');
  const sun = (cx, cy, r) => `<g class="wi-sun" style="transform-origin:${cx}px ${cy}px" stroke="#ffc21f" stroke-width="1.8">${rays(cx, cy, r)}</g><circle cx="${cx}" cy="${cy}" r="${r}" fill="#ffc21f"/>`;
  const moon = (t) => `<path transform="${t}" d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z" fill="#ffd76a"/>`;
  const drops = (n) => `<g stroke="#4aa8ff" stroke-width="1.9">${[...Array(n)].map((_, i) => `<path class="wi-drop" style="animation-delay:${-i * 0.35}s" d="M${8.5 + i * 7 / Math.max(1, n - 1)} 18l-1 3"/>`).join('')}</g>`;
  const k = nwxKind(code, 0, 0);
  let s;
  if (k === 'clear') s = day ? sun(12, 12, 4.8) : moon('');
  else if (k === 'fog') s = cloud(-4.5, '#c9d1de') + '<g class="wi-fog" stroke="#9fb0c8" stroke-width="1.9"><path d="M5 16.2h12"/><path d="M8 19.8h11"/></g>';
  else if (k === 'rain') s = cloud(-2.5, '#aebbd0') + drops(code <= 57 || code === 61 || code === 80 ? 2 : 3);
  else if (k === 'snow') s = cloud(-2.5, '#c3cede') + '<g fill="#8fd0ff"><circle class="wi-drop" cx="8" cy="19.5" r="1.3"/><circle class="wi-drop" style="animation-delay:-.4s" cx="12" cy="20.8" r="1.3"/><circle class="wi-drop" style="animation-delay:-.8s" cx="16" cy="19.5" r="1.3"/></g>';
  else if (k === 'storm') s = cloud(-2.5, '#8f9db5') + '<path d="M12.8 12.6 9.6 17.6h2.6l-1 4.2 4-5.6h-2.7l1.4-3.6z" fill="#ffc21f"/>';
  else if (code <= 2) s = (day ? sun(8.6, 8.6, 3.3) : moon('translate(-1 -1) scale(.62)')) + cloud(1.6, '#cfd8e6');
  else s = `<g transform="translate(5.6 -2.4) scale(.78)">${cloud(0, '#8d9bb3')}</g>` + cloud(1.6, '#cfd8e6');
  return `<svg class="wx-ic" viewBox="0 0 24 24" stroke="none" aria-hidden="true">${s}</svg>`;
}

const HWX = { on: store.get('homeWx', true), cv: null, ctx: null, raf: 0, kind: 'none', k: 0, day: true, code: null, parts: [], last: 0, w: 0, h: 0, fade: 0, flash: 0, next: 0 };
const hwxReduce = matchMedia('(prefers-reduced-motion: reduce)');
const hwxLight = matchMedia('(prefers-color-scheme: light)');

// wołane po pobraniu pogody (app.js)
function homeWx(code, day) {
  HWX.code = code; HWX.day = !!day;
  HWX.kind = nwxKind(code, 0, 0);
  if (code === 1 || code === 2) HWX.kind = 'partly';
  HWX.k = nwxIntensity(nwxKind(code, 0, 0), code, 0);
  if (!HWX.cv || HWX.shown !== code) { HWX.parts = []; HWX.fade = 0; HWX.shown = code; }
  hwxSync();
}

function hwxWanted() {
  const c = document.body.classList;
  return HWX.on && HWX.code != null && c.contains('home-mini') && !c.contains('tracking') && !document.hidden && !$('#pv') && !$('#dw');
}

function hwxSync() {
  const want = hwxWanted();
  if (!want) {
    if (HWX.raf) { cancelAnimationFrame(HWX.raf); HWX.raf = 0; }
    if (HWX.cv) HWX.cv.classList.add('off'); // gaśnie płynnie w CSS
    return;
  }
  if (!HWX.cv) {
    HWX.cv = document.createElement('canvas');
    HWX.cv.id = 'home-fx'; HWX.cv.setAttribute('aria-hidden', 'true');
    $('#top-island').before(HWX.cv);
    HWX.ctx = HWX.cv.getContext('2d');
  }
  HWX.cv.classList.remove('off');
  hwxSize();
  if (hwxReduce.matches) { if (HWX.raf) { cancelAnimationFrame(HWX.raf); HWX.raf = 0; } HWX.fade = 1; hwxDraw(0, performance.now()); return; }
  if (!HWX.raf) { HWX.last = performance.now(); HWX.raf = requestAnimationFrame(hwxFrame); }
}

function hwxSize() {
  const cv = HWX.cv, d = Math.min(devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
  if (w === HWX.w && h === HWX.h) return;
  HWX.w = w; HWX.h = h; cv.width = Math.round(w * d); cv.height = Math.round(h * d);
  HWX.ctx.setTransform(d, 0, 0, d, 0, 0);
  HWX.parts = [];
}

function hwxFrame(t) {
  HWX.raf = requestAnimationFrame(hwxFrame);
  if (t < (HWX.hold || 0)) { HWX.last = t; return; } // podczas ruchu okna tło stoi – szkło nie liczy rozmycia od nowa
  if (t - HWX.last < 30) return; // ~30 klatek na sekundę wystarcza i oszczędza baterię
  const dt = Math.min(0.06, (t - HWX.last) / 1000); HWX.last = t;
  HWX.fade = Math.min(1, HWX.fade + dt / 0.9);
  hwxDraw(dt, t);
}

function hwxDraw(dt, t) {
  const { ctx, w: W, h: H, k, kind, parts } = HWX, light = hwxLight.matches;
  if (!W || !H) return;
  ctx.clearRect(0, 0, W, H);
  const fill = (n, make) => { while (parts.length < n) parts.push(make(false)); };
  const R = Math.random;
  const tint = (c, a) => { const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(1, `rgba(${c},0)`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); };
  // miękki kłąb (chmura, mgła)
  const puff = (x, y, r, c, a) => { ctx.save(); ctx.translate(x, y); ctx.scale(1, 0.5); const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(0.5, `rgba(${c},${a * 0.6})`); g.addColorStop(1, `rgba(${c},0)`); ctx.fillStyle = g; ctx.fillRect(-r, -r, 2 * r, 2 * r); ctx.restore(); };
  const clouds = (n, c, a, y0, y1) => {
    fill(n, () => ({ x: R() * (W + 300) - 150, y: y0 + R() * (y1 - y0), r: 90 + R() * 90, v: 5 + R() * 9 }));
    for (const p of parts.slice(0, n)) { p.x += p.v * dt; if (p.x - p.r > W) p.x = -p.r; puff(p.x, p.y, p.r, c, a); }
  };
  // całość zjeżdża od góry przy pojawieniu się
  const e = 1 - Math.pow(1 - HWX.fade, 3);
  ctx.save(); ctx.globalAlpha = e; ctx.translate(0, (e - 1) * 60);

  if (kind === 'rain' || kind === 'storm') {
    tint(light ? '92,110,140' : '70,95,140', 0.42);
    fill(Math.round(35 + 85 * k), (top) => ({ x: R() * (W + 60), y: top ? -30 : R() * H, z: 0.4 + R() * 0.6 }));
    ctx.lineCap = 'round'; ctx.strokeStyle = light ? '#3f6ea8' : '#bcd8ff';
    for (const p of parts) {
      const v = 330 + 330 * p.z, len = 8 + 13 * p.z;
      p.y += v * dt; p.x -= v * 0.12 * dt;
      if (p.y > H + 20) { p.y = -20 - R() * 60; p.x = R() * (W + 60); }
      ctx.globalAlpha = e * (0.2 + 0.45 * p.z); ctx.lineWidth = 0.7 + 0.9 * p.z;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + len * 0.12, p.y - len); ctx.stroke();
    }
    if (kind === 'storm' && dt) {
      if (!HWX.next) HWX.next = t + 2500;
      if (t > HWX.next) { HWX.flash = 1; HWX.next = t + 7000 + R() * 9000; }
      if (HWX.flash > 0) { ctx.globalAlpha = e; tint('225,232,255', 0.45 * HWX.flash); HWX.flash = Math.max(0, HWX.flash - dt * 2.5); }
    }
  } else if (kind === 'snow') {
    tint(light ? '120,145,180' : '120,150,195', 0.34);
    fill(Math.round(35 + 45 * k), (top) => ({ x: R() * W, y: top ? -10 : R() * H, z: 0.35 + R() * 0.65, ph: R() * 6.28 }));
    ctx.fillStyle = '#fff';
    for (const p of parts) {
      p.ph += dt * 1.4; p.y += (18 + 34 * p.z) * dt; p.x += Math.sin(p.ph) * 12 * dt;
      if (p.y > H + 6) { p.y = -8; p.x = R() * W; }
      ctx.globalAlpha = e * (0.45 + 0.5 * p.z); ctx.beginPath(); ctx.arc(p.x, p.y, 1 + 2 * p.z, 0, 6.283); ctx.fill();
    }
  } else if (kind === 'fog') {
    tint(light ? '150,160,176' : '176,186,202', 0.4);
    clouds(7, light ? '255,255,255' : '205,213,226', light ? 0.5 : 0.24, 10, H * 0.75);
  } else if (kind === 'cloud') {
    tint(light ? '130,142,162' : '130,144,170', 0.26);
    clouds(7, light ? '255,255,255' : '190,202,222', light ? 0.55 : 0.24, -10, H * 0.5);
  } else {
    if (HWX.day) {
      const b = 1 + 0.05 * Math.sin(t / 1600), x = W * 0.8, r = H * 1.05 * b;
      const g = ctx.createRadialGradient(x, -20, 0, x, -20, r);
      g.addColorStop(0, 'rgba(255,206,84,.62)'); g.addColorStop(0.35, 'rgba(255,186,60,.24)'); g.addColorStop(1, 'rgba(255,186,60,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.translate(x, -20); ctx.rotate(t / 40000 % 6.283);
      for (let i = 0; i < 12; i++) {
        ctx.rotate(Math.PI / 6);
        const L = r * (i % 2 ? 0.95 : 0.75), rg = ctx.createLinearGradient(0, 0, L, 0);
        rg.addColorStop(0, 'rgba(255,214,110,.3)'); rg.addColorStop(1, 'rgba(255,214,110,0)');
        ctx.fillStyle = rg; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(L, -L * 0.07); ctx.lineTo(L, L * 0.07); ctx.closePath(); ctx.fill();
      }
      ctx.setTransform(ctx.canvas.width / W, 0, 0, ctx.canvas.height / H, 0, 0);
    } else {
      tint('40,50,110', 0.45);
      if (!HWX.stars || HWX.stars.w !== W) HWX.stars = Object.assign([...Array(46)].map(() => ({ x: R() * W, y: R() * H * 0.85, r: 0.5 + R() * 1.1, ph: R() * 6.28 })), { w: W });
      ctx.fillStyle = '#fff';
      for (const s of HWX.stars) { ctx.globalAlpha = e * (0.35 + 0.45 * Math.sin(t / 900 + s.ph)); if (ctx.globalAlpha <= 0) continue; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill(); }
      ctx.globalAlpha = e;
    }
    if (kind === 'partly') clouds(4, light ? '255,255,255' : '190,202,222', light ? 0.55 : 0.22, 10, H * 0.5);
  }
  ctx.restore();
}

// ekran startowy pokazuje się i znika klasami na body; ekrany dworca i peronu to osobne nakładki
new MutationObserver(hwxSync).observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true });
document.addEventListener('visibilitychange', hwxSync);
addEventListener('resize', hwxSync);
[hwxReduce, hwxLight].forEach((m) => m.addEventListener && m.addEventListener('change', hwxSync));
{
  const s = $('#set-homewx');
  s.checked = HWX.on;
  s.addEventListener('change', () => { HWX.on = s.checked; store.set('homeWx', HWX.on); hwxSync(); });
}
function wxShow() {
  const w = state.wx;
  $('#weather-i').innerHTML = wxIcon(w.code, w.day);
  $('#weather-t').textContent = `${w.t}°`;
  $('#weather').hidden = false;
  homeWx(w.code, w.day);
}
if (!state.wx) { // ostatnia znana pogoda od razu, świeża za chwilę
  const w = store.get('wx', null);
  if (w && Date.now() - w.at < 2 * 3600000) state.wx = { code: w.code, day: w.day, t: w.t };
}
if (state.wx) wxShow();
