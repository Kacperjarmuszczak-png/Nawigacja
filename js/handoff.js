'use strict';

/* =========================================================
   Aplikacja jest do komunikacji i szybkiego wyszukiwania tras.
   Prowadzenie autem, rowerem i pieszo przekazujemy do
   Petal Maps, Map Google albo Map Apple.
   ========================================================= */

const HO_MODES = {
  car: { g: 'driving', a: 'd', p: 'drive', n: 'autem' },
  bike: { g: 'bicycling', a: 'cycling', p: 'bicycle', n: 'rowerem' },
  foot: { g: 'walking', a: 'w', p: 'walk', n: 'pieszo' },
};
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
    setTimeout(() => { if (!gone && !document.hidden) toast('Nie udało się otworzyć Petal Maps – czy jest zainstalowana na tym telefonie?', 4000); }, 1800);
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
  return `<div class="ho-mini" data-leg="${i}"><span>Prowadź pieszo w:</span>${['petal', 'google', 'apple'].map((a) => `<button class="ho-chip" data-app="${a}">${{ petal: 'Petal', google: 'Google', apple: 'Apple' }[a]}</button>`).join('')}</div>`;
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
