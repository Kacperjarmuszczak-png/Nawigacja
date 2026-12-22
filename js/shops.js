'use strict';

/* =========================================================
   Sklepy w pobliżu: Biedronka, Lidl, Dino, Żabka… od najbliższego
   (OpenStreetMap / Overpass, godziny otwarcia z opening_hours)
   ========================================================= */

const SHOP_BRANDS = [
  { k: 'biedronka', n: 'Biedronka', re: /biedronk/i, c: '#e30613', t: '#ffd200' },
  { k: 'lidl', n: 'Lidl', re: /\blidl\b/i, c: '#0050aa', t: '#fff000' },
  { k: 'dino', n: 'Dino', re: /\bdino\b/i, c: '#d6001c', t: '#fff' },
  { k: 'zabka', n: 'Żabka', re: /[żz]abk/i, c: '#00a650', t: '#fff' },
  { k: 'kaufland', n: 'Kaufland', re: /kaufland/i, c: '#e10915', t: '#fff' },
  { k: 'netto', n: 'Netto', re: /\bnetto\b/i, c: '#ffd400', t: '#222' },
  { k: 'aldi', n: 'Aldi', re: /\baldi\b/i, c: '#00005f', t: '#fff' },
  { k: 'stokrotka', n: 'Stokrotka', re: /stokrotk/i, c: '#009639', t: '#fff' },
  { k: 'lewiatan', n: 'Lewiatan', re: /lewiatan/i, c: '#e30613', t: '#fff' },
  { k: 'polomarket', n: 'POLOmarket', re: /polo ?market/i, c: '#e2001a', t: '#fff' },
  { k: 'carrefour', n: 'Carrefour', re: /carrefour/i, c: '#004e9f', t: '#fff' },
  { k: 'auchan', n: 'Auchan', re: /auchan/i, c: '#e30613', t: '#fff' },
  { k: 'intermarche', n: 'Intermarché', re: /intermarch/i, c: '#e2001a', t: '#fff' },
  { k: 'centrum', n: 'Delikatesy Centrum', re: /delikatesy centrum/i, c: '#e30613', t: '#fff' },
  { k: 'topaz', n: 'Topaz', re: /\btopaz\b/i, c: '#e4032e', t: '#fff' },
  { k: 'spar', n: 'Spar', re: /\bspar\b/i, c: '#00843d', t: '#fff' },
  { k: 'abc', n: 'ABC', re: /^abc\b/i, c: '#e30613', t: '#fff' },
  { k: 'groszek', n: 'Groszek', re: /groszek/i, c: '#009640', t: '#fff' },
  { k: 'freshmarket', n: 'Freshmarket', re: /fresh ?market/i, c: '#ff7a00', t: '#fff' },
  { k: 'eurocash', n: 'Eurocash', re: /eurocash/i, c: '#0a5aa8', t: '#fff' },
];
const SHOP_MAIN = ['biedronka', 'lidl', 'dino', 'zabka', 'kaufland', 'netto', 'aldi', 'stokrotka', 'lewiatan', 'polomarket', 'carrefour', 'auchan'];
const shops = { list: [], at: 0, here: null, filter: store.get('shopsFilter', 'all'), openOnly: false, busy: false, req: 0 };

function brandOf(tags) {
  const s = [tags.brand, tags.name, tags.operator].filter(Boolean).join(' ');
  return SHOP_BRANDS.find((b) => b.re.test(s)) || null;
}

/* ---------------- Godziny otwarcia (najczęstsze zapisy z OSM) ---------------- */

const OH_DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const OH_PL = ['niedz.', 'pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.'];
function parseHours(oh) {
  if (!oh) return null;
  oh = oh.trim();
  if (oh === '24/7') return { always: true };
  const week = Array.from({ length: 7 }, () => null); // null = brak informacji, [] = zamknięte
  for (let rule of oh.split(';')) {
    rule = rule.trim().replace(/\s*\(.*?\)\s*/g, ' ').trim();
    if (!rule || /^PH\b/.test(rule)) continue;
    const m = rule.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*-\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))?\s*,?\s*)+)?(?:PH\s*,?\s*)?(.*)$/);
    if (!m) return null;
    const days = [];
    if (m[1]) {
      for (const part of m[1].split(',').map((x) => x.trim()).filter(Boolean)) {
        const [a, b] = part.split('-').map((x) => OH_DAYS.indexOf(x.trim()));
        if (a < 0) return null;
        if (b == null || b < 0) days.push(a);
        else for (let d = a; ; d = (d + 1) % 7) { days.push(d); if (d === b) break; }
      }
    } else days.push(0, 1, 2, 3, 4, 5, 6);
    const t = m[2].trim();
    let ranges = [];
    if (/^(off|closed)$/i.test(t)) ranges = [];
    else {
      for (const r of t.split(',')) {
        const x = r.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\+?$/);
        if (!x) return null;
        ranges.push([+x[1] * 60 + +x[2], +x[3] * 60 + +x[4]]);
      }
    }
    for (const d of days) week[d] = ranges;
  }
  return week.some((x) => x !== null) ? { week } : null;
}
const hm = (m) => `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, '0')}`;
// stan teraz: { open, text }
function hoursNow(h, now = new Date()) {
  if (!h) return null;
  if (h.always) return { open: true, text: 'Otwarte całą dobę' };
  const day = now.getDay(), min = now.getHours() * 60 + now.getMinutes();
  const today = h.week[day];
  // po północy: zmiana z poprzedniego dnia, np. 18:00-02:00
  const prev = h.week[(day + 6) % 7] || [];
  for (const [a, b] of prev) if (b < a && min < b) return { open: true, text: `Otwarte do ${hm(b)}`, soon: b - min <= 30 };
  if (today) {
    for (const [a, b] of today) {
      const end = b <= a ? b + 1440 : b;
      if (min >= a && min < end) return { open: true, text: `Otwarte do ${hm(b)}`, soon: end - min <= 30 };
    }
  }
  // najbliższe otwarcie w ciągu tygodnia
  for (let k = 0; k < 7; k++) {
    const d = (day + k) % 7, rs = h.week[d];
    if (!rs) continue;
    for (const [a] of rs.slice().sort((x, y) => x[0] - y[0])) {
      if (k === 0 && a <= min) continue;
      return { open: false, text: `Zamknięte · otwiera ${k === 0 ? '' : k === 1 ? 'jutro ' : OH_PL[d] + ' '}${hm(a)}` };
    }
  }
  if (today === null) return null;
  return { open: false, text: 'Zamknięte' };
}

/* ---------------- Pobieranie ---------------- */

async function fetchShops(here, radius) {
  const q = `[out:json][timeout:25];nwr["shop"~"^(supermarket|convenience|discount|general|department_store|wholesale)$"](around:${radius},${here.lat.toFixed(5)},${here.lon.toFixed(5)});out center tags 300;`;
  const d = await overpass(q);
  return shopList(d.elements || [], here);
}
function shopList(els, here) {
  return els.map((e) => {
    const t = e.tags || {};
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (lat == null) return null;
    const b = brandOf(t);
    const street = [t['addr:street'] || t['addr:place'], t['addr:housenumber']].filter(Boolean).join(' ');
    const city = t['addr:city'] || '';
    return {
      id: e.type + e.id, lat, lon, brand: b, tags: t,
      name: b ? b.n : t.name || (t.shop === 'convenience' ? 'Sklep spożywczy' : 'Supermarket'),
      addr: [street, city].filter(Boolean).join(', '),
      hours: parseHours(t.opening_hours), dist: haversine(here, { lat, lon }),
    };
  }).filter(Boolean).filter((s) => s.brand || s.tags.name).sort((a, b) => a.dist - b.dist);
}

// zapamiętane sklepy: lista jest gotowa od startu aplikacji, sieć tylko ją odświeża
const SHOP_TAGS = ['brand', 'name', 'operator', 'shop', 'opening_hours', 'addr:street', 'addr:place', 'addr:housenumber', 'addr:city'];
function saveShops() {
  store.set('shops', { at: shops.at, here: shops.here, els: shops.list.slice(0, 120).map((s) => ({ type: '', id: s.id, lat: s.lat, lon: s.lon, tags: Object.fromEntries(SHOP_TAGS.filter((k) => s.tags[k]).map((k) => [k, s.tags[k]])) })) });
}
function redistShops() {
  const p = state.here || shops.here;
  if (p) { shops.list.forEach((s) => { s.dist = haversine(p, s); }); shops.list.sort((a, b) => a.dist - b.dist); }
}
{
  const c = store.get('shops', null);
  if (c && c.here && c.els) Object.assign(shops, { list: shopList(c.els, c.here), at: c.at, here: c.here });
}
const shopsNear = (p, d) => shops.list.length && shops.here && haversine(shops.here, p) < d;
const shopsFresh = (p) => shopsNear(p, 1000) && Date.now() - shops.at < 24 * 3600000;

async function loadShops(force) {
  const here = state.here || lastPos || (state.map ? { lat: state.map.getCenter().lat, lon: state.map.getCenter().lng } : null);
  if (!here) { $('#shops-sub').textContent = 'Włącz lokalizację, żeby znaleźć sklepy'; return; }
  const have = shopsNear(here, 6000);
  if (have) { renderShops(); updateShopsEntry(); if (!force && shopsFresh(here)) return; }
  if (shops.busy && !force) { if (!have) shopsWait(); return; }
  const req = ++shops.req;
  shops.busy = true;
  if (!have) shopsWait();
  const put = (list, at) => {
    Object.assign(shops, { list, at, here: { lat: here.lat, lon: here.lon } });
    renderShops(); updateShopsEntry();
  };
  try {
    let list = await fetchShops(here, 3000);
    if (req !== shops.req) return;
    // na wsi sklepów jest mało – najbliższe pokazujemy już teraz i szukamy dalej
    if (list.filter((s) => s.brand).length < 4) {
      if (list.length && !have) put(list, 0);
      try { list = await fetchShops(here, 12000); } catch (e) { if (!list.length) throw e; }
      if (req !== shops.req) return;
    }
    put(list, Date.now());
    if (list.length) saveShops();
  } catch {
    if (req !== shops.req || have) return;
    $('#shops-sub').textContent = 'Nie udało się pobrać sklepów';
    $('#shops-list').innerHTML = '<div class="empty">Nie udało się pobrać sklepów.<br><button class="btn secondary small" id="shops-retry">Spróbuj ponownie</button></div>';
    $('#shops-retry')?.addEventListener('click', () => loadShops(true));
  } finally { if (req === shops.req) shops.busy = false; }
}
function shopsWait() {
  $('#shops-sub').textContent = 'Szukam sklepów…';
  $('#shops-list').innerHTML = '<div class="empty"><span class="spinner"></span>Szukam sklepów w pobliżu…</div>';
}

/* ---------------- Widok ---------------- */

function shopLogo(s) {
  const b = s.brand;
  const letter = (b ? b.n : s.name).replace(/^Delikatesy /, '')[0].toUpperCase();
  return `<span class="shop-logo" style="--c:${b ? b.c : '#636366'};--t:${b ? b.t : '#fff'}">${escapeHtml(letter)}</span>`;
}
const travel = (m) => {
  if (m < 1500) return `${Math.max(1, Math.round(m / 80))} min pieszo`;
  return `${Math.max(1, Math.round((m * 1.3) / 700 + 1))} min autem`;
};

function renderShops() {
  redistShops();
  const all = shops.list;
  const present = new Set(all.map((s) => s.brand && s.brand.k).filter(Boolean));
  const chips = [['all', 'Wszystkie'], ['open', 'Otwarte teraz'], ...SHOP_BRANDS.filter((b) => present.has(b.k)).sort((a, b) => {
    const ia = SHOP_MAIN.indexOf(a.k), ib = SHOP_MAIN.indexOf(b.k);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  }).map((b) => [b.k, b.n])];
  if (!chips.some(([k]) => k === shops.filter)) shops.filter = 'all';
  $('#shops-chips').innerHTML = chips.map(([k, n]) => {
    const b = SHOP_BRANDS.find((x) => x.k === k);
    return `<button class="chip${shops.filter === k ? ' active' : ''}" data-f="${k}">${b ? `<i class="brand-dot" style="background:${b.c}"></i>` : ''}${escapeHtml(n)}</button>`;
  }).join('');
  $('#shops-chips').querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    shops.filter = c.dataset.f; store.set('shopsFilter', shops.filter); renderShops(); $('#shops-scroll').scrollTop = 0;
  }));

  const now = new Date();
  let list = all.map((s) => ({ ...s, st: hoursNow(s.hours, now) }));
  if (shops.filter === 'open') list = list.filter((s) => s.st && s.st.open);
  else if (shops.filter !== 'all') list = list.filter((s) => s.brand && s.brand.k === shops.filter);
  const sel = SHOP_BRANDS.find((b) => b.k === shops.filter);
  $('#shops-sub').textContent = list.length
    ? `${list.length} ${sel ? sel.n : 'sklepów'} · najbliższy ${fmtDist(list[0].dist).s}`
    : 'Brak sklepów w okolicy';
  const box = $('#shops-list');
  if (!list.length) {
    box.innerHTML = `<div class="empty">${shops.filter === 'open' ? 'Teraz nic w pobliżu nie jest otwarte (albo sklepy nie mają wpisanych godzin).' : 'Nie znalazłem sklepów w promieniu 12 km.'}</div>`;
    return;
  }
  box.innerHTML = list.slice(0, 60).map((s, i) => `
    <button class="shop-row${i === 0 ? ' first' : ''}" data-i="${i}">
      ${shopLogo(s)}
      <span class="sh-t"><b>${escapeHtml(s.name)}${i === 0 ? ' <em>najbliższy</em>' : ''}</b>
        <small>${escapeHtml(s.addr || (s.brand && s.tags.name && s.tags.name !== s.brand.n ? s.tags.name : '') || 'Brak adresu')}</small>
        ${s.st ? `<small class="sh-h ${s.st.open ? (s.st.soon ? 'soon' : 'open') : 'closed'}">${escapeHtml(s.st.text)}</small>` : s.tags.opening_hours ? `<small class="sh-h">${escapeHtml(s.tags.opening_hours)}</small>` : ''}
      </span>
      <span class="sh-d"><b>${fmtDist(s.dist).s}</b><small>${travel(s.dist)}</small></span>
    </button>`).join('');
  box.querySelectorAll('.shop-row').forEach((el) => el.addEventListener('click', () => {
    const s = list[+el.dataset.i];
    selectDest({ name: s.name, sub: s.addr || 'Sklep', lat: s.lat, lon: s.lon }, true);
  }));
}

function updateShopsEntry() {
  const n = shops.list.find((s) => s.brand);
  if (!n) return;
  const st = hoursNow(n.hours);
  $('#home-shops-sub').textContent = `Najbliżej: ${n.name} · ${fmtDist(n.dist).s}${st ? ' · ' + (st.open ? 'otwarte' : 'zamknięte') : ''}`;
}

function openShops() {
  showSheet('#sheet-shops');
  $('#shops-scroll').scrollTop = 0;
  loadShops(false);
}
$('#home-shops-btn').addEventListener('click', openShops);
$('#shops-close').addEventListener('click', () => showSheet(null));
