'use strict';

/* =========================================================
   Nawigacja w układzie „Petal”: niebieski baner manewru u góry,
   podgląd skrzyżowania w perspektywie, pasek pasów ruchu,
   okrągłe białe przyciski i biały panel z czasem na dole
   ========================================================= */

const PT = { key: '', lanesKey: '', last: 0, jvStep: -1 };

const ptOn = () => $('#nav').classList.contains('ns-petal');

function ptStep() {
  const nav = state.nav, route = state.route;
  const steps = route.steps, d = nav.d;
  let j = steps.findIndex((s, k) => k > 0 && s.at > d + 2);
  if (j < 0) j = steps.length - 1;
  return { j, s: steps[j], dist: Math.max(0, steps[j].at - d) };
}

// czy dany manewr zasługuje na podgląd skrzyżowania
function ptJunction(s) {
  if (!s || ['arrive', 'depart', 'board', 'alight', 'new name', 'notification'].includes(s.type)) return false;
  if (['roundabout', 'rotary', 'roundabout turn', 'fork', 'merge', 'off ramp', 'on ramp', 'end of road'].includes(s.type)) return true;
  return s.mod && s.mod !== 'straight';
}

function ptUpdate() {
  const nav = state.nav, route = state.route;
  if (!nav || !route || !route.steps || !route.steps.length || !ptOn()) return;
  const { j, s, dist } = ptStep();
  const steps = route.steps;

  // baner: ikona, odległość, nazwa drogi
  const src = $('#nav-icon'), ic = $('#pt-ic');
  if (ic.innerHTML !== src.innerHTML) { ic.innerHTML = src.innerHTML; ic.classList.toggle('rb', src.classList.contains('rb')); }
  const dv = $('#nav-dist-v').textContent, du = $('#nav-dist-u').textContent;
  $('#pt-dist').textContent = du ? `${dv} ${du}` : dv;
  const street = $('#nav-street').textContent, instr = $('#nav-instr').textContent;
  const road = street || instr;
  if ($('#pt-road').textContent !== road) $('#pt-road').textContent = road;

  // „potem”: kolejny manewr blisko po bieżącym
  const next = steps[j + 1];
  const then = !nav.arrived && next && s.type !== 'arrive' && next.at - s.at < 400;
  $('#pt-then').hidden = !then;
  if (then) {
    const h = svgIcon(['board', 'alight'].includes(next.type) ? describe(next).icon : iconFor(next));
    if ($('#pt-then-ic').innerHTML !== h) $('#pt-then-ic').innerHTML = h;
  }

  // pasy ruchu
  const lanes = route.mode === 'car' && s.lanes && s.lanes.length > 1 && dist < 1200 && !nav.arrived ? s.lanes : null;
  const lk = lanes ? j + ':' + lanes.map((l) => (l.valid ? 1 : 0) + l.ind.join('/')).join(',') : '';
  if (lk !== PT.lanesKey) {
    PT.lanesKey = lk;
    $('#pt-lanes').innerHTML = lanes ? lanes.map((l) => `<span class="${l.valid ? 'ok' : ''}">${svgIcon(laneIconKey(l, s))}</span>`).join('') : '';
  }
  $('#pt-lanes').hidden = !lanes;

  // podgląd skrzyżowania
  const showJv = route.mode !== 'transit' && route.mode !== 'foot' && !nav.arrived && dist < 300 && dist > 3 && ptJunction(s) && innerHeight > 560;
  $('#pt-jv').hidden = !showJv;
  if (showJv) ptDrawJunction(route, s, nav.d);
  $('#pt').classList.toggle('jv', showJv);

  // dolny panel
  const rt = $('#nav-rtime').textContent, ru = $('#nav-rtime-u').textContent;
  $('#pt-time').textContent = nav.arrived ? 'Na miejscu' : `${rt} ${ru}`;
  $('#pt-sub').textContent = `${$('#nav-rdist').textContent} ${$('#nav-rdist-u').textContent} • ${$('#nav-eta').textContent}`;

  const cur = $('#nav-current'), st = $('#pt-street');
  if (st.textContent !== cur.textContent) st.textContent = cur.textContent;
  st.classList.toggle('off', cur.classList.contains('off'));
  ptSpeed();
}

function ptSpeed() {
  const box = $('#speed-box'), sp = $('#pt-speed');
  sp.hidden = box.hidden;
  if (box.hidden) return;
  $('#pt-kmh').textContent = $('#speed-now-v').textContent;
  const lim = !$('#speed-limit').hidden ? $('#speed-limit-v').textContent : '';
  $('#pt-lim').hidden = !lim;
  $('#pt-lim').textContent = lim;
  sp.classList.toggle('over', box.classList.contains('over'));
}

/* ---------- Podgląd skrzyżowania: rzut perspektywiczny z geometrii trasy ---------- */

function ptDrawJunction(route, s, d) {
  const cv = $('#pt-cv'), g = cv.getContext('2d');
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }

  const J = pointAt(route, s.at);
  const h = bearingAt(route, s.at - 35, s.at - 4); // kierunek dojazdu = „do przodu”
  const sh = Math.sin(h), ch = Math.cos(h);
  // układ: u – do przodu, v – w prawo (metry, środek w skrzyżowaniu)
  const loc = (x, y) => { const dx = x - J.x, dy = y - J.y; return [dx * sh + dy * ch, dx * ch - dy * sh]; };
  const D = 78, HY = 0.2 * H, K = 0.4 * H * D, F = 0.8 * W;
  const proj = (u, v) => { const z = Math.max(u + D, 6); return [W / 2 + (F * v) / z, HY + K / z]; };

  // niebo i ziemia
  const sky = g.createLinearGradient(0, 0, 0, HY + 4);
  sky.addColorStop(0, '#1b2738'); sky.addColorStop(1, '#3b4a60');
  g.fillStyle = sky; g.fillRect(0, 0, W, HY + 2);
  const gr = g.createLinearGradient(0, HY, 0, H);
  gr.addColorStop(0, '#2c3440'); gr.addColorStop(1, '#1f252e');
  g.fillStyle = gr; g.fillRect(0, HY, W, H - HY);
  // sylwetki budynków na horyzoncie
  g.fillStyle = '#25303f';
  for (let i = 0, x = 0; x < W; i++) {
    const w = W * (0.05 + ((i * 37) % 7) / 100), hh = H * (0.03 + ((i * 53) % 9) / 140);
    g.fillRect(x, HY - hh, w - 2 * dpr, hh); x += w;
  }

  // pas o szerokości w wzdłuż łamanej (punkty u,v), rzutowany czworokątami
  const strip = (pts0, w, fill) => {
    const pts = pts0.filter(([u]) => u + D > 6);
    if (pts.length < 2) return;
    const L = [], R = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nu = (-(b[1] - a[1]) / l) * w / 2, nv = ((b[0] - a[0]) / l) * w / 2;
      L.push(proj(pts[i][0] + nu, pts[i][1] + nv)); R.push(proj(pts[i][0] - nu, pts[i][1] - nv));
    }
    g.fillStyle = fill; g.beginPath(); g.moveTo(...L[0]);
    L.slice(1).forEach((p) => g.lineTo(...p)); R.reverse().forEach((p) => g.lineTo(...p));
    g.closePath(); g.fill();
  };
  const ray = (deg, len) => {
    const a = (deg * Math.PI) / 180, out = [];
    for (let t = 0; t <= len; t += 10) out.push(loc(J.x + Math.sin(a) * t, J.y + Math.cos(a) * t));
    return out;
  };
  const along = (a, b, step = 4) => {
    const out = [];
    for (let t = a; t <= b; t += step) { const p = pointAt(route, clamp(t, 0, route.total)); out.push(loc(p.x, p.y)); }
    return out;
  };
  const dashes = (pts) => {
    g.strokeStyle = '#e8c547'; g.lineWidth = 1.6 * dpr; g.lineCap = 'butt';
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [u1, v1] = pts[i], [u2, v2] = pts[i + 1];
      const L = Math.hypot(u2 - u1, v2 - v1);
      if (u1 + D < 10) { acc += L; continue; }
      if (Math.floor(acc / 6) % 2 === 0) { g.beginPath(); g.moveTo(...proj(u1, v1)); g.lineTo(...proj(u2, v2)); g.stroke(); }
      acc += L;
    }
  };

  const path = along(s.at - 120, s.at + 110);
  const roads = (s.roads || []).map((b) => ray(b, 200));
  const W0 = 14;
  // krawężniki, asfalt, środkowe przerywane linie
  roads.forEach((r) => strip(r, W0 + 3, '#596273'));
  strip(path, W0 + 3, '#596273');
  roads.forEach((r) => strip(r, W0, '#3a414d'));
  strip(path, W0, '#3a414d');
  roads.forEach((r) => dashes(r.map(([u, v]) => [u, v]).filter((p, i) => i > 0)));
  // plac skrzyżowania
  g.fillStyle = '#3a414d';
  const c = proj(0, 0), rx = (F * W0 * 0.75) / D, ry = rx * 0.32;
  g.beginPath(); g.ellipse(c[0], c[1], rx, ry, 0, 0, Math.PI * 2); g.fill();

  // trasa: turkusowa wstęga ze strzałkami
  const ahead = along(Math.max(d, s.at - 120), s.at + 110, 3);
  strip(ahead, 7.5, '#0f8f86');
  strip(ahead, 6, '#19c6b8');
  g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = 2.2 * dpr; g.lineJoin = 'round'; g.lineCap = 'round';
  for (let i = 4; i < ahead.length - 3; i += 6) {
    const [u1, v1] = ahead[i - 1], [u2, v2] = ahead[i + 1];
    const L = Math.hypot(u2 - u1, v2 - v1) || 1, fu = (u2 - u1) / L, fv = (v2 - v1) / L;
    const [u, v] = ahead[i];
    if (u + D < 12) continue;
    const tip = proj(u + fu * 1.4, v + fv * 1.4), l = proj(u - fu * 1.2 - fv * 1.8, v - fv * 1.2 + fu * 1.8), r = proj(u - fu * 1.2 + fv * 1.8, v - fv * 1.2 - fu * 1.8);
    g.beginPath(); g.moveTo(...l); g.lineTo(...tip); g.lineTo(...r); g.stroke();
  }
  // grot na końcu
  const e1 = ahead[ahead.length - 3], e2 = ahead[ahead.length - 1];
  if (e1 && e2) {
    const L = Math.hypot(e2[0] - e1[0], e2[1] - e1[1]) || 1, fu = (e2[0] - e1[0]) / L, fv = (e2[1] - e1[1]) / L;
    const tip = proj(e2[0] + fu * 9, e2[1] + fv * 9), l = proj(e2[0] - fv * 7, e2[1] + fu * 7), r = proj(e2[0] + fv * 7, e2[1] - fu * 7);
    g.fillStyle = '#19c6b8'; g.beginPath(); g.moveTo(...l); g.lineTo(...tip); g.lineTo(...r); g.closePath(); g.fill();
  }

  // pojazd
  const me = pointAt(route, d), [mu0, mv0] = loc(me.x, me.y);
  const mu = Math.max(mu0, -D + 22), mv = mu0 < -D + 22 ? 0 : mv0;
  const [px, py] = proj(mu, mv), sz = 13 * dpr;
  g.save(); g.translate(px, py);
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.beginPath(); g.ellipse(0, sz * 0.5, sz * 1.1, sz * 0.4, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -sz); g.lineTo(sz * 0.85, sz * 0.6); g.lineTo(0, sz * 0.2); g.lineTo(-sz * 0.85, sz * 0.6); g.closePath(); g.fill();
  g.fillStyle = '#2f7cf6'; g.beginPath(); g.moveTo(0, -sz * 0.7); g.lineTo(sz * 0.55, sz * 0.4); g.lineTo(0, sz * 0.08); g.lineTo(-sz * 0.55, sz * 0.4); g.closePath(); g.fill();
  g.restore();

  // odległość w rogu
  const txt = $('#pt-dist').textContent;
  g.font = `700 ${15 * dpr}px -apple-system, system-ui, sans-serif`;
  const tw = g.measureText(txt).width + 18 * dpr;
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath(); g.roundRect(W - tw - 10 * dpr, H - 36 * dpr, tw, 26 * dpr, 13 * dpr); g.fill();
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(txt, W - tw - 1 * dpr, H - 23 * dpr);
}

/* ---------- Przyciski ---------- */

function ptVoiceIcon() { $('#pt-voice').innerHTML = uiIcon(settings.voice ? 'voiceOn' : 'voiceOff'); $('#pt-voice').classList.toggle('mute', !settings.voice); }
$('#pt-voice').addEventListener('click', () => { $('#nav-voice').click(); ptVoiceIcon(); });
$('#pt-over').addEventListener('click', () => $('#nav-overview').click());
$('#pt-zin').addEventListener('click', () => $('#nav-zoom-in').click());
$('#pt-zout').addEventListener('click', () => $('#nav-zoom-out').click());
$('#pt-x').addEventListener('click', () => stopNav());
$('#pt-more').addEventListener('click', () => setIsland(true));

function ptLoop() {
  requestAnimationFrame(ptLoop);
  if (!state.nav || $('#nav').hidden) return;
  const now = performance.now();
  if (now - PT.last < 200) return;
  PT.last = now;
  try { ptUpdate(); } catch (e) { console.warn(e); }
}
requestAnimationFrame(ptLoop);

{
  const base = updateNavUi;
  updateNavUi = function () { base(); try { ptUpdate(); } catch (e) { console.warn(e); } };
  const baseStart = startNav;
  startNav = function (sim) { PT.lanesKey = ''; baseStart(sim); ptVoiceIcon(); requestAnimationFrame(() => { ptUpdate(); placePuck(); }); };
}
