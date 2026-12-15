'use strict';

/* =========================================================
   Nocny, kolorowy styl mapy (dane OpenMapTiles z OpenFreeMap)
   ========================================================= */

const OFM_BASE = 'https://tiles.openfreemap.org/styles/liberty';

const C = {
  bg: '#363c4a',
  residential: '#3a4050',
  commercial: '#3e3b55',
  park: '#2c5747',
  wood: '#2a5142',
  water: '#1f3d5c',
  waterLabel: '#86b6e0',
  building: '#4a4468',
  buildingLine: '#585180',
  casing: '#2a2f3a',
  motorway: '#9aa1b4',
  primary: '#828a9d',
  secondary: '#6f7789',
  minor: '#5f6778',
  service: '#565d6d',
  path: '#6e768a',
  rail: '#6b7080',
  street: '#d4d8e1',
  halo: '#2a2f3a',
  place: '#c8ccd6',
};

// Kategorie punktów (kolor kółka i podpisu)
const POI_CATS = {
  food: { c: '#ff9f0a', cls: ['restaurant', 'fast_food', 'cafe', 'bar', 'beer', 'pub', 'ice_cream', 'bakery', 'food_court'] },
  shop: { c: '#f5b31b', cls: ['shop', 'grocery', 'clothing_store', 'supermarket', 'mall', 'department_store', 'alcohol_shop', 'jewelry', 'florist', 'books'] },
  transit: { c: '#4f8ff7', cls: ['bus', 'railway', 'tram', 'subway', 'ferry_terminal', 'aerialway', 'airport'] },
  park: { c: '#34c46a', cls: ['park', 'garden', 'playground', 'zoo', 'pitch', 'stadium', 'sports_centre'] },
  culture: { c: '#e766c9', cls: ['theatre', 'cinema', 'museum', 'art_gallery', 'attraction', 'music', 'castle', 'monument', 'information'] },
  health: { c: '#ff5a52', cls: ['hospital', 'pharmacy', 'doctors', 'dentist', 'veterinary', 'clinic'] },
  parking: { c: '#3b82f6', cls: ['parking', 'bicycle_parking', 'fuel', 'charging_station'] },
  other: { c: '#9f8cff', cls: [] },
};

function poiMatch() {
  const expr = ['match', ['get', 'class']];
  for (const [k, v] of Object.entries(POI_CATS)) if (v.cls.length) expr.push(v.cls, k);
  expr.push('other');
  return expr;
}
function catColor(prop) {
  const expr = ['match', prop];
  for (const [k, v] of Object.entries(POI_CATS)) expr.push(k, v.c);
  expr.push(POI_CATS.other.c);
  return expr;
}

const NAME = ['coalesce', ['get', 'name:pl'], ['get', 'name:latin'], ['get', 'name']];
const FONT_R = ['Noto Sans Regular'], FONT_B = ['Noto Sans Bold'], FONT_I = ['Noto Sans Italic'];
const z = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];

function roadLayers(src) {
  const cls = (list) => ['match', ['get', 'class'], list, true, false];
  const defs = [
    { id: 'service', f: cls(['service', 'track']), c: C.service, s: [14, 0.5, 18, 8] },
    { id: 'minor', f: cls(['minor']), c: C.minor, s: [12, 0.4, 14, 2, 18, 12] },
    { id: 'secondary', f: cls(['secondary', 'tertiary']), c: C.secondary, s: [10, 0.6, 14, 4, 18, 16] },
    { id: 'primary', f: cls(['primary', 'trunk']), c: C.primary, s: [8, 0.6, 14, 5.5, 18, 20] },
    { id: 'motorway', f: cls(['motorway']), c: C.motorway, s: [6, 0.6, 14, 6.5, 18, 24] },
  ].map((d) => ({ ...d, w: z(...d.s), wc: z(...d.s.map((v, i) => (i % 2 ? v * 1.35 + 0.6 : v))) }));
  const out = [];
  for (const d of defs) {
    out.push({
      id: `road-${d.id}-casing`, type: 'line', source: src, 'source-layer': 'transportation', filter: d.f,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': C.casing, 'line-width': d.wc, 'line-opacity': ['match', ['get', 'brunnel'], 'tunnel', 0.3, 1] },
    });
  }
  for (const d of defs) {
    out.push({
      id: `road-${d.id}`, type: 'line', source: src, 'source-layer': 'transportation', filter: d.f,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': d.c, 'line-width': d.w, 'line-opacity': ['match', ['get', 'brunnel'], 'tunnel', 0.45, 1] },
    });
  }
  out.push({
    id: 'road-path', type: 'line', source: src, 'source-layer': 'transportation', minzoom: 15,
    filter: cls(['path', 'pedestrian']),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': C.path, 'line-width': z(15, 1, 18, 3), 'line-dasharray': [1, 1.5] },
  });
  out.push({
    id: 'rail', type: 'line', source: src, 'source-layer': 'transportation', minzoom: 12,
    filter: cls(['rail', 'transit']),
    paint: { 'line-color': C.rail, 'line-width': z(12, 1, 18, 3), 'line-dasharray': [3, 2] },
  });
  return out;
}

function nightLayers(src) {
  return [
    { id: 'background', type: 'background', paint: { 'background-color': C.bg } },
    {
      id: 'landuse', type: 'fill', source: src, 'source-layer': 'landuse',
      paint: {
        'fill-color': ['match', ['get', 'class'],
          ['residential', 'suburb', 'neighbourhood'], C.residential,
          ['commercial', 'retail', 'industrial'], C.commercial,
          ['cemetery'], C.wood,
          ['hospital'], '#4a3843',
          ['school', 'university', 'college'], '#3c4058',
          C.residential],
        'fill-opacity': 0.9,
      },
    },
    {
      id: 'landcover', type: 'fill', source: src, 'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['wood', 'grass', 'forest', 'farmland', 'scrub', 'wetland'], true, false],
      paint: { 'fill-color': ['match', ['get', 'class'], ['wood', 'forest'], C.wood, C.park], 'fill-opacity': 0.85 },
    },
    { id: 'park', type: 'fill', source: src, 'source-layer': 'park', paint: { 'fill-color': C.park, 'fill-opacity': 0.95 } },
    { id: 'water', type: 'fill', source: src, 'source-layer': 'water', paint: { 'fill-color': C.water } },
    { id: 'waterway', type: 'line', source: src, 'source-layer': 'waterway', paint: { 'line-color': C.water, 'line-width': z(10, 1, 18, 6) } },
    {
      id: 'aeroway', type: 'line', source: src, 'source-layer': 'aeroway', minzoom: 11,
      paint: { 'line-color': C.secondary, 'line-width': z(11, 1, 17, 30) },
    },
    {
      id: 'building', type: 'fill', source: src, 'source-layer': 'building', minzoom: 13,
      paint: { 'fill-color': C.building, 'fill-outline-color': C.buildingLine, 'fill-opacity': z(13, 0, 14, 1) },
    },
    ...roadLayers(src),
    {
      id: 'water-name', type: 'symbol', source: src, 'source-layer': 'water_name',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'text-field': NAME, 'text-font': FONT_I, 'text-size': 13 },
      paint: { 'text-color': C.waterLabel, 'text-halo-color': C.halo, 'text-halo-width': 1 },
    },
    {
      id: 'water-name-line', type: 'symbol', source: src, 'source-layer': 'water_name',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'text-field': NAME, 'text-font': FONT_I, 'text-size': 13, 'symbol-placement': 'line' },
      paint: { 'text-color': C.waterLabel, 'text-halo-color': C.halo, 'text-halo-width': 1 },
    },
    {
      id: 'waterway-name', type: 'symbol', source: src, 'source-layer': 'waterway', minzoom: 12,
      layout: { 'text-field': NAME, 'text-font': FONT_I, 'text-size': 13, 'symbol-placement': 'line' },
      paint: { 'text-color': C.waterLabel, 'text-halo-color': C.halo, 'text-halo-width': 1 },
    },
    {
      id: 'street-name', type: 'symbol', source: src, 'source-layer': 'transportation_name', minzoom: 13,
      filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'], true, false],
      layout: {
        'text-field': NAME, 'text-font': FONT_B, 'text-transform': 'uppercase', 'text-letter-spacing': 0.08,
        'text-size': z(13, 9, 17, 12.5), 'symbol-placement': 'line', 'text-max-angle': 30, 'text-padding': 4,
      },
      paint: { 'text-color': C.street, 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'place-small', type: 'symbol', source: src, 'source-layer': 'place', minzoom: 11,
      filter: ['match', ['get', 'class'], ['suburb', 'quarter', 'neighbourhood'], true, false],
      layout: {
        'text-field': NAME, 'text-font': FONT_B, 'text-transform': 'uppercase', 'text-letter-spacing': 0.1,
        'text-size': z(11, 11, 15, 15), 'text-max-width': 8,
      },
      paint: { 'text-color': C.place, 'text-halo-color': C.halo, 'text-halo-width': 1.2, 'text-opacity': 0.9 },
    },
    {
      id: 'place-city', type: 'symbol', source: src, 'source-layer': 'place', maxzoom: 13,
      filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false],
      layout: { 'text-field': NAME, 'text-font': FONT_B, 'text-size': z(5, 11, 12, 20), 'text-max-width': 8 },
      paint: { 'text-color': '#ffffff', 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'poi', type: 'symbol', source: src, 'source-layer': 'poi', minzoom: 14,
      filter: ['has', 'name'],
      layout: {
        'icon-image': ['concat', 'poi-', poiMatch()],
        'icon-size': 1,
        'text-field': NAME, 'text-font': FONT_B, 'text-size': 13,
        'text-anchor': 'left', 'text-offset': [1.15, 0], 'text-justify': 'left', 'text-max-width': 9,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 30],
        'text-optional': true,
      },
      paint: { 'text-color': catColor(poiMatch()), 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
    },
  ];
}

async function loadNightStyle() {
  const r = await fetch(OFM_BASE);
  if (!r.ok) throw new Error('styl ' + r.status);
  const base = await r.json();
  const srcName = Object.keys(base.sources || {}).find((k) => base.sources[k].type === 'vector');
  if (!srcName) throw new Error('brak źródła');
  return {
    version: 8,
    name: 'Nawigacja noc',
    glyphs: base.glyphs,
    sources: { [srcName]: base.sources[srcName] },
    layers: nightLayers(srcName),
    metadata: { nawigacja: true },
  };
}

/* ---------- Ikony punktów rysowane w przeglądarce ---------- */

const POI_GLYPH = {
  food: 'M9 4v6a2 2 0 0 0 2 2v8M11 4v5M13 4v6a2 2 0 0 1-2 2M16.5 4c-1.4 1-2 3-2 6h2v10',
  shop: 'M6.5 9h11l-1 11h-9zM9.5 9V7.5a2.5 2.5 0 0 1 5 0V9',
  transit: 'M7.5 4.5h9v11h-9zM7.5 11h9M9.5 15.5 8 19M14.5 15.5 16 19',
  park: 'M12 3.5 16.5 11h-2.5l3.5 5.5h-11L10 11H7.5zM12 16.5V20',
  culture: 'M12 4.5l2.2 4.6 5 .6-3.7 3.4 1 5-4.5-2.5-4.5 2.5 1-5-3.7-3.4 5-.6z',
  health: 'M10.3 5h3.4v5.3H19v3.4h-5.3V19h-3.4v-5.3H5v-3.4h5.3z',
  other: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
};

function makePoiIcon(cat) {
  const R = 2, S = 24 * R;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const col = (POI_CATS[cat] || POI_CATS.other).c;
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - R, 0, Math.PI * 2);
  g.fillStyle = col; g.fill();
  g.lineWidth = 1.5 * R; g.strokeStyle = 'rgba(0,0,0,0.25)'; g.stroke();
  g.save();
  g.scale(R, R);
  g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 1.8; g.lineCap = 'round'; g.lineJoin = 'round';
  if (cat === 'parking') {
    g.font = 'bold 14px -apple-system, system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('P', 12, 12.8);
  } else {
    const p = new Path2D(POI_GLYPH[cat] || POI_GLYPH.other);
    if (cat === 'culture' || cat === 'health' || cat === 'other') g.fill(p); else g.stroke(p);
  }
  g.restore();
  return { width: S, height: S, data: g.getImageData(0, 0, S, S).data };
}

function attachPoiIcons(map) {
  map.on('styleimagemissing', (e) => {
    if (!e.id || !e.id.startsWith('poi-') || map.hasImage(e.id)) return;
    const img = makePoiIcon(e.id.slice(4));
    map.addImage(e.id, img, { pixelRatio: 2 });
  });
}
