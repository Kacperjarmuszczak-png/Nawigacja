/* Kapsułki ekranu startowego: okna wyrastają z dotkniętej kapsułki i wracają do niej przy zamknięciu
   (jak aplikacje na iPhonie). Animowane są tylko transform, clip-path i opacity, bez przeliczania układu. */

const CAP = { tap: null, from: {}, pop: null };
const CAP_SRC = '#ti-search, #ti-settings, #ti-wx, .ti-chip, .fab';
const CAP_SPRING = 'linear(0, 0.009, 0.035 2.1%, 0.141 4.4%, 0.723 12.9%, 0.938 16.7%, 1.017 20.5%, 1.041, 1.05 25.6%, 1.03 33%, 1.004 41%, 0.996 52%, 1)';
const capCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function capAnim(el, kf, o) {
  try { return el.animate(kf, o); } catch { return el.animate(kf, { ...o, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1.06)' }); } // starszy Safari bez linear()
}

// które miejsce dotknięto – z niego wyrośnie okno
addEventListener('click', (e) => {
  if (!e.isTrusted) return;
  const el = e.target.closest && e.target.closest(CAP_SRC);
  CAP.tap = el ? { el, r: el.getBoundingClientRect(), t: performance.now() } : null;
}, true);

// stan „zwinięty do kapsułki”: jednolita skala (treść się nie rozciąga) + przycięcie do kształtu kapsułki
function capSmall(c, p) {
  const s = Math.max(c.width / p.width, c.height / p.height), vw = c.width / s, vh = Math.min(p.height, c.height / s);
  const cx = Math.max(0, (p.width - vw) / 2);
  return {
    transform: `translate(${c.left - p.left - cx * s}px, ${c.top - p.top}px) scale(${s})`,
    clipPath: `inset(0px ${cx}px ${Math.max(0, p.height - vh)}px ${cx}px round ${Math.min(c.width, c.height) / 2 / s}px)`,
  };
}
const CAP_BIG = { transform: 'translate(0px, 0px) scale(1)', clipPath: 'inset(-60px -60px -60px -60px round 90px)' };

function capOpen(el, r) {
  if (capCalm()) return;
  el.style.animation = 'none';
  el.style.transformOrigin = '0 0';
  const p = el.getBoundingClientRect();
  if (!p.width || !p.height) return;
  capAnim(el, [capSmall(r, p), CAP_BIG], { duration: 620, easing: CAP_SPRING })
    .finished.then(() => { el.style.transformOrigin = ''; }).catch(() => {});
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 130, easing: 'ease-out' });
}

function capClose(g, r, done) {
  g.style.transformOrigin = '0 0';
  const p = g.getBoundingClientRect();
  const o = { duration: 340, easing: 'cubic-bezier(0.4, 0, 0.1, 1)', fill: 'forwards' };
  g.animate([CAP_BIG, capSmall(r, p)], o);
  g.animate([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { ...o, easing: 'linear' }).finished.then(done).catch(done);
}
const capBounce = (el) => el && !capCalm() && el.animate([{ scale: 1 }, { scale: 1.08 }, { scale: 1 }], { duration: 320, delay: 230, easing: 'ease-out' });

/* ---- panele (wyszukiwanie, ustawienia, sklepy, dworce, odjazdy) ---- */
showSheet = ((orig) => function (...a) {
  const before = visibleSheet(), tap = CAP.tap;
  const r = orig.apply(this, a);
  const now = visibleSheet();
  if (now !== before && now) {
    const el = $(now);
    if (now !== '#sheet-home' && tap && tap.el.matches('.top-island *') && performance.now() - tap.t < 500) {
      CAP.from[now] = tap; CAP.tap = null;
      capOpen(el, tap.r);
    } else { delete CAP.from[now]; el.style.animation = ''; }
  }
  return r;
})(showSheet);

// wołane z ghostOut: kopia zamykanego panelu wraca do swojej kapsułki
function capGhost(el, g, next) {
  const from = CAP.from['#' + el.id];
  delete CAP.from['#' + el.id];
  if (!from || next !== '#sheet-home' || !HOME.mini || capCalm()) return false;
  g.style.setProperty('animation', 'none', 'important');
  capClose(g, from.r, () => g.remove());
  requestAnimationFrame(() => capBounce(from.el.isConnected ? from.el : null));
  return true;
}

/* ---- małe okienka przy kapsułkach ---- */
function capPopClose() {
  const p = CAP.pop; if (!p) return;
  CAP.pop = null;
  p.btn.setAttribute('aria-expanded', 'false');
  const end = () => { p.box.remove(); };
  p.box.style.pointerEvents = 'none';
  if (capCalm() || !p.btn.isConnected || !p.btn.getClientRects().length) return end();
  capClose(p.box, p.btn.getBoundingClientRect(), end);
  capBounce(p.btn);
}
function capPop(btn, label, html, wire) {
  if (CAP.pop) { const same = CAP.pop.btn === btn; capPopClose(); if (same) return null; }
  const box = document.createElement('div');
  box.className = 'cap-pop'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', label);
  box.innerHTML = html;
  document.body.appendChild(box);
  const b = btn.getBoundingClientRect(), W = box.offsetWidth, H = box.offsetHeight, up = b.top > innerHeight / 2;
  box.style.left = Math.round(Math.max(12, Math.min(innerWidth - W - 12, b.left + b.width / 2 - W / 2))) + 'px';
  if (up) box.style.bottom = Math.round(innerHeight - b.top + 10) + 'px'; else box.style.top = Math.round(b.bottom + 10) + 'px';
  CAP.pop = { box, btn };
  btn.setAttribute('aria-expanded', 'true');
  if (wire) wire(box);
  capOpen(box, b);
  return box;
}
document.addEventListener('pointerdown', (e) => {
  if (CAP.pop && !CAP.pop.box.contains(e.target) && !CAP.pop.btn.contains(e.target)) capPopClose();
}, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape') capPopClose(); });
addEventListener('resize', () => { if (CAP.pop) { CAP.pop.box.remove(); CAP.pop = null; } });

// „Pojazdy na żywo” – istniejące okienko, ta sama animacja z przycisku w pasku
function capLiveToggle(show) {
  const pop = $('#live-pop'), btn = $('#btn-live');
  if (show) { pop.hidden = false; capOpen(pop, btn.getBoundingClientRect()); return; }
  if (pop.hidden) return;
  const r = pop.getBoundingClientRect(), g = pop.cloneNode(true);
  g.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
  g.querySelectorAll('input').forEach((x, i) => { x.checked = pop.querySelectorAll('input')[i].checked; });
  pop.hidden = true;
  if (capCalm()) return;
  g.removeAttribute('id');
  Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', right: 'auto', bottom: 'auto', margin: 0, pointerEvents: 'none', animation: 'none' });
  document.body.appendChild(g);
  capClose(g, btn.getBoundingClientRect(), () => g.remove());
}

/* ---- pogoda: teraz i najbliższe godziny ---- */
$('#ti-wx').addEventListener('click', () => {
  const w = state.wx || {}, h = state.here;
  const box = capPop($('#ti-wx'), 'Pogoda', `<div class="cw-now">${wxIcon(w.code, w.day)}<b>${$('#weather-t').textContent}</b><span>${escapeHtml(WX_DESC(w.code))}<small>teraz, w Twojej okolicy</small></span></div><div class="cw-h">${'<div class="cw-i"><small>–</small><i></i><b>–</b></div>'.repeat(6)}</div>`);
  if (!box || !h) return;
  const at = [...Array(6)].map((_, i) => { const d = new Date(Date.now() + (i + 1) * 3600000); d.setMinutes(0, 0, 0); return d; });
  forecastAt(h.lat, h.lon, at[0]).then(() => Promise.all(at.map((d) => forecastAt(h.lat, h.lon, d)))).then((L) => {
    box.querySelector('.cw-h').innerHTML = L.map((x, i) => (x ? `<div class="cw-i"><small>${at[i].getHours()}:00</small>${wxIcon(x.code, x.day)}<b>${x.temp}°</b><small class="cw-p">${x.pop >= 20 ? x.pop + '%' : ''}</small></div>` : '')).join('');
  }).catch(() => { const e = box.querySelector('.cw-h'); e.className = 'cw-e'; e.textContent = 'Nie udało się pobrać prognozy na kolejne godziny.'; });
});

/* ---- ulubione ---- */
function capFavs(btn) {
  const f = getFavs(), L = [];
  L.push({ k: 'home', p: f.home, n: 'Dom', ic: `<svg viewBox="0 0 24 24">${FAV_ICONS.home}</svg>`, c: 'home' }, { k: 'work', p: f.work, n: 'Praca', ic: `<svg viewBox="0 0 24 24">${FAV_ICONS.work}</svg>`, c: 'work' });
  f.extra.forEach((p, i) => { if (p) { const n = shortName(p.name); L.push({ k: 'x' + i, p, n, ic: `<b>${escapeHtml((n.match(/[\p{L}\d]/u) || ['★'])[0].toUpperCase())}</b>`, c: 'extra c' + (favHue(p.name) % 5) }); } });
  capPop(btn, 'Ulubione', `<div class="cf-h">Ulubione</div><div class="cf-l">${L.map((x, i) => `<button class="cf-r ${x.c}" data-i="${i}"><span class="ti-ic">${x.ic}</span><span class="cf-n">${escapeHtml(x.n)}</span><small>${x.p ? (state.here ? fmtDist(haversine(state.here, x.p)).s : '') : 'Ustaw'}</small></button>`).join('')}</div><div class="cf-b"><button data-a="add">Dodaj miejsce</button><button data-a="more">Pełny panel</button></div>`,
    (box) => box.addEventListener('click', (e) => {
      const r = e.target.closest('[data-i]'), a = e.target.closest('[data-a]');
      if (!r && !a) return;
      capPopClose();
      if (r) { const x = L[+r.dataset.i]; x.p ? selectDest(x.p, false) : openPicker('fav:' + x.k); }
      else if (a.dataset.a === 'add') openPicker('fav:new');
      else { HOME.mini = false; homeRefresh(); }
    }));
}

/* ---- korki bez klucza: wyjaśnienie przy przycisku zamiast skoku do ustawień ---- */
function capTraffic() {
  capPop($('#btn-traffic'), 'Korki i wypadki', '<div class="cf-h">Korki i wypadki</div><p class="cp-t">Potrzebny jest darmowy klucz TomTom. Wklejasz go raz w ustawieniach.</p><div class="cf-b"><button data-a="set">Dodaj klucz</button></div>',
    (box) => box.querySelector('[data-a]').addEventListener('click', () => {
      capPopClose();
      if ($('#sheet-settings').hidden) $('#btn-settings').click();
      setTimeout(() => $('#set-tomtom').scrollIntoView({ behavior: 'smooth', block: 'center' }), 450);
    }));
}
