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
    svg: "<g transform='translate(11.54 7) scale(0.08174)'><path fill='#34a853' d='M70.585 271.865a371 371 0 0 1 28.911 42.642c7.374 13.982 10.448 23.463 15.837 40.31c3.305 9.308 6.292 12.086 12.714 12.086c6.998 0 10.173-4.726 12.626-12.035c5.094-15.91 9.091-28.052 15.397-39.525c12.374-22.15 27.75-41.833 42.858-60.75c4.09-5.354 30.534-36.545 42.439-61.156c0 0 14.632-27.035 14.632-64.792c0-35.318-14.43-59.813-14.43-59.813l-41.545 11.126l-25.23 66.451l-6.242 9.163l-1.248 1.66l-1.66 2.078l-2.914 3.319l-4.164 4.163l-22.467 18.304l-56.17 32.432z'/><path fill='#fbbc04' d='M12.612 188.892c13.709 31.313 40.145 58.839 58.031 82.995l95.001-112.534s-13.384 17.504-37.662 17.504c-27.043 0-48.89-21.595-48.89-48.825c0-18.673 11.234-31.501 11.234-31.501l-64.489 17.28z'/><path fill='#4285f4' d='M166.705 5.787c31.552 10.173 58.558 31.53 74.893 63.023l-75.925 90.478s11.234-13.06 11.234-31.617c0-27.864-23.463-48.68-48.81-48.68c-23.969 0-37.735 17.475-37.735 17.475v-57z'/><path fill='#1a73e8' d='M30.015 45.765C48.86 23.218 82.02 0 127.736 0c22.18 0 38.89 5.823 38.89 5.823L90.29 96.516H36.205z'/><path fill='#ea4335' d='M12.612 188.892S0 164.194 0 128.414c0-33.817 13.146-63.377 30.015-82.649l60.318 50.759z'/></g>" },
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
