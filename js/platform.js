'use strict';
/* Widok peronu: schemat toru i peronu, pociąg ze składem z PKP PLK i wybór własnego wagonu.
   Otwierany z karty podróży, gdy idziesz na pociąg albo na niego czekasz. */

const PV = { leg: null, data: null, err: '', demo: false, open: false, at: '' };
const pvE = (x) => escapeHtml(String(x ?? ''));
const pvKey = (l) => `pvWagon:${l.line}|${localDate(new Date(l.sched || l.start))}|${l.from.name}`;
const pvMine = (l) => store.get(pvKey(l), '');
const pvNum = (w) => String(w.number || w.order);

// przykładowy skład – tylko w symulacji, gdy PKP PLK nie podał prawdziwego
const PV_DEMO = {
  composition: {
    wagons: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({
      order: n, number: String(n), services: n === 10 ? ['miejsca na rowery'] : [],
      typeName: n <= 2 ? '1 kl.' : n === 4 ? 'bar' : '2 kl.',
    })),
  },
  from: { platform: '3', track: '2' },
};

function pvPlat(l) {
  const f = PV.data && !PV.demo && PV.data.from; // przykładowy skład nie zmienia prawdziwego peronu
  if (f && (f.platform || f.track)) return { p: f.platform || '', t: f.track || '' };
  const m = String(l.track || '').match(/^\s*(\w+)\s*t\.\s*(\w+)/);
  if (m) return { p: m[1], t: m[2] };
  return { p: '', t: l.track || '' };
}
const pvWagons = () => (PV.data && PV.data.composition && PV.data.composition.wagons) || [];

function pvClass(w) {
  const k = wagonKind(w);
  return k.includes('c1') ? '1 kl.' : k.includes('sleep') ? 'sypialny' : k.includes('rest') && !/2\s*\.?\s*kl/i.test(w.typeName || '') ? 'bar' : '2 kl.';
}

// sektory – szacunek: czoło pociągu staje przy końcu peronu, litery co ~60 m od strony czoła
// (lub odwrotnie, jeśli tak ustawisz). PKP PLK nie podaje sektorów ani punktów zatrzymania.
const PV_SEC = 60, PV_LOCO = 19, PV_WL = 26.4;
const pvFlipKey = (l) => 'pvFlip:' + l.from.name;
function pvGeo(l) {
  const ws = pvWagons(), n = ws.length;
  if (!n) return null;
  const c = PV.data.composition, wl = c.length > n * 12 ? Math.min(30, Math.max(15, (c.length - PV_LOCO) / n)) : PV_WL;
  const total = PV_LOCO + n * wl, nSec = Math.min(8, Math.max(2, Math.ceil(total / PV_SEC)));
  const flip = !!store.get(pvFlipKey(l), false);
  const letter = (m) => { let i = Math.min(nSec - 1, Math.floor(m / PV_SEC)); if (flip) i = nSec - 1 - i; return 'ABCDEFGH'[i]; };
  const mid = (w) => PV_LOCO + ((w.order || 1) - 1) * wl + wl / 2;
  return { wl, total, nSec, flip, letter, sec: (w) => letter(mid(w)), mid };
}
const pvSecKey = (l) => pvKey(l) + '|s';

// trasa po peronie: od miejsca, gdzie jesteś (wybrany sektor, domyślnie środek peronu – zwykle tam są schody),
// do bliższych drzwi Twojego wagonu
function pvRoute(l, w) {
  const g = pvGeo(l); if (!g || !w) return null;
  let from = g.total / 2;
  if (PV.at) for (let i = 0; i < g.nSec; i++) if (g.letter(i * PV_SEC + 1) === PV.at) from = Math.min(g.total, (i + 0.5) * PV_SEC);
  const a = PV_LOCO + ((w.order || 1) - 1) * g.wl, doors = [a + 2, a + g.wl - 2];
  const door = Math.abs(doors[0] - from) <= Math.abs(doors[1] - from) ? doors[0] : doors[1];
  const m = Math.abs(door - from), dist = Math.max(5, Math.round(m / 5) * 5);
  return { from, door, dist, near: m < 6, front: door < from, end: door === doors[0] ? 'przednie' : 'tylne' };
}
const pvLetters = (g) => [...Array(g.nSec)].map((_, i) => g.letter(i * PV_SEC + 1)).sort();

// schemat: tory z szynami i podkładami, Twój peron, pociąg na Twoim torze
function pvMap(l) {
  const { p, t } = pvPlat(l), ws = pvWagons(), mine = pvMine(l);
  // tylko Twój tor, Twój peron i sektory
  let s = `<line x1="0" y1="128" x2="390" y2="128" stroke="#2a2f39" stroke-width="11" stroke-dasharray="2 5"/>`
    + `<line x1="0" y1="125" x2="390" y2="125" stroke="#8f80ff" stroke-width="1.5"/><line x1="0" y1="131" x2="390" y2="131" stroke="#8f80ff" stroke-width="1.5"/>`;
  if (t) { const w2 = String(t).length > 2 ? 32 : 24; s += `<rect x="${366 - w2}" y="120" width="${w2}" height="16" rx="5" fill="#7a66f5"/><text x="${366 - w2 / 2}" y="132" fill="#fff" font-size="10" font-weight="800" text-anchor="middle">${pvE(t)}</text>`; }
  // pociąg: czoło po lewej, w kierunku jazdy
  const n = ws.length || 1, gap = 3, avail = 290, ww = Math.max(10, Math.min(26, (avail - 30) / n - gap));
  if (!ws.length) {
    // skład nieznany – zarys pociągu bez zmyślonych wagonów
    s += `<rect x="24" y="121" width="250" height="14" rx="7" fill="#3e4552" stroke="#5a6272" stroke-width="1" stroke-dasharray="4 3"/>`
      + `<text x="149" y="131" fill="#b4bac6" font-size="8.5" font-weight="700" text-anchor="middle">${PV.err === 'load' ? 'sprawdzam skład…' : 'pociąg · skład nieznany'}</text>`;
  }
  if (ws.length) s += `<rect x="24" y="121" width="28" height="14" rx="6" fill="#6b7383"/>`;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i], x = 56 + i * (ww + gap), me = w && mine && pvNum(w) === mine;
    const fill = !w ? '#3e4552' : me ? '#7a66f5' : wagonKind(w).includes('c1') ? '#5d6a86' : '#4b5363';
    s += `<rect x="${x.toFixed(1)}" y="122" width="${ww.toFixed(1)}" height="12" rx="3" fill="${fill}"/>`;
    if (me) s += `<text x="${(x + ww / 2).toFixed(1)}" y="116" fill="#cfc8ff" font-size="10" font-weight="800" text-anchor="middle">${pvE(mine)}</text>`;
  }
  const g = pvGeo(l);
  // peron: biała krawędź, żółta linia bezpieczeństwa, posadzka z tablicami sektorów
  s += `<rect x="22" y="140" width="346" height="76" rx="5" fill="#3a4250"/><rect x="22" y="140" width="346" height="4" fill="#e9eaee"/><rect x="22" y="149" width="346" height="5" fill="#ffd400"/>`;
  const x1 = 24, x2 = g ? 56 + n * (ww + gap) - gap : 366;
  const mw = g && ws.find((w) => pvNum(w) === mine), ms = mw ? g.sec(mw) : '';
  const secs = g ? [...Array(g.nSec)].map((_, i) => [x1 + i * PV_SEC * (x2 - x1) / g.total, Math.min(x2, x1 + (i + 1) * PV_SEC * (x2 - x1) / g.total), g.letter(i * PV_SEC + 1)])
    : [...'ABCDE'].map((L, i) => [x1 + i * (x2 - x1) / 5, x1 + (i + 1) * (x2 - x1) / 5, L]);
  secs.forEach(([a, b, L], i) => {
    const cx = (a + b) / 2, hi = L === ms;
    if (i) s += `<line x1="${a.toFixed(1)}" y1="160" x2="${a.toFixed(1)}" y2="212" stroke="#4f5867" stroke-width="1.5" stroke-dasharray="3 4"/>`;
    if (hi) s += `<rect x="${(a + 2).toFixed(1)}" y="158" width="${(b - a - 4).toFixed(1)}" height="56" rx="6" fill="rgba(255,212,0,.13)"/>`;
    s += `<line x1="${(cx - 7).toFixed(1)}" y1="160" x2="${(cx - 7).toFixed(1)}" y2="168" stroke="#7d8493" stroke-width="1.5"/><line x1="${(cx + 7).toFixed(1)}" y1="160" x2="${(cx + 7).toFixed(1)}" y2="168" stroke="#7d8493" stroke-width="1.5"/>`
      + `<rect x="${(cx - 14).toFixed(1)}" y="168" width="28" height="28" rx="6" fill="${hi ? '#ffd400' : '#2a2f39'}" stroke="${hi ? '#ffd400' : '#59616f'}" stroke-width="1.5"/>`
      + `<text x="${cx.toFixed(1)}" y="188" fill="${hi ? '#111' : '#e6e8ee'}" font-size="16" font-weight="900" text-anchor="middle">${L}</text>`;
  });
  s += `<text x="24" y="230" fill="#8e95a3" font-size="9" font-weight="800">${p ? 'PERON ' + pvE(p) : 'TWÓJ PERON'}${g ? (ms ? ' · stań przy żółtej tablicy ' + ms : '') : ' · sektory orientacyjnie – sprawdź tablice'}</text>`;
  const soon = minsUntil(new Date(l.start)) <= 2;
  s += `<g class="pv-warn${soon ? ' soon' : ''}"><path d="M24 252 l7 -12 l7 12 z" fill="#ffd400"/><text x="31" y="250.5" fill="#111" font-size="9" font-weight="900" text-anchor="middle">!</text>`
    + `<text x="44" y="250" fill="#ffd400" font-size="11" font-weight="800">${soon ? 'Pociąg wjeżdża – odsuń się od krawędzi peronu!' : 'Nie zbliżaj się do krawędzi – stój za żółtą linią'}</text></g>`;
  const r = mw && pvRoute(l, mw);
  if (r) {
    const k = (x2 - x1) / g.total, sx = (x1 + r.from * k).toFixed(1), dx = (x1 + r.door * k).toFixed(1);
    s += `<path d="M${sx} 205 H${dx} V136" fill="none" stroke="#7a66f5" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<path d="M${sx} 205 H${dx} V136" fill="none" stroke="#cfc8ff" stroke-width="1.5" stroke-dasharray="1.5 5" stroke-linecap="round"/>`
      + `<rect x="${(+dx - 3).toFixed(1)}" y="130" width="6" height="8" rx="1.5" fill="#fff"/>`
      + `<circle cx="${sx}" cy="205" r="9" fill="#7a66f5" opacity=".3"/><circle cx="${sx}" cy="205" r="5" fill="#fff"/><circle cx="${sx}" cy="205" r="3.4" fill="#7a66f5"/>`;
  }
  const head = tfBase(l.headsign || l.to.name);
  s += `<text x="24" y="104" fill="#9aa3b2" font-size="10" font-weight="700">← kierunek jazdy: ${pvE(head)}</text>`;
  return `<svg class="pv-map" viewBox="0 86 390 174" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Schemat: ${pvE(p ? 'peron ' + p : 'Twój peron')}${t ? ', tor ' + pvE(t) : ''}${ms ? ', Twój wagon w sektorze ' + ms : ''}">${s}</svg>`;
}

function pvSheet(l) {
  const ws = pvWagons(), mine = pvMine(l), w = ws.find((x) => pvNum(x) === mine);
  const { p, t } = pvPlat(l);
  let body;
  if (!ws.length) {
    const m = minsUntil(new Date(l.start));
    const why = PV.err === 'load' ? '<span class="spinner"></span> Sprawdzam skład wagonów w PKP PLK…'
      : /klucz|api ?key|401|403|notfound/i.test(PV.err) ? 'Skład wagonów chwilowo niedostępny – PKP PLK nie przyjmuje klucza pośrednika (Ustawienia).'
      : pvE(PV.err || 'PKP PLK nie podaje składu tego pociągu.');
    body = `<div class="pv-tiles t3"><div class="sec"><small>Peron</small><b>${pvE(p || '–')}</b></div><div class="sec"><small>Tor</small><b>${pvE(t || '–')}</b></div><div><small>Odjazd</small><b>${fmtClock(new Date(l.start))}</b>${m >= 0 && m < 90 ? `<small>${m <= 0 ? 'teraz' : 'za ' + m + ' min'}</small>` : ''}</div></div>
      ${p || t ? `<div class="pv-route"><b>${p ? 'Idź na peron ' + pvE(p) : 'Tor ' + pvE(t)}</b><span>${p && t ? `czekaj przy torze ${pvE(t)} – pociąg do: ${pvE(tfBase(l.headsign || l.to.name))}` : 'sprawdź na tablicy przy wejściu na peron'}</span></div>` : ''}
      <div class="pv-empty small">${why}</div>`;
  } else {
    const strip = ws.map((x, k) => `<button class="pv-w${pvNum(x) === mine ? ' me' : ''}${wagonKind(x).includes('c1') ? ' c1' : ''}" data-k="${k}" aria-pressed="${pvNum(x) === mine}"><b>${pvE(pvNum(x))}</b><small>${pvE(pvClass(x))}</small></button>`).join('');
    const tiles = w
      ? `<div class="pv-tiles t3"><div class="sec"><small>Sektor</small><b>≈ ${pvE(pvGeo(l).sec(w))}</b></div><div><small>Od czoła</small><b>${w.order}. wagon</b></div><div><small>Klasa</small><b>${pvE(pvClass(w))}</b></div></div>
        ${(() => { const r = pvRoute(l, w), g = pvGeo(l); return `<div class="pv-route"><b>${r.near ? 'Jesteś przy drzwiach' : '≈ ' + r.dist + ' m'}</b><span>${r.near ? `${r.end} drzwi wagonu ${pvE(mine)}` : `${r.front ? 'w lewo, w stronę czoła pociągu' : 'w prawo, w stronę końca pociągu'}, do ${r.end === 'przednie' ? 'przednich' : 'tylnych'} drzwi wagonu ${pvE(mine)}`}</span></div>
        <div class="pv-at"><small>Gdzie jesteś na peronie?</small><button data-at="" class="${PV.at ? '' : 'on'}" aria-pressed="${!PV.at}">Środek</button>${pvLetters(g).map((L) => `<button data-at="${L}" class="${PV.at === L ? 'on' : ''}" aria-pressed="${PV.at === L}">${L}</button>`).join('')}</div>`; })()}
        <div class="pv-sec-n">Szacunek: czoło pociągu przy końcu peronu, ${pvGeo(l).flip ? 'sektor A od strony końca składu' : 'sektor A od strony czoła'}; bez wybranego sektora start na środku peronu. Sprawdź litery na tablicach. <button class="pv-flip" data-pv="flip">Litery są odwrotnie</button></div>`
        + (w.destination && w.destination !== l.to.name ? `<div class="pv-note">Ten wagon jedzie do: ${pvE(w.destination)}</div>` : '')
        + (w.services && w.services.length ? `<div class="pv-note muted">${w.services.map(pvE).join(' · ')}</div>` : '')
      : `<div class="pv-hint">Dotknij swojego wagonu – numer jest na bilecie.</div>`;
    const stripH = `<div class="pv-strip"><span class="pv-loco" aria-label="Lokomotywa, czoło pociągu"></span>${strip}</div>`;
    body = w ? `${tiles.replace('<div class="pv-at">', stripH + '<div class="pv-at">')}` : `${stripH}${tiles}`;
    body += `
      ${w ? '' : '<div class="pv-leg"><span><i class="c1"></i>1 klasa</span><span><i></i>2 klasa</span><span><i class="me"></i>Twój wagon</span></div>'}`;
  }
  const src = PV.demo ? 'przykładowy skład (symulacja)' : ws.length ? 'skład wg PKP PLK' : PV.err === 'load' ? '' : 'peron i tor wg rozkładu na żywo';
  return `<div class="pv-hd"><b>${w ? `Twój wagon: ${pvE(mine)}` : 'Widok peronu'}</b><span>${pvE([p ? 'peron ' + p : '', t ? 'tor ' + t : ''].filter(Boolean).join(' · '))}</span></div>
    ${body}
    ${src ? `<div class="pv-src">${pvE(src)}</div>` : ''}
    <button class="pv-ok" data-pv="close">Gotowe</button>`;
}

function pvDraw() {
  const o = $('#pv'); if (!o || !PV.leg) return;
  const l = PV.leg;
  o.querySelector('.pv-top').innerHTML = `<b>${pvE(l.from.name)}</b><span>${pvE(l.line)} → ${pvE(tfBase(l.headsign || l.to.name))} · ${fmtClock(new Date(l.start))}</span>`;
  o.querySelector('.pv-mapbox').innerHTML = pvMap(l);
  o.querySelector('.pv-sheet').innerHTML = pvSheet(l);
  const g = pvGeo(l), mw = pvWagons().find((w) => pvNum(w) === pvMine(l));
  store.set(pvSecKey(l), g && mw ? g.sec(mw) : '');
  const me = o.querySelector('.pv-w.me');
  if (me) me.scrollIntoView({ block: 'nearest', inline: 'center' });
}

async function pvLoad(l) {
  PV.data = null; PV.demo = false; PV.err = 'load';
  pvDraw();
  let data = null;
  if (plkProxy) {
    try { data = await fetchComposition(l); } catch (e) { PV.err = e.message || 'Brak danych z PKP PLK'; }
  } else PV.err = 'Skład pojawi się po podłączeniu pośrednika PKP PLK w Ustawieniach.';
  if (PV.leg !== l) return;
  const ok = data && data.composition && data.composition.wagons && data.composition.wagons.length;
  if (ok) { PV.data = data; PV.err = ''; }
  else if (TRK.sim) { PV.data = PV_DEMO; PV.demo = true; PV.err = ''; }
  else { PV.data = data; if (PV.err === 'load') PV.err = 'PKP PLK nie podaje składu dla tego kursu.'; }
  pvDraw();
}

function pvOpen(l) {
  let o = $('#pv');
  if (!o) {
    o = document.createElement('div'); o.id = 'pv'; o.hidden = true;
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', 'Widok peronu');
    o.innerHTML = '<div class="pv-top"></div><button class="pv-x" data-pv="close" aria-label="Zamknij"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button><div class="pv-mapbox"></div><div class="pv-sheet"></div>';
    document.body.appendChild(o);
    o.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.pv === 'close') return pvClose();
      if (b.dataset.at !== undefined) { PV.at = b.dataset.at; try { navigator.vibrate && navigator.vibrate(10); } catch {} pvDraw(); return; }
      if (b.dataset.pv === 'flip' && PV.leg) { const k = pvFlipKey(PV.leg); store.set(k, !store.get(k, false)); pvDraw(); TF.key = ''; tfRender(); return; }
      if (b.classList.contains('pv-w') && PV.leg) {
        const w = pvWagons()[+b.dataset.k]; if (!w) return;
        const k = pvKey(PV.leg), same = store.get(k, '') === pvNum(w);
        store.set(k, same ? '' : pvNum(w));
        try { navigator.vibrate && navigator.vibrate(12); } catch {}
        pvDraw(); TF.key = ''; tfRender();
      }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && PV.open) pvClose(); });
  }
  if (PV.leg !== l) PV.at = '';
  PV.leg = l; PV.open = true;
  o.hidden = false; o.classList.remove('out');
  if (typeof tfMenu === 'function') tfMenu(false);
  pvLoad(l);
  setTimeout(() => { const x = o.querySelector('.pv-x'); x && x.focus({ preventScroll: true }); }, 50);
}
function pvClose() {
  const o = $('#pv'); if (!o || o.hidden) return;
  PV.open = false;
  o.classList.add('out');
  setTimeout(() => { if (!PV.open) { o.hidden = true; o.classList.remove('out'); } }, 220);
}

// przycisk na karcie podróży, gdy idziesz na pociąg lub czekasz na peronie
const pvBaseCard = tfCard;
tfCard = function (ph, d, t) {
  const h = pvBaseCard(ph, d, t);
  if ((ph.kind !== 'walk' && ph.kind !== 'wait') || !ph.leg || ph.leg.mode !== 'rail') return h;
  if (ph.kind === 'walk' && ph.board.at - d > 1500) return h;
  const mine = pvMine(ph.leg);
  return h + `<button class="pv-open" data-a="pv"><span class="pv-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#cfc8ff" stroke-width="2" stroke-linecap="round"><path d="M3 8h18M3 16h18"/><rect x="5" y="10" width="14" height="4" rx="1.5"/></svg></span><span>Widok peronu</span><small>${mine ? 'wagon ' + pvE(mine) + (store.get(pvSecKey(ph.leg), '') ? ' · sektor ≈ ' + pvE(store.get(pvSecKey(ph.leg), '')) : '') : 'wybierz wagon'}</small></button>`;
};
$('#trk').addEventListener('click', (e) => {
  const b = e.target.closest('#tf button[data-a="pv"]');
  if (!b || !TRK.on) return;
  const ph = trkPhase(TRK.d, trkNow());
  if (ph.leg) pvOpen(ph.leg);
}, true);

const pvBaseStop = stopTracking;
stopTracking = function (...a) { pvClose(); return pvBaseStop.apply(this, a); };
