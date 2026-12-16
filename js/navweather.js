/* Pogoda w trybie nawigacji: aktualne warunki w miejscu, gdzie jedziesz,
   pokazane jako delikatna animacja na mapie (deszcz, śnieg, mgła, burza)
   plus mała plakietka z temperaturą. Dane: Open-Meteo, odświeżane co 10 min
   albo po przejechaniu ok. 8 km. */

const NWX = {
  on: store.get('navWx', true),
  data: null, at: 0, atPos: null, busy: false,
  cv: null, ctx: null, raf: 0, parts: [], kind: 'none', inten: 0,
  flash: 0, nextFlash: 0, last: 0, w: 0, h: 0, dpr: 1,
};

function nwxKind(code, precip, snow) {
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86 || snow > 0) return 'snow';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || precip > 0.05) return 'rain';
  if (code === 45 || code === 48) return 'fog';
  if (code === 3) return 'cloud';
  return code <= 1 ? 'clear' : 'cloud';
}

function nwxIntensity(kind, code, precip) {
  if (kind === 'rain' || kind === 'storm') {
    const base = [51, 56, 61, 80].includes(code) ? 0.35 : [53, 63, 81, 66].includes(code) ? 0.65 : 0.95;
    return Math.max(0.25, Math.min(1, Math.max(base, precip / 6)));
  }
  if (kind === 'snow') return [71, 85].includes(code) ? 0.4 : code === 73 ? 0.7 : 1;
  if (kind === 'fog') return code === 48 ? 1 : 0.8;
  return 0.5;
}

const NWX_LABEL = { rain: 'deszcz', storm: 'burza', snow: 'śnieg', fog: 'mgła', cloud: 'pochmurno', clear: 'bezchmurnie' };

async function nwxFetch(force) {
  // bez GPS (np. symulacja) bierzemy środek mapy — kamera i tak trzyma się auta
  const mc = state.map && state.map.getCenter();
  const h = state.here || (mc && { lat: mc.lat, lon: mc.lng });
  if (!NWX.on || !h || NWX.busy) return;
  const moved = NWX.atPos ? haversine(NWX.atPos, h) : Infinity;
  if (!force && NWX.data && Date.now() - NWX.at < 10 * 60000 && moved < 8000) return;
  NWX.busy = true;
  try {
    const p = new URLSearchParams({
      latitude: h.lat.toFixed(3), longitude: h.lon.toFixed(3), timezone: 'auto',
      current: 'temperature_2m,weather_code,is_day,precipitation,rain,snowfall,wind_speed_10m,wind_direction_10m,visibility',
    });
    const d = await (await fetch('https://api.open-meteo.com/v1/forecast?' + p)).json();
    const c = d.current;
    if (c) {
      NWX.data = c; NWX.at = Date.now(); NWX.atPos = { lat: h.lat, lon: h.lon };
      nwxApply();
    }
  } catch { /* brak sieci — zostaje poprzedni stan */ }
  NWX.busy = false;
}

function nwxApply() {
  const c = NWX.data;
  const chip = $('#nav-wx');
  if (!c || !NWX.on) { chip.hidden = true; nwxSet('none', 0); return; }
  let kind = nwxKind(c.weather_code, c.precipitation || 0, c.snowfall || 0);
  if (kind === 'cloud' && c.visibility != null && c.visibility < 1500) kind = 'fog';
  nwxSet(kind, nwxIntensity(kind, c.weather_code, c.precipitation || 0));
  $('#nav-wx-i').textContent = weatherEmoji(c.weather_code, c.is_day);
  $('#nav-wx-t').textContent = `${Math.round(c.temperature_2m)}°`;
  const wind = Math.round(c.wind_speed_10m || 0);
  const icy = c.temperature_2m <= 2 && ['rain', 'snow', 'fog'].includes(kind);
  $('#nav-wx-d').textContent = icy ? 'ślisko' : wind >= 40 ? `wiatr ${wind} km/h` : NWX_LABEL[kind] || '';
  chip.classList.toggle('warn', icy || wind >= 50 || kind === 'storm');
  chip.hidden = false;
}

function nwxSet(kind, inten) {
  const changed = kind !== NWX.kind;
  NWX.kind = kind; NWX.inten = inten;
  const nav = $('#nav');
  ['rain', 'storm', 'snow', 'fog', 'cloud', 'clear'].forEach((k) => nav.classList.toggle('wx-' + k, k === kind));
  if (changed) NWX.parts = [];
  if (['rain', 'storm', 'snow', 'fog'].includes(kind)) nwxStart(); else nwxStop();
}

function nwxResize() {
  const cv = NWX.cv; if (!cv) return;
  NWX.dpr = Math.min(devicePixelRatio || 1, 2);
  NWX.w = cv.clientWidth; NWX.h = cv.clientHeight;
  cv.width = Math.round(NWX.w * NWX.dpr); cv.height = Math.round(NWX.h * NWX.dpr);
}

function nwxStart() {
  if (!NWX.cv) { NWX.cv = $('#wx-fx'); NWX.ctx = NWX.cv.getContext('2d'); addEventListener('resize', nwxResize); }
  NWX.cv.hidden = false;
  nwxResize();
  if (!NWX.raf) { NWX.last = performance.now(); NWX.raf = requestAnimationFrame(nwxFrame); }
}

function nwxStop() {
  if (NWX.raf) cancelAnimationFrame(NWX.raf);
  NWX.raf = 0; NWX.parts = [];
  if (NWX.cv) { NWX.ctx.clearRect(0, 0, NWX.cv.width, NWX.cv.height); NWX.cv.hidden = true; }
}

/* Kierunek, z którego wieje, względem obrotu mapy — krople lecą ukośnie
   tak jak naprawdę widać je przez przednią szybę. */
function nwxWindX() {
  const c = NWX.data; if (!c) return 0;
  const bearing = state.map ? state.map.getBearing() : 0;
  const to = ((c.wind_direction_10m || 0) + 180 - bearing) * Math.PI / 180;
  return Math.sin(to) * Math.min(1, (c.wind_speed_10m || 0) / 45);
}

function nwxSpawn(top) {
  const W = NWX.w, H = NWX.h;
  const snow = NWX.kind === 'snow';
  return {
    x: Math.random() * (W + 120) - 60,
    y: top ? -20 - Math.random() * 40 : Math.random() * H,
    z: 0.35 + Math.random() * 0.65, // głębia: bliższe są większe i szybsze
    s: snow ? 0.5 + Math.random() : 0,
    ph: Math.random() * 6.28,
  };
}

function nwxFrame(t) {
  NWX.raf = requestAnimationFrame(nwxFrame);
  const dt = Math.min(0.05, (t - NWX.last) / 1000); NWX.last = t;
  const nav = $('#nav');
  if (nav.hidden || document.hidden) return;
  const { ctx, dpr } = NWX, W = NWX.w, H = NWX.h;
  if (!W || !H) { nwxResize(); return; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const kind = NWX.kind, k = NWX.inten;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wx = nwxWindX();

  if (kind === 'fog') {
    // mgła gęstnieje ku horyzontowi i powoli faluje
    const g = ctx.createLinearGradient(0, 0, 0, H);
    const a = 0.55 * k;
    g.addColorStop(0, `rgba(170,178,192,${a})`);
    g.addColorStop(0.45, `rgba(150,158,172,${a * 0.55})`);
    g.addColorStop(1, `rgba(130,138,150,${a * 0.12})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (!reduce) {
      for (let i = 0; i < 3; i++) {
        const y = H * (0.18 + i * 0.16) + Math.sin(t / 2600 + i * 2) * 14;
        const x = ((t / (60 + i * 25)) % (W * 2)) - W * 0.5;
        const r = ctx.createRadialGradient(x, y, 0, x, y, W * 0.6);
        r.addColorStop(0, `rgba(190,196,208,${0.16 * k})`); r.addColorStop(1, 'rgba(190,196,208,0)');
        ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
      }
    }
    return;
  }

  const target = Math.round((kind === 'snow' ? 140 : 220) * k * (reduce ? 0.3 : 1) * Math.min(1.6, (W * H) / (390 * 844)));
  while (NWX.parts.length < target) NWX.parts.push(nwxSpawn(NWX.parts.length > target * 0.5));
  if (NWX.parts.length > target) NWX.parts.length = target;

  if (kind === 'snow') {
    ctx.fillStyle = '#fff';
    for (const p of NWX.parts) {
      p.ph += dt * (0.8 + p.z);
      p.y += dt * (28 + 70 * p.z);
      p.x += dt * (wx * 60 * p.z + Math.sin(p.ph) * 14);
      if (p.y > H + 10 || p.x < -70 || p.x > W + 70) Object.assign(p, nwxSpawn(true));
      ctx.globalAlpha = 0.35 + 0.55 * p.z;
      ctx.beginPath(); ctx.arc(p.x, p.y, (1 + 2.6 * p.z) * p.s, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else {
    // deszcz: smugi pod kątem wiatru
    const fall = 900, slant = wx * 0.45;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(190,210,235,1)';
    for (const p of NWX.parts) {
      const v = fall * (0.55 + 0.45 * p.z);
      p.y += v * dt; p.x += v * slant * dt;
      if (p.y > H + 30 || p.x < -80 || p.x > W + 80) Object.assign(p, nwxSpawn(true));
      const len = 10 + 22 * p.z;
      ctx.globalAlpha = 0.12 + 0.3 * p.z * k;
      ctx.lineWidth = 0.6 + 0.9 * p.z;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - slant * len, p.y - len); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // lekka mgiełka bryzgów nad drogą w oddali
    const g = ctx.createLinearGradient(0, 0, 0, H * 0.55);
    g.addColorStop(0, `rgba(120,135,160,${0.22 * k})`); g.addColorStop(1, 'rgba(120,135,160,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * 0.55);
  }

  if (kind === 'storm' && !reduce) {
    if (t > NWX.nextFlash) { NWX.flash = 1; NWX.nextFlash = t + 6000 + Math.random() * 12000; }
    if (NWX.flash > 0) {
      const f = NWX.flash;
      ctx.fillStyle = `rgba(225,232,255,${0.42 * f * (Math.random() > 0.3 ? 1 : 0.4)})`;
      ctx.fillRect(0, 0, W, H);
      NWX.flash = Math.max(0, f - dt * 3.2);
    }
  }
}

function nwxTick() { if (NWX.on && !$('#nav').hidden) nwxFetch(false); }

startNav = ((orig) => function (...a) {
  const r = orig.apply(this, a);
  if (NWX.on) { if (NWX.data) nwxApply(); nwxFetch(false); }
  return r;
})(startNav);

stopNav = ((orig) => function (...a) {
  nwxStop(); $('#nav-wx').hidden = true;
  ['rain', 'storm', 'snow', 'fog', 'cloud', 'clear'].forEach((k) => $('#nav').classList.remove('wx-' + k)); NWX.kind = 'none';
  return orig.apply(this, a);
})(stopNav);

setInterval(nwxTick, 60000);

{
  const s = $('#set-navwx');
  if (s) {
    s.checked = NWX.on;
    s.addEventListener('change', () => {
      NWX.on = s.checked; store.set('navWx', NWX.on);
      if (NWX.on && !$('#nav').hidden) { NWX.data ? nwxApply() : nwxFetch(true); } else nwxApply();
    });
  }
  $('#nav-wx').addEventListener('click', () => {
    const c = NWX.data; if (!c) return;
    const wind = Math.round(c.wind_speed_10m || 0);
    toast(`${weatherEmoji(c.weather_code, c.is_day)} ${Math.round(c.temperature_2m)}° · ${typeof WX_DESC === 'function' ? WX_DESC(c.weather_code) : ''}${c.precipitation ? ` · opad ${c.precipitation} mm/h` : ''} · wiatr ${wind} km/h`);
  });
}
