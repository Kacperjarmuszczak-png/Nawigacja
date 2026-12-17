/* =========================================================
   Pośrednik PKP PLK dla aplikacji Nawigacja (Cloudflare Worker)

   Klucz API PLK jest trzymany jako sekret PLK_API_KEY w ustawieniach Workera
   i nigdy nie trafia do telefonu ani do repozytorium.

   Zmienne Workera:
     PLK_API_KEY     (sekret, wymagany) – klucz z https://pdp-api.plk-sa.pl
     ALLOWED_ORIGIN  (tekst, zalecany)  – np. https://kacperjarmuszczak-png.github.io
                                          (kilka adresów rozdziel przecinkami)

   Endpointy:
     GET /health
     GET /composition?number=56120&date=2026-12-15&from=Warszawa Centralna&to=Ostrów Wielkopolski&time=11:58
       (skład, perony, opóźnienie i utrudnienia dla pociągu)
     GET /platforms?station=Poznań Główny&date=2026-12-15
       (perony i tory wszystkich pociągów na stacji + utrudnienia)
   ========================================================= */

const PLK = 'https://pdp-api.plk-sa.pl';
const mem = new Map(); // pamięć podręczna w obrębie instancji Workera (oszczędza limit zapytań PLK)

function cached(key) {
  const e = mem.get(key);
  if (e && e.exp > Date.now()) return e.val;
  if (e) mem.delete(key);
  return undefined;
}
function remember(key, val, ttlSec) {
  if (mem.size > 500) mem.delete(mem.keys().next().value);
  mem.set(key, { val, exp: Date.now() + ttlSec * 1000 });
  return val;
}

async function plk(env, path, params, ttlSec) {
  const url = new URL(PLK + path);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  const key = url.toString();
  const hit = cached(key);
  if (hit !== undefined) return hit;
  const kv = env.PLK_CACHE; // opcjonalny magazyn KV (dłuższa pamięć podręczna)
  if (kv && ttlSec >= 3600) {
    const v = await kv.get(key, 'json').catch(() => null);
    if (v) return remember(key, v, Math.min(ttlSec, 3600));
  }
  const raw = String(env.PLK_API_KEY || '');
  // Klucz bywa wklejony razem z etykietą („X-API-Key: …”, „Bearer …”), cudzysłowami albo spacjami/enterami w środku.
  const base0 = raw.replace(/^\s*(x-api-key|api[\s_-]*key|klucz(\s+api)?|bearer)\s*[:=]?\s*/i, '')
    .replace(/["'`\u2018\u2019\u201C\u201D]/g, '')
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-') // iPhone potrafi podmienić myślnik na „twardy”
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '').trim();
  const clean = (v) => v.replace(/\s+/g, '');
  // Wariant 2: iPhone przy kopiowaniu zawiniętego tekstu potrafi zamienić myślnik na końcu linii na enter.
  const variants = [...new Set([clean(base0), clean(base0.replace(/\s*[\r\n]+\s*/g, '-').replace(/-{2,}/g, '-'))])];
  let apiKey = variants[0], r;
  for (const v of [...new Set(variants)]) {
    apiKey = v;
    r = await fetch(key, { headers: { 'X-API-Key': v, Accept: 'application/json' } });
    if (r.status !== 401 && r.status !== 403) { globalThis.__plkVariant = variants.indexOf(v); break; }
  }
  const breaksAt = []; { let i = 0; for (const c of base0) { if (/[\r\n]/.test(c)) breaksAt.push(i); else if (!/\s/.test(c)) i++; } }
  if (r.status === 404) return remember(key, null, Math.min(ttlSec, 600));
  if (!r.ok) {
    // PLK podaje powód (errorCode + message) – przekazujemy go dalej
    const b = await r.json().catch(() => ({}));
    const why = [b.errorCode, b.message].filter(Boolean).join(': ');
    const base = r.status === 429 ? 'Przekroczony limit zapytań PLK' : r.status === 401 || r.status === 403 ? 'Klucz PLK odrzucony' : 'PLK HTTP ' + r.status;
    const err = new Error(why ? `${base} – ${why}` : base);
    err.status = r.status === 429 ? 429 : 502;
    err.plk = { status: r.status, code: b.errorCode || null, keyLength: apiKey.length, rawLength: raw.length,
      // diagnostyka bez ujawniania klucza: ile myślników/podkreśleń i jakie znaki zostały usunięte
      dashes: (apiKey.match(/-/g) || []).length, underscores: (apiKey.match(/_/g) || []).length,
      removed: [...raw].filter((c) => !apiKey.includes(c) || /\s/.test(c)).slice(0, 8).map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')),
      nonAscii: [...apiKey].filter((c) => c.codePointAt(0) > 126).length, breaksAt, variantsTried: variants.length };
    throw err;
  }
  const data = await r.json();
  if (kv && ttlSec >= 3600) await kv.put(key, JSON.stringify(data), { expirationTtl: ttlSec }).catch(() => {});
  return remember(key, data, ttlSec);
}

/* ---------- pomocnicze ---------- */

const norm = (s) => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(st|stacja|pkp)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const digits = (s) => (String(s || '').match(/\d{2,6}/) || [''])[0];
const desc = (dict, code) => {
  if (code == null || code === '') return null;
  const v = dict && dict[code];
  return v == null ? String(code) : typeof v === 'string' ? v : v.description || v.name || String(code);
};
const hhmm = (t) => (String(t || '').match(/(\d{1,2}):(\d{2})/) || []).slice(1, 3).map(Number);
const minutes = (t) => { const [h, m] = hhmm(t); return h == null ? null : h * 60 + m; };

async function stationId(env, name) {
  const n = norm(name);
  if (!n) return null;
  const pick = (list) => {
    if (!list || !list.length) return null;
    const exact = list.find((s) => norm(s.name) === n);
    if (exact) return exact;
    const words = n.split(' ');
    let best = null, score = 0;
    for (const s of list) {
      const w = norm(s.name).split(' ');
      const sc = words.filter((x) => w.includes(x)).length / Math.max(words.length, w.length);
      if (sc > score) { score = sc; best = s; }
    }
    return score >= 0.5 ? best : null;
  };
  let res = await plk(env, '/api/v1/dictionaries/stations', { search: name, pageSize: 20 }, 7 * 86400);
  let s = pick(res && res.stations);
  if (!s) {
    res = await plk(env, '/api/v1/dictionaries/stations', { search: name.split(/[\s,]+/)[0], pageSize: 200 }, 7 * 86400);
    s = pick(res && res.stations);
  }
  return s ? { id: s.id, name: s.name } : null;
}

function routeMatches(r, num, name) {
  if (num) {
    const nums = [r.nationalNumber, r.internationalDepartureNumber, r.internationalArrivalNumber];
    for (const st of r.stations || []) nums.push(st.departureTrainNumber, st.arrivalTrainNumber);
    if (nums.some((x) => x && digits(x) === num)) return true;
  }
  return !!(name && r.name && norm(r.name) === norm(name));
}

function onDate(list, date) { return !list || !list.length || list.some((d) => String(d).slice(0, 10) === date); }

function platformAt(st, date, kind) {
  let p = st[kind + 'Platform'], t = st[kind + 'Track'];
  for (const v of st.platformVariants || []) {
    if (onDate(v.operatingDates, date)) { p = v[kind + 'Platform'] || p; t = v[kind + 'Track'] || t; }
  }
  return { platform: p || null, track: t || null };
}

/* ---------- utrudnienia ---------- */

// Wszystkie utrudnienia danego dnia jednym zapytaniem (5 min w pamięci) – oszczędza limit PLK
async function disruptionsOn(env, date) {
  const d = await plk(env, '/api/v1/disruptions', { dateFrom: date, dateTo: date, dictionaries: true }, 300);
  const dict = { types: (d && d.disruptionTypes) || {}, stations: (d && d.stations) || {} };
  return ((d && d.disruptions) || []).map((x) => ({
    id: x.disruptionId,
    type: desc(dict.types, x.disruptionTypeCode),
    message: String(x.message || '').trim(),
    from: x.startStationId ? desc(dict.stations, x.startStationId) : null,
    to: x.endStationId ? desc(dict.stations, x.endStationId) : null,
    startStationId: x.startStationId || null, endStationId: x.endStationId || null,
    routes: x.affectedRoutes || [],
  })).filter((x) => x.message || x.type);
}
const pubDis = (x) => ({ id: x.id, type: x.type, message: x.message, from: x.from, to: x.to });
const hitsRoute = (x, route, date) => x.routes.some((a) => a.scheduleId === route.scheduleId
  && (a.orderId === route.orderId || (route.trainOrderId && (a.trainOrderId === route.trainOrderId || a.orderId === route.trainOrderId)))
  && (!a.operatingDate || String(a.operatingDate).slice(0, 10) === date));
const atStation = (x, id) => x.startStationId === id || x.endStationId === id;

/* ---------- /platforms: perony i tory wszystkich pociągów na stacji ---------- */

async function platforms(env, q) {
  const date = (q.get('date') || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const s = await stationId(env, q.get('station'));
  if (!s) return { status: 404, body: { error: 'Nie znaleziono stacji w słowniku PLK' } };
  const [sch, dis] = await Promise.all([
    plk(env, '/api/v1/schedules', { dateFrom: date, dateTo: date, stations: s.id, dictionaries: false }, 6 * 3600),
    disruptionsOn(env, date).catch(() => []),
  ]);
  const trains = [];
  for (const r of (sch && sch.routes) || []) {
    if (!onDate(r.operatingDates, date)) continue;
    const st = (r.stations || []).find((x) => x.stationId === s.id);
    if (!st) continue;
    const dep = platformAt(st, date, 'departure'), arr = platformAt(st, date, 'arrival');
    const numbers = [...new Set([r.nationalNumber, r.internationalDepartureNumber, r.internationalArrivalNumber, st.departureTrainNumber, st.arrivalTrainNumber]
      .map(digits).filter(Boolean))];
    trains.push({
      numbers, name: r.name || null, category: r.commercialCategorySymbol || null,
      dep: st.departureTime || null, arr: st.arrivalTime || null,
      depPlatform: dep.platform, depTrack: dep.track, arrPlatform: arr.platform, arrTrack: arr.track,
      disruptions: dis.filter((x) => hitsRoute(x, r, date)).map(pubDis),
    });
  }
  return { status: 200, body: { station: s.name, date, trains, disruptions: dis.filter((x) => atStation(x, s.id)).map(pubDis) } };
}

/* ---------- /composition ---------- */

async function composition(env, q) {
  const date = (q.get('date') || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const num = digits(q.get('number'));
  const trainName = q.get('name') || '';
  const time = minutes(q.get('time'));
  const [a, b] = await Promise.all([stationId(env, q.get('from')), stationId(env, q.get('to'))]);
  if (!a || !b) return { status: 404, body: { error: 'Nie znaleziono stacji w słowniku PLK', from: a, to: b } };

  const sch = await plk(env, '/api/v1/schedules', {
    dateFrom: date, dateTo: date, fromStations: a.id, toStations: b.id, withCompositions: true, dictionaries: true,
  }, 6 * 3600);
  const routes = (sch && sch.routes) || [];
  let route = routes.find((r) => routeMatches(r, num, trainName));
  if (!route && time != null) {
    // awaryjnie: pociąg odjeżdżający ze stacji początkowej o tej samej godzinie (±2 min)
    route = routes.find((r) => {
      const st = (r.stations || []).find((s) => s.stationId === a.id);
      const t = st && minutes(st.departureTime);
      return t != null && Math.abs(t - time) <= 2;
    });
  }
  if (!route) return { status: 404, body: { error: 'Nie znaleziono pociągu w rozkładzie PLK', number: num, date, from: a.name, to: b.name, candidates: routes.length } };

  const dict = (sch && sch.dictionaries) || {};
  const stations = route.stations || [];
  const sa = stations.find((s) => s.stationId === a.id) || {};
  const sb = stations.find((s) => s.stationId === b.id) || {};

  // skład obowiązujący w dniu kursowania na stacji wsiadania (+ zmiany składu po drodze)
  const comps = (route.compositions || []).filter((c) => onDate(c.operatingDates, date))
    .sort((x, y) => (x.startStationOrder || 0) - (y.startStationOrder || 0));
  const aOrd = sa.orderNumber ?? 0, bOrd = sb.orderNumber ?? 1e9;
  const atBoard = comps.filter((c) => (c.startStationOrder || 0) <= aOrd).pop() || comps[0] || null;
  const later = comps.filter((c) => (c.startStationOrder || 0) > aOrd && (c.startStationOrder || 0) < bOrd);
  const mapComp = (c) => c && {
    startStation: c.startStationName || null,
    length: c.length || null,
    comment: c.comment || null,
    services: (c.services || []).map((s) => desc(dict.services, s)).filter(Boolean),
    wagons: (c.wagons || []).slice().sort((x, y) => (x.orderNumber || 0) - (y.orderNumber || 0)).map((w) => ({
      order: w.orderNumber, number: w.handNumber || null,
      type: w.typeCode || null, typeName: w.typeName || desc(dict.wagonTypes, w.typeCode),
      services: (w.services || []).map((s) => desc(dict.services, s)).filter(Boolean),
      origin: w.originStationName || null, destination: w.destinationStationName || null,
    })),
  };

  // wykonanie na żywo (opóźnienia, odwołanie) – krótka pamięć podręczna
  let live = null;
  try {
    const op = await plk(env, `/api/v1/operations/train/${route.scheduleId}/${route.trainOrderId || route.orderId}/${date}`, {}, 60);
    if (op) {
      const oa = (op.stations || []).find((s) => s.stationId === a.id) || {};
      const ob = (op.stations || []).find((s) => s.stationId === b.id) || {};
      live = {
        status: op.trainStatus || null,
        cancelled: op.trainStatus === 'X' || !!oa.isCancelled || !!ob.isCancelled,
        departureDelay: oa.departureDelayMinutes ?? null,
        arrivalDelay: ob.arrivalDelayMinutes ?? null,
      };
    }
  } catch { /* brak danych na żywo nie blokuje składu */ }

  // utrudnienia dotyczące tego pociągu albo stacji wsiadania/wysiadania
  let disruptions = [];
  try {
    const dis = await disruptionsOn(env, date);
    disruptions = dis.filter((x) => hitsRoute(x, route, date) || atStation(x, a.id) || atStation(x, b.id)).map(pubDis);
  } catch { /* brak utrudnień nie blokuje składu */ }

  return {
    status: 200,
    body: {
      train: {
        name: route.name || null, number: route.nationalNumber || num, category: route.commercialCategorySymbol || null,
        carrier: desc(dict.carriers, route.carrierCode), scheduleId: route.scheduleId, orderId: route.orderId,
      },
      from: { name: a.name, departure: sa.departureTime || null, ...platformAt(sa, date, 'departure') },
      to: { name: b.name, arrival: sb.arrivalTime || null, ...platformAt(sb, date, 'arrival') },
      composition: mapComp(atBoard),
      changes: later.map(mapComp),
      live,
      disruptions,
    },
  };
}

/* ---------- obsługa żądań ---------- */

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
    const okOrigin = !allowed.length || allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const headers = {
      'Access-Control-Allow-Origin': okOrigin ? origin || '*' : allowed[0] || '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
      'Content-Type': 'application/json; charset=utf-8',
    };
    const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'GET') return json({ error: 'Tylko GET' }, 405);
    if (origin && !okOrigin) return json({ error: 'Niedozwolona strona (ALLOWED_ORIGIN)' }, 403);
    if (!env.PLK_API_KEY) return json({ error: 'Brak sekretu PLK_API_KEY w ustawieniach Workera' }, 500);

    const url = new URL(req.url);
    try {
      if (url.pathname === '/' || url.pathname === '/health') {
        const info = await plk(env, '/api/v1/apikey/usage', {}, 300).catch((e) => ({ error: e.message, ...(e.plk || {}) }));
        return json({ ok: !info || !info.error, service: 'nawigacja-pkp', plk: info });
      }
      if (url.pathname === '/platforms') {
        const r = await platforms(env, url.searchParams);
        return json(r.body, r.status, r.status === 200 ? { 'Cache-Control': 'public, max-age=300' } : {});
      }
      if (url.pathname === '/composition') {
        const r = await composition(env, url.searchParams);
        return json(r.body, r.status, r.status === 200 ? { 'Cache-Control': 'public, max-age=120' } : {});
      }
      return json({ error: 'Nieznany adres' }, 404);
    } catch (e) {
      return json({ error: e.message || 'Błąd pośrednika' }, e.status || 502);
    }
  },
};
