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
      type: 'raster', tiles: [SAT_TILES], tileSize: 256, maxzoom: 19,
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
      paint: { 'raster-fade-duration': 150, 'raster-saturation': -0.1, 'raster-contrast': 0.08 },
    }, first ? first.id : undefined);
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
      map.setTerrain({ source: 'dem', exaggeration: 1.4 });
    } else {
      map.setLayoutProperty('sat', 'visibility', 'none');
      for (const id of SAT.hidden) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
      SAT.hidden = [];
      map.setTerrain(null);
    }
  } catch (e) { console.warn('satelita', e); }
}

function setSatellite(on) {
  SAT.on = on;
  store.set('satellite', on);
  satApply();
  if (on && state.map && !state.nav && state.map.getPitch() < 30) {
    // satelita od razu w 3D – widać budynki i ukształtowanie terenu
    state.map.easeTo({ pitch: 60, zoom: Math.max(state.map.getZoom(), 15.5), duration: 800 });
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
