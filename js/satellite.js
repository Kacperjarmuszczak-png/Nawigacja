/* Widok satelitarny (płaski): zdjęcia satelitarne,
   na wierzchu nazwy ulic, trasa i przystanki. Działa też w trakcie nawigacji.
   Zdjęcia: Esri World Imagery. */

const SAT = {
  on: store.get('satellite', false),
  hidden: [], // warstwy mapy schowane pod zdjęciem
};
const SAT_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
// warstwy rysunkowe, które zastępuje zdjęcie (napisy, trasa, pojazdy zostają)
const SAT_COVER = ['landuse', 'landcover', 'park', 'water', 'building', 'transportation', 'aeroway', 'waterway', 'boundary'];

function satEnsure(map) {
  if (!map.getSource('sat')) {
    map.addSource('sat', {
      type: 'raster', tiles: [SAT_TILES], tileSize: 256, maxzoom: 18,
      attribution: 'Zdjęcia © Esri, Maxar, Earthstar Geographics',
    });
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

// Satelita zawsze płasko (bez budynków 3D, terenu i pochylenia); tło pod zdjęciem w kolorze ziemi
const SAT_BG = {};
function satFlat(map, on) {
  const bg = (map.getStyle().layers || []).find((l) => l.type === 'background');
  if (bg) {
    if (on) { SAT_BG.c = SAT_BG.c || map.getPaintProperty(bg.id, 'background-color'); map.setPaintProperty(bg.id, 'background-color', '#3d4232'); }
    else if (SAT_BG.c) { map.setPaintProperty(bg.id, 'background-color', SAT_BG.c); SAT_BG.c = null; }
  }
  map.setTerrain(null);
  if (on) { map.setPitch(0); map.setMaxPitch(0); } else map.setMaxPitch(82);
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
        if ((cover || l.id === 'buildings-3d') && (l.layout?.visibility ?? 'visible') !== 'none') {
          map.setLayoutProperty(l.id, 'visibility', 'none');
          SAT.hidden.push(l.id);
        }
      }
      satFlat(map, true);
      satPoi(map, true);
      map.setMaxZoom(19);
    } else {
      map.setLayoutProperty('sat', 'visibility', 'none');
      for (const id of SAT.hidden) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
      SAT.hidden = [];
      satFlat(map, false);
      satPoi(map, false);
      map.setMaxZoom(22);
    }
  } catch (e) { console.warn('satelita', e); }
}

function setSatellite(on) {
  SAT.on = on;
  store.set('satellite', on);
  satApply();
  $('#btn-3d')?.classList.remove('active');
  toast(on ? 'Widok satelitarny' : 'Zwykła mapa', 1400);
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
