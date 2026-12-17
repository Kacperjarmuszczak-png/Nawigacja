'use strict';

/* =========================================================
   Aplikacja jest do komunikacji i szybkiego wyszukiwania tras.
   Prowadzenie autem, rowerem i pieszo przekazujemy do
   Map Petal, Map Google albo Map Apple.
   ========================================================= */

const HO_MODES = {
  car: { g: 'driving', a: 'd', p: 'drive', n: 'autem' },
  bike: { g: 'bicycling', a: 'cycling', p: 'bicycle', n: 'rowerem' },
  foot: { g: 'walking', a: 'w', p: 'walk', n: 'pieszo' },
};
// Kolejność propozycji: Mapy Petal, Mapy Google, Mapy Apple
const HO_APPS = [
  { k: 'petal', n: 'Mapy Petal', s: 'Petal',
    svg: '<path d="M22 8c4.6 3.4 7 7.2 7 11.2a7 7 0 0 1-14 0C15 15.2 17.4 11.4 22 8z" fill="#fff"/><path d="M22 26.2V36" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M22 31c2.6-2.8 5.4-3.6 8-3.2-.6 2.8-3.6 4.6-8 4.6z" fill="#fff" opacity=".85"/>' },
  { k: 'google', n: 'Mapy Google', s: 'Google',
    svg: '<path d="M0 30 30 0h6L0 36z" fill="#fbbc04" opacity=".9"/><path d="M22 37s-9-8.3-9-15.4a9 9 0 0 1 18 0C31 28.7 22 37 22 37z" fill="#ea4335"/><path d="M13.3 19.3A9 9 0 0 1 22 12.6v9z" fill="#4285f4"/><path d="M22 12.6a9 9 0 0 1 8.7 6.7H22z" fill="#34a853"/><circle cx="22" cy="21.6" r="3.4" fill="#fff"/>' },
  { k: 'apple', n: 'Mapy Apple', s: 'Apple',
    svg: '<path d="M0 0h20L0 22z" fill="#9fdc8f"/><path d="M44 26v18H24z" fill="#9fdc8f"/><path d="M-2 34 34-2l6 6L4 40z" fill="#fff"/><path d="M0 35 35 0" stroke="#ffcc00" stroke-width="2.4"/><circle cx="29" cy="29" r="9" fill="#0a84ff"/><path d="m33.6 24.4-9.2 3.9 3.8 1 1 3.8z" fill="#fff"/>' },
];
const hoIcon = (a, cls = '') => `<i class="ho-ic ${a.k} ${cls}"><svg viewBox="0 0 44 44" aria-hidden="true">${a.svg}</svg></i>`;
$('#handoff .ho-row').innerHTML = HO_APPS.map((a) => `<button class="ho-btn" data-app="${a.k}" disabled>${hoIcon(a)}<b>${a.n}</b></button>`).join('');

const hoLL = (p) => `${(+p.lat).toFixed(6)},${(+p.lon).toFixed(6)}`;

function handoffUrl(app, to, mode, from) {
  const m = HO_MODES[mode] || HO_MODES.car;
  if (app === 'google') {
    const q = new URLSearchParams({ api: '1', destination: hoLL(to), travelmode: m.g, dir_action: 'navigate' });
    if (from) q.set('origin', hoLL(from));
    return `https://www.google.com/maps/dir/?${q}`;
  }
  if (app === 'apple') {
    if (m.a === 'cycling') { // rower: nowy format linku Map Apple
      const q = new URLSearchParams({ destination: hoLL(to), mode: 'cycling' });
      if (from) q.set('source', hoLL(from));
      return `https://maps.apple.com/directions?${q}`;
    }
    const q = new URLSearchParams({ daddr: hoLL(to), dirflg: m.a });
    if (from) q.set('saddr', hoLL(from));
    return `https://maps.apple.com/?${q}`;
  }
  const q = new URLSearchParams({ daddr: hoLL(to), type: m.p });
  if (from) q.set('saddr', hoLL(from));
  return `petalmaps://route?${q}`;
}

// from: tylko gdy start jest inny niż bieżąca pozycja (wtedy mapa sama weźmie GPS)
function handoff(app, to, mode, from) {
  if (!to) return;
  const url = handoffUrl(app, to, mode, from);
  if (app === 'petal') {
    let gone = false;
    const hide = () => { gone = true; };
    document.addEventListener('visibilitychange', hide, { once: true });
    location.href = url;
    setTimeout(() => { if (!gone && !document.hidden) toast('Nie udało się otworzyć Map Petal – czy jest zainstalowana na tym telefonie?', 4000); }, 1800);
    return;
  }
  const w = window.open(url, '_blank', 'noopener');
  if (!w) location.href = url;
}

$('#handoff').addEventListener('click', (e) => {
  const b = e.target.closest('.ho-btn');
  if (!b || b.disabled || !state.dest) return;
  handoff(b.dataset.app, state.dest, state.mode, state.from || null);
});

// przyciski aktywne razem z wyznaczoną trasą
{
  const go = $('#btn-go');
  const sync = () => document.querySelectorAll('#handoff .ho-btn').forEach((b) => { b.disabled = !state.dest; });
  new MutationObserver(sync).observe(go, { attributes: true, attributeFilter: ['disabled'] });
  sync();
}

// W planie komunikacji „Prowadź pieszo” do przystanku też otwiera aplikację map
function walkHandoffHtml(i) {
  return `<div class="ho-mini" data-leg="${i}"><span>Prowadź pieszo w:</span>${HO_APPS.map((a) => `<button class="ho-chip" data-app="${a.k}">${hoIcon(a, 'sm')}${a.s}</button>`).join('')}</div>`;
}
$('#trip-timeline').addEventListener('click', (e) => {
  const b = e.target.closest('.ho-chip');
  if (!b || !state.trip) return;
  const leg = state.trip.legs[+b.closest('.ho-mini').dataset.leg];
  if (leg) handoff(b.dataset.app, leg.to, 'foot', state.from || null);
});

// Wbudowane prowadzenie zostaje tylko dla komunikacji
{
  const base = startNav;
  startNav = function (sim) {
    if (!state.route || state.route.mode !== 'transit') { toast('Prowadzenie autem, rowerem i pieszo – w Petal, Google lub Apple'); return; }
    base(sim);
  };
}
