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

// numery sąsiednich torów i peronów wg układu dworca (ekran Dworce): sloty schematu nad i pod Twoim torem
const PV_ST = new Map(); // stacja -> { stop, rows } (odjazdy do ustalenia układu torów)
function pvStation(l) {
  if (typeof DW !== 'undefined' && DW.stop && DW.rows.length && tfBase(DW.stop.name) === tfBase(l.from.name)) return { stop: DW.stop, rows: DW.rows };
  return PV_ST.get(l.fromId || l.from.stopId || l.from.name) || null;
}
async function pvLoadStation(l) {
  const id = l.fromId || l.from.stopId;
  if (!id || typeof dwTrain !== 'function' || pvStation(l) || PV_ST.has(id)) return;
  PV_ST.set(id, null);
  try {
    const r = await fetch(`${TR_API}stoptimes?${new URLSearchParams({ stopId: id, n: '60' })}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const rows = (d.stopTimes || []).map((x) => { const y = parseStopTime(x, false); y.tr = dwTrain(x); return y; });
    const stop = { id, name: l.from.name, lat: l.from.lat, lon: l.from.lon };
    PV_ST.set(id, { stop, rows });
    dwFetchOsm(stop).then(() => { if (PV.leg === l) pvDraw(); });
    if (PV.leg === l) pvDraw();
  } catch { PV_ST.delete(id); }
}
function pvNbr(l, p, t) {
  const out = {};
  const st = typeof dwLayout === 'function' && t ? pvStation(l) : null;
  if (!st) return out;
  let it = dwLayout(st.rows, st.stop).items;
  let i = it.findIndex((x) => x.k === 't' && x.ref === dwRef(t));
  if (i < 0) return out;
  if (it[i - 1] && it[i - 1].k === 'p' && (!p || it[i - 1].ref === dwRef(p))) { it = [...it].reverse(); i = it.length - 1 - i; }
  if (!it[i + 1] || it[i + 1].k !== 'p') return out;
  const put = (y, j, k) => { const x = it[j]; if (x && x.k === k) out[y] = x.ref; };
  put(84, i - 1, 't'); put(52, i - 2, 'p'); put(40, i - 3, 't');
  put(184, i + 2, 't'); put(228, i + 3, 't'); put(240, i + 4, 'p'); put(272, i + 5, 't');
  if (out[52] && !out[84]) delete out[52];
  return out;
}

// schemat: tory z szynami i podkładami, Twój peron, pociąg na Twoim torze
function pvMap(l) {
  const { p, t } = pvPlat(l), ws = pvWagons(), mine = pvMine(l);
  const tr = (y, hi, dim) => `<g opacity="${dim ? 0.45 : 1}"><line x1="0" y1="${y}" x2="390" y2="${y}" stroke="#2a2f39" stroke-width="11" stroke-dasharray="2 5"/>`
    + `<line x1="0" y1="${y - 3}" x2="390" y2="${y - 3}" stroke="${hi ? '#8f80ff' : '#4a5160'}" stroke-width="1.5"/><line x1="0" y1="${y + 3}" x2="390" y2="${y + 3}" stroke="${hi ? '#8f80ff' : '#4a5160'}" stroke-width="1.5"/></g>`;
  const x0 = (y1, y2, xa, xb) => [-3, 3].map((dd) => `<line x1="${xa}" y1="${y1 + dd}" x2="${xb}" y2="${y2 + dd}" stroke="#4a5160" stroke-width="1.5" opacity=".6"/>`).join('');
  let s = '';
  // sąsiednie tory i perony (tło, bez numerów)
  s += tr(40, 0, 1) + tr(84, 0, 1) + `<rect x="22" y="52" width="346" height="20" rx="5" fill="#252a33" opacity=".7"/>`;
  s += tr(128, 1, 0);
  s += `<rect x="22" y="140" width="346" height="38" rx="7" fill="#323a48" stroke="#7a66f5" stroke-width="2"/>`;
  s += `<text x="30" y="159" fill="#cfc8ff" font-size="9" font-weight="800">${p ? 'PERON ' + pvE(p) : 'TWÓJ PERON'}</text>`;
  s += tr(184, 0, 0) + tr(228, 0, 1) + `<rect x="22" y="240" width="346" height="20" rx="5" fill="#252a33" opacity=".7"/>` + tr(272, 0, 1);
  s += x0(84, 128, 0, 22) + x0(184, 228, 368, 390) + x0(40, 84, 368, 390);
  if (t) s += `<rect x="334" y="120" width="${String(t).length > 2 ? 32 : 24}" height="16" rx="5" fill="#7a66f5"/><text x="${334 + (String(t).length > 2 ? 16 : 12)}" y="132" fill="#fff" font-size="10" font-weight="800" text-anchor="middle">${pvE(t)}</text>`;
  // pociąg: czoło po lewej, w kierunku jazdy
  const n = ws.length || 1, gap = 3, avail = 290, ww = Math.max(10, Math.min(26, (avail - 30) / n - gap));
  // sąsiednie tory i perony z prawdziwymi numerami (układ z ekranu Dworce, gdy jest)
  const nb = pvNbr(l, p, t);
  const tl = (y, r) => r ? `<rect x="338" y="${y - 8}" width="${r.length > 2 ? 28 : 20}" height="16" rx="5" fill="#2f3540"/><text x="${338 + (r.length > 2 ? 14 : 10)}" y="${y + 4}" fill="#9aa1ad" font-size="10" font-weight="800" text-anchor="middle">${pvE(r)}</text>` : '';
  const pl = (y, r) => r ? `<text x="30" y="${y}" fill="#7d8493" font-size="8.5" font-weight="800">PERON ${pvE(r.toUpperCase())}</text>` : '';
  s += tl(40, nb[40]) + tl(84, nb[84]) + tl(184, nb[184]) + tl(228, nb[228]) + tl(272, nb[272]) + pl(65, nb[52]) + pl(253, nb[240]);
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
  if (g) {
    const x1 = 24, x2 = 56 + n * (ww + gap) - gap, k = (x2 - x1) / g.total, mw = ws.find((w) => pvNum(w) === mine), ms = mw ? g.sec(mw) : '';
    for (let i = 0; i < g.nSec; i++) {
      const a = x1 + i * PV_SEC * k, b = Math.min(x2, x1 + (i + 1) * PV_SEC * k), cx = (a + b) / 2, L = g.letter(i * PV_SEC + 1);
      if (i) s += `<line x1="${a.toFixed(1)}" y1="163" x2="${a.toFixed(1)}" y2="177" stroke="#5a6272" stroke-width="1.5"/>`;
      if (L === ms) s += `<rect x="${(cx - 9).toFixed(1)}" y="163" width="18" height="14" rx="4" fill="#7a66f5"/>`;
      s += `<text x="${cx.toFixed(1)}" y="174" fill="${L === ms ? '#fff' : '#b4bac6'}" font-size="10" font-weight="800" text-anchor="middle">${L}</text>`;
    }
    const r = mw && pvRoute(l, mw);
    if (r) {
      const sx = (x1 + r.from * k).toFixed(1), dx = (x1 + r.door * k).toFixed(1);
      s += `<path d="M${sx} 148 H${dx} V136" fill="none" stroke="#7a66f5" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`
        + `<path d="M${sx} 148 H${dx} V136" fill="none" stroke="#cfc8ff" stroke-width="1.5" stroke-dasharray="1.5 5" stroke-linecap="round"/>`
        + `<rect x="${(+dx - 3).toFixed(1)}" y="130" width="6" height="8" rx="1.5" fill="#fff"/>`
        + `<circle cx="${sx}" cy="148" r="9" fill="#7a66f5" opacity=".3"/><circle cx="${sx}" cy="148" r="5" fill="#fff"/><circle cx="${sx}" cy="148" r="3.4" fill="#7a66f5"/>`;
    }
  }
  const head = tfBase(l.headsign || l.to.name);
  s += `<text x="24" y="108" fill="#9aa3b2" font-size="10" font-weight="700">← kierunek jazdy: ${pvE(head)}</text>`;
  return `<svg class="pv-map" viewBox="0 30 390 250" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Schemat: ${pvE(p ? 'peron ' + p : 'Twój peron')}${t ? ', tor ' + pvE(t) : ''}, pociąg ${ws.length ? ws.length + ' wagonów' : ''}">${s}</svg>`;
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
  pvLoadStation(l);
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
