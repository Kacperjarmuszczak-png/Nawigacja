/* Kapsułki ekranu startowego: okna wyrastają z dotkniętej kapsułki i wracają do niej przy zamknięciu.
   Zasady, bez których na iPhonie wszystko migocze:
   - szkło (backdrop-filter) nigdy nie dostaje opacity – inaczej traci rozmycie i prześwituje mapa;
     gaśnie i pojawia się tylko treść okna,
   - na czas okna kapsułka znika, a jej ikonę pokazuje osobna warstwa, więc napisy nie nakładają się na siebie,
   - reszta ekranu głównego zostaje na miejscu. */

const CAP = { tap: null, from: {}, pop: null };
const CAP_SRC = '#ti-search, #ti-settings, #ti-wx, .ti-chip, .fab';
const CAP_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'; // krzywa paneli iOS: szybki start, długie wyhamowanie, bez odbicia
const CAP_IN = 520, CAP_OUT = 400;
const capCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const capGlass = (el) => el.matches('.ti-search, .ti-btn, .ti-wx, .ti-chip');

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
const capBig = (el) => ({ transform: 'translate(0px, 0px) scale(1)', clipPath: `inset(0px 0px 0px 0px round ${parseFloat(getComputedStyle(el).borderTopLeftRadius) || 28}px)` });

// treść okna (bez samego szkła) pojawia się lub gaśnie
function capBody(el, show) {
  const o = show ? { duration: 140, delay: 30, easing: 'ease-out', fill: 'backwards' } : { duration: 150, easing: 'ease-out', fill: 'forwards' };
  [...el.children].forEach((c) => c.animate([{ opacity: show ? 0 : 1 }, { opacity: show ? 1 : 0 }], o));
}
// ikona i napis kapsułki na osobnej warstwie nad oknem
function capIcon(btn, r, show) {
  if (!capGlass(btn)) return null;
  const L = document.createElement('div'), c = btn.cloneNode(true);
  L.className = 'tis-glass cap-icl'; L.setAttribute('aria-hidden', 'true');
  c.classList.remove('cap-away'); c.removeAttribute('id'); c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
  Object.assign(L.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  L.appendChild(c); document.body.appendChild(L);
  L.animate([{ opacity: show ? 0 : 1 }, { opacity: show ? 1 : 0 }], show ? { duration: 200, delay: CAP_OUT - 250, easing: 'ease-out', fill: 'both' } : { duration: 130, easing: 'ease-out', fill: 'forwards' })
    .finished.then(() => { if (!show) L.remove(); }).catch(() => L.remove());
  return L;
}
const capBack = (btn) => { if (btn) btn.classList.remove('cap-away'); };
const capHold = (ms) => { if (typeof HWX !== 'undefined') HWX.hold = performance.now() + ms; }; // tło pogody stoi, gdy coś się rusza

function capOpen(el, btn, r) {
  if (capCalm()) return;
  el.getAnimations().forEach((a) => a.cancel());
  el.style.animation = 'none';
  const p = el.getBoundingClientRect();
  if (!p.width || !p.height) return;
  capHold(CAP_IN + 60);
  capIcon(btn, r, false);
  if (capGlass(btn)) btn.classList.add('cap-away');
  el.style.transformOrigin = '0 0';
  capBody(el, true);
  const big = capBig(el);
  el.animate([capSmall(r, p), big], { duration: CAP_IN, easing: CAP_EASE }).finished.then(() => {
    el.style.transformOrigin = '';
    // cień rozchodzi się dopiero, gdy okno stoi
    el.animate([{ clipPath: big.clipPath }, { clipPath: 'inset(-70px -70px -70px -70px round 100px)' }], { duration: 260, easing: 'ease-out' });
  }).catch(() => {});
}

function capClose(g, btn, r, done) {
  const p = g.getBoundingClientRect(), L = btn.isConnected ? capIcon(btn, r, true) : null;
  capHold(CAP_OUT + 60);
  g.style.transformOrigin = '0 0';
  capBody(g, false);
  const end = () => { capBack(btn); done(); if (L) L.remove(); };
  g.animate([capBig(g), capSmall(r, p)], { duration: CAP_OUT, easing: CAP_EASE, fill: 'forwards' }).finished.then(end).catch(end);
}

/* ---- panele (wyszukiwanie, ustawienia, sklepy, dworce, odjazdy) ---- */
showSheet = ((orig) => function (...a) {
  const before = visibleSheet(), tap = CAP.tap;
  const r = orig.apply(this, a);
  const now = visibleSheet();
  if (now !== before && now) {
    const el = $(now);
    if (HOME_CAPS.includes(now) && tap && tap.el.matches('.top-island *') && performance.now() - tap.t < 500) {
      CAP.from[now] = tap; CAP.tap = null;
      capOpen(el, tap.el, tap.r);
    } else { delete CAP.from[now]; el.style.animation = ''; }
    // okno nie wróciło do kapsułki (np. wybrano miejsce) – kapsułka i tak ma być z powrotem
    document.querySelectorAll('.cap-away').forEach((b) => {
      if (!b.dataset.closing && !(CAP.pop && CAP.pop.btn === b) && !Object.values(CAP.from).some((f) => f.el === b)) capBack(b);
    });
  }
  return r;
})(showSheet);

// wołane z ghostOut: kopia zamykanego panelu wraca do swojej kapsułki
function capGhost(el, g, next) {
  const from = CAP.from['#' + el.id];
  delete CAP.from['#' + el.id];
  if (!from || next !== '#sheet-home' || !HOME.mini || capCalm()) return false;
  g.style.setProperty('animation', 'none', 'important');
  from.el.dataset.closing = '1';
  capClose(g, from.el, from.r, () => { delete from.el.dataset.closing; g.remove(); });
  return true;
}

/* ---- małe okienka przy kapsułkach ---- */
function capPopClose() {
  const p = CAP.pop; if (!p) return;
  CAP.pop = null;
  p.btn.setAttribute('aria-expanded', 'false');
  const end = () => { p.box.remove(); };
  p.box.style.pointerEvents = 'none';
  if (capCalm() || !p.btn.isConnected || !p.btn.getClientRects().length) { capBack(p.btn); return end(); }
  p.btn.dataset.closing = '1';
  capClose(p.box, p.btn, p.btn.getBoundingClientRect(), () => { delete p.btn.dataset.closing; end(); });
}
function capPop(btn, label, html, wire) {
  if (CAP.pop) { const same = CAP.pop.btn === btn; capPopClose(); if (same) return null; }
  if (btn.dataset.closing) return null;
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
  capOpen(box, btn, b);
  return box;
}
document.addEventListener('pointerdown', (e) => {
  if (CAP.pop && !CAP.pop.box.contains(e.target) && !CAP.pop.btn.contains(e.target)) capPopClose();
}, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape') capPopClose(); });
addEventListener('resize', () => { if (CAP.pop) { capBack(CAP.pop.btn); CAP.pop.btn.setAttribute('aria-expanded', 'false'); CAP.pop.box.remove(); CAP.pop = null; } });

// „Pojazdy na żywo” – istniejące okienko, ta sama animacja z przycisku w pasku
function capLiveToggle(show) {
  const pop = $('#live-pop'), btn = $('#btn-live');
  if (show) { pop.hidden = false; capOpen(pop, btn, btn.getBoundingClientRect()); return; }
  if (pop.hidden) return;
  const r = pop.getBoundingClientRect(), g = pop.cloneNode(true);
  g.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
  g.querySelectorAll('input').forEach((x, i) => { x.checked = pop.querySelectorAll('input')[i].checked; });
  pop.hidden = true;
  if (capCalm()) return;
  g.removeAttribute('id');
  Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', right: 'auto', bottom: 'auto', margin: 0, pointerEvents: 'none', animation: 'none' });
  document.body.appendChild(g);
  capClose(g, btn, btn.getBoundingClientRect(), () => g.remove());
}

/* ---- pogoda: teraz i najbliższe godziny ---- */
$('#ti-wx').addEventListener('click', () => {
  const w = state.wx || {}, h = state.here || lastPos;
  const at = [...Array(6)].map((_, i) => { const d = new Date(Date.now() + (i + 1) * 3600000); d.setMinutes(0, 0, 0); return d; });
  const hours = (c) => at.map((d) => {
    const x = c && wxPick(c, d);
    return `<div class="cw-i"><small>${d.getHours()}:00</small>${x ? wxIcon(x.code, x.day) : '<i></i>'}<b>${x ? x.temp + '°' : '–'}</b><small class="cw-p">${x && x.pop >= 20 ? x.pop + '%' : ''}</small></div>`;
  }).join('');
  const have = h && wxCache.get(wxKey(h.lat, h.lon)); // zapisana prognoza: godziny są od pierwszej klatki
  const box = capPop($('#ti-wx'), 'Pogoda', `<div class="cw-now">${wxIcon(w.code, w.day)}<b>${$('#weather-t').textContent}</b><span>${escapeHtml(WX_DESC(w.code))}<small>teraz, w Twojej okolicy</small></span></div><div class="cw-h">${hours(have)}</div>`);
  if (!box || !h || (have && Date.now() - have.t < 30 * 60000)) return;
  wxLoad(h.lat, h.lon).then((c) => { if (c) box.querySelector('.cw-h').innerHTML = hours(c); else throw 0; }).catch(() => {
    if (have) return;
    const e = box.querySelector('.cw-h'); e.className = 'cw-e'; e.textContent = 'Nie udało się pobrać prognozy na kolejne godziny.';
  });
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

/* ---- panel, który urósł po wczytaniu danych: dorasta płynnie w górę zamiast przeskoczyć ---- */
if ('ResizeObserver' in window) {
  const H = new Map();
  const ro = new ResizeObserver((L) => L.forEach(({ target: el }) => {
    const h = el.offsetHeight, was = H.get(el) || 0;
    H.set(el, el.hidden ? 0 : h);
    if (!was || h - was < 24 || el.hidden || capCalm() || el.id === 'sheet-search') return;
    const R = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 38;
    if (el.getAnimations().some((a) => a.playState === 'running' && !a.capGrow)) return;
    const a = el.animate([{ clipPath: `inset(${h - was}px 0px 0px 0px round ${R}px)` }, { clipPath: `inset(0px 0px 0px 0px round ${R}px)` }], { duration: 420, easing: CAP_EASE });
    a.capGrow = true;
  }));
  SHEETS.forEach((s) => { if (s !== '#sheet-home') ro.observe($(s)); });
}
