/* Widok satelitarny 3D: zdjęcia satelitarne + ukształtowanie terenu,
   na wierzchu nazwy ulic, trasa i przystanki. Działa też w trakcie nawigacji.
   Zdjęcia: Esri World Imagery. Teren: Terrarium (AWS Open Data). */

const SAT = {
  on: store.get('satellite', false),
  hidden: [], // warstwy mapy schowane pod zdjęciem
};
const SAT_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
// warstwy rysunkowe, które zastępuje zdjęcie (napisy, trasa, pojazdy zostają)
const SAT_COVER = ['landuse', 'landcover', 'park', 'water', 'building', 'transportation', 'aeroway', 'waterway', 'boundary'];

function satEnsure(map) {
  if (!map.getSource('sat')) {
    map.addSource('sat', {
      type: 'raster', tiles: [SAT_TILES], tileSize: 256, maxzoom: 18,
      attribution: 'Zdjęcia © Esri, Maxar, Earthstar Geographics',
    });
  }
  if (!map.getSource('dem')) {
    map.addSource('dem', { type: 'raster-dem', tiles: [DEM_TILES], tileSize: 256, maxzoom: 14, encoding: 'terrarium' });
  }
  if (!map.getLayer('sat')) {
    const layers = map.getStyle().layers || [];
    const first = layers.find((l) => l.type !== 'background');
    map.addLayer({
      id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' },
      paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-saturation': 0.05, 'raster-contrast': 0.06 },
    }, first ? first.id : undefined);
  }
}

// Budynki 3D na zdjęciu: jasne bryły jak dachy z góry, żeby było widać trójwymiar
const SAT_BLD = {};
function satBuildings(map, on) {
  const id = 'buildings-3d';
  if (!map.getLayer(id)) return;
  const keys = ['fill-extrusion-color', 'fill-extrusion-opacity'];
  if (on) {
    if (!SAT_BLD.saved) { SAT_BLD.saved = {}; keys.forEach((k) => { SAT_BLD.saved[k] = map.getPaintProperty(id, k); }); }
    map.setLayoutProperty(id, 'visibility', 'visible');
    map.setPaintProperty(id, 'fill-extrusion-color', ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], ['get', 'height'], 8], 0, '#d9d3c7', 40, '#eeeae2']);
    map.setPaintProperty(id, 'fill-extrusion-opacity', 0.85);
  } else if (SAT_BLD.saved) {
    keys.forEach((k) => map.setPaintProperty(id, k, SAT_BLD.saved[k]));
    SAT_BLD.saved = null;
  }
  // w dali lekka mgła zamiast ostrej granicy między zdjęciami różnej rozdzielczości
  try {
    if (on) { if (!SAT_BLD.sky) SAT_BLD.sky = map.getSky?.() || {}; map.setSky?.({ 'sky-color': '#8fb4d9', 'horizon-color': '#dbe4ea', 'fog-color': '#c3ccd0', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.8, 'fog-ground-blend': 0.35, 'atmosphere-blend': 0.6 }); }
    else if (SAT_BLD.sky) { map.setSky?.(SAT_BLD.sky); SAT_BLD.sky = null; }
  } catch (e) { /* starsze MapLibre bez nieba */ }
  // tło pod zdjęciem (zanim się wczyta) w kolorze ziemi, nie granatowe
  const bg = (map.getStyle().layers || []).find((l) => l.type === 'background');
  if (bg) {
    if (on) { SAT_BLD.bg = SAT_BLD.bg || map.getPaintProperty(bg.id, 'background-color'); map.setPaintProperty(bg.id, 'background-color', '#3d4232'); }
    else if (SAT_BLD.bg) { map.setPaintProperty(bg.id, 'background-color', SAT_BLD.bg); SAT_BLD.bg = null; }
  }
}

// Na zdjęciu tylko najważniejsze punkty (dworce, duże obiekty) – bez gąszczu ikon sklepów i przystanków
const SAT_POI = { filter: undefined, hid: [] };
function satPoi(map, on) {
  if (map.getLayer('poi')) {
    if (on) {
      if (SAT_POI.filter === undefined) SAT_POI.filter = map.getFilter('poi') || null;
      const keep = ['any', ['<=', ['coalesce', ['get', 'rank'], 30], 2], ['==', ['get', 'class'], 'railway']];
      map.setFilter('poi', SAT_POI.filter ? ['all', SAT_POI.filter, keep] : keep);
    } else if (SAT_POI.filter !== undefined) {
      map.setFilter('poi', SAT_POI.filter);
      SAT_POI.filter = undefined;
    }
  }
  if (on) {
    const ids = ['tram-stop', 'tram-stop-name'].filter((id) => map.getLayer(id) && (map.getLayoutProperty(id, 'visibility') ?? 'visible') !== 'none');
    ids.forEach((id) => map.setLayoutProperty(id, 'visibility', 'none'));
    SAT_POI.hid = [...new Set(SAT_POI.hid.concat(ids))];
  } else {
    SAT_POI.hid.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'visible'));
    SAT_POI.hid = [];
  }
}

function satApply() {
  const map = state.map;
  document.body.classList.toggle('satellite', SAT.on);
  $('#btn-sat')?.classList.toggle('active', SAT.on);
  $('#nav-sat')?.classList.toggle('active', SAT.on);
  if (!map || !state.mapReady) return;
  try {
    satEnsure(map);
    if (SAT.on) {
      map.setLayoutProperty('sat', 'visibility', 'visible');
      SAT.hidden = [];
      for (const l of map.getStyle().layers) {
        const cover = SAT_COVER.includes(l['source-layer']) && l.type !== 'symbol';
        if (cover && (l.layout?.visibility ?? 'visible') !== 'none') {
          map.setLayoutProperty(l.id, 'visibility', 'none');
          SAT.hidden.push(l.id);
        }
      }
      map.setTerrain({ source: 'dem', exaggeration: 1.5 });
      satBuildings(map, true);
      satPoi(map, true);
      map.setMaxZoom(19);
    } else {
      map.setLayoutProperty('sat', 'visibility', 'none');
      for (const id of SAT.hidden) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
      SAT.hidden = [];
      map.setTerrain(null);
      satBuildings(map, false);
      satPoi(map, false);
      map.setMaxZoom(22);
    }
  } catch (e) { console.warn('satelita', e); }
}

function setSatellite(on) {
  SAT.on = on;
  store.set('satellite', on);
  satApply();
  if (on && state.map && !state.nav && state.map.getPitch() < 30) {
    // satelita od razu w 3D – widać budynki i ukształtowanie terenu
    state.map.easeTo({ pitch: 55, zoom: Math.max(state.map.getZoom(), 16.5), duration: 800 });
    $('#btn-3d')?.classList.add('active');
  }
  toast(on ? 'Widok satelitarny 3D' : 'Zwykła mapa', 1400);
}

$('#btn-sat').addEventListener('click', () => setSatellite(!SAT.on));
$('#nav-sat').addEventListener('click', () => setSatellite(!SAT.on));

// mapa może wystartować później niż ten plik – czekamy na gotowy styl
(function satInit() {
  const map = state.map;
  if (!map) { setTimeout(satInit, 300); return; }
  if (state.mapReady) satApply();
  map.on('style.load', () => setTimeout(satApply, 0));
})();
