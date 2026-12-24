/* Minimalistyczny ekran startowy: zamiast dużego panelu mała wyspa u góry
   (wyszukiwanie, pogoda, ulubione i skróty), a przyciski mapy w pasku na dole.
   Pełny panel otwiera się dopiero na życzenie („Więcej”). */

const HOME = { mini: true };

// 10 stylów wyspy startowej
const ISLAND_STYLES = [
  { k: 'glass', n: 'Szkło', d: 'Przezroczysta tafla na całą szerokość' },
  { k: 'capsule', n: 'Kapsuła', d: 'Wąska, wyśrodkowana; skróty po rozwinięciu', fold: true },
  { k: 'dynamic', n: 'Dynamic Island', d: 'Czarna wyspa jak w iPhonie, rozwija się', fold: true },
  { k: 'card', n: 'Karta', d: 'Pełna karta z dużymi kafelkami skrótów' },
  { k: 'icons', n: 'Ikony', d: 'Same okrągłe ikony skrótów' },
  { k: 'split', n: 'Bąbelki', d: 'Każdy element jako osobny bąbelek' },
  { k: 'neon', n: 'Neon', d: 'Świecąca obwódka w kolorze akcentu' },
  { k: 'light', n: 'Jasna', d: 'Biała, matowa tafla' },
  { k: 'minimal', n: 'Minimum', d: 'Tylko lupa i pogoda; reszta po rozwinięciu', fold: true },
  { k: 'color', n: 'Kolor', d: 'Barwny gradient w kolorze akcentu' },
  { k: 'aurora', n: 'Zorza', d: 'Ciemna tafla z płynącą, kolorową obwódką' },
  { k: 'frost', n: 'Szron', d: 'Mocno rozmyte, mleczne szkło' },
  { k: 'mono', n: 'Mono', d: 'Czerń i biel, ikony bez kolorów' },
  { k: 'dock', n: 'Dok', d: 'Duże ikony z podpisami jak dok w Macu' },
  { k: 'terminal', n: 'Terminal', d: 'Czarny ekran, zielona czcionka maszynowa' },
  { k: 'pastel', n: 'Pastel', d: 'Miękkie, jasne pastelowe kolory' },
  { k: 'outline', n: 'Kontur', d: 'Przezroczysta, tylko cienka obwódka' },
  { k: 'float', n: 'Pływająca', d: 'Wyszukiwarka i skróty unoszą się osobno nad mapą' },
  { k: 'oneline', n: 'Jedna linia', d: 'Wszystko w jednym wierszu: lupa, ikony, pogoda' },
  { k: 'neumorph', n: 'Wypukła', d: 'Miękkie cienie, przyciski jak wytłoczone' },
];
// jeden wygląd wyspy: „Szkło” (wybór stylów usunięty)
let islandStyle = 'glass';

function applyIslandStyle() {
  const el = $('#top-island');
  const st = ISLAND_STYLES.find((x) => x.k === islandStyle);
  ISLAND_STYLES.forEach((x) => el.classList.toggle('tis-' + x.k, x.k === islandStyle));
  el.classList.toggle('foldable', !!st.fold);
  if (!st.fold) el.classList.remove('open');
  document.querySelectorAll('#ti-styles .tis-opt').forEach((b) => b.classList.toggle('active', b.dataset.k === islandStyle));
}
function setIslandStyle(k) {
  islandStyle = k;
  store.set('islandStyle', k);
  applyIslandStyle();
  renderIslandPreviews();
}
// miniatury: prawdziwa wyspa w pomniejszeniu, więc podgląd zawsze zgadza się z wyglądem
function renderIslandPreviews() {
  const box = $('#ti-styles');
  if (!box) return;
  if (!box.children.length) {
    box.innerHTML = ISLAND_STYLES.map((x) => `<button class="tis-opt" data-k="${x.k}"><span class="tis-prev"></span><b>${x.n}</b><small>${x.d}</small></button>`).join('');
    box.querySelectorAll('.tis-opt').forEach((b) => b.addEventListener('click', () => setIslandStyle(b.dataset.k)));
  }
  if (!$('#ti-chips').children.length) renderIsland();
  box.querySelectorAll('.tis-opt').forEach((b) => {
    const c = $('#top-island').cloneNode(true);
    c.removeAttribute('id'); c.hidden = false;
    c.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
    c.className = 'top-island preview tis-' + b.dataset.k + (ISLAND_STYLES.find((x) => x.k === b.dataset.k).fold ? ' foldable' : '');
    const pv = b.querySelector('.tis-prev');
    pv.innerHTML = '';
    pv.appendChild(c);
    b.classList.toggle('active', b.dataset.k === islandStyle);
  });
}

const HOME_CAPS = ['#sheet-search', '#sheet-settings', '#sheet-stops', '#sheet-shops', '#sheet-board', '#sheet-train'];
function homeMiniActive() {
  const v = visibleSheet();
  // okno otwarte z kapsułki leży na ekranie głównym – kapsułki, pasek mapy i pogoda nie znikają pod nim
  const over = HOME_CAPS.includes(v) && document.body.classList.contains('home-mini');
  return HOME.mini && (v === '#sheet-home' || over) && !state.nav && !document.body.classList.contains('planning') && $('#resume').hidden;
}

let homeLeave = 0;
function homeRefresh(fromSheet) {
  const on = homeMiniActive();
  const was = document.body.classList.contains('home-mini');
  const isl = $('#top-island');
  if (on !== was) {
    // pełny panel zjeżdża płynnie; gdy dopiero co został odsłonięty (np. „Anuluj”), nie pokazujemy jego kopii
    if (on && fromSheet !== 'shown') ghostOut($('#sheet-home'));
    const fab = $('.fab-stack');
    if (fab) { fab.classList.remove('swap'); void fab.offsetWidth; fab.classList.add('swap'); setTimeout(() => fab.classList.remove('swap'), 560); }
    // kapsułki wjeżdżają zza krawędzi i za nie wyjeżdżają (sam ruch, bez gaśnięcia szkła)
    clearTimeout(homeLeave);
    if (typeof capHold === 'function') capHold(700);
    isl.classList.toggle('enter', on); isl.classList.toggle('leave', !on);
    isl.hidden = false;
    homeLeave = setTimeout(() => { isl.classList.remove('enter', 'leave'); isl.hidden = !document.body.classList.contains('home-mini'); }, on ? 900 : 340);
  } else if (!on && !isl.classList.contains('leave')) isl.hidden = true;
  document.body.classList.toggle('home-mini', on);
  if (on) renderIsland();
  requestAnimationFrame(updateSheetVar);
}

function islandChip(label, icon, cls, onTap) {
  const b = document.createElement('button');
  b.className = 'ti-chip ' + (cls || '');
  b.innerHTML = `<span class="ti-ic">${icon}</span><span class="ti-l"></span>`;
  b.querySelector('.ti-l').textContent = label;
  b.addEventListener('click', onTap);
  return b;
}

// każda funkcja ma swoje miejsce: narzędzia po lewej na dole, Dom i ulubione po prawej na dole
function renderIsland() {
  const box = $('#ti-chips'), right = $('#ti-right');
  const svg = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`;
  // bez zmian = bez budowania od nowa (przebudowa migała i gubiła kapsułkę, z której wyrosło okno)
  const h = getFavs().home, sig = h ? h.lat + ',' + h.lon : '-';
  if (box.children.length && box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.innerHTML = '';
  box.appendChild(islandChip('Sklepy', svg('<path d="M3.5 4.5h2.2l2.1 10.2h10.4l2-7.2H7"/><circle cx="9.5" cy="19" r="1.5" class="fill"/><circle cx="16.5" cy="19" r="1.5" class="fill"/>'), 'tool shops', () => $('#home-shops-btn').click()));
  box.appendChild(islandChip('Odjazdy', svg('<rect x="6" y="3" width="12" height="14.5" rx="3.5"/><path d="M6 10.5h12M9 17.5 7 21M15 17.5l2 3.5"/>'), 'tool board', () => $('#home-boards-btn').click()));
  right.innerHTML = '';
  const fav = islandChip('Ulubione', svg('<path class="fill" d="m12 4 2.4 5 5.5.7-4 3.8 1 5.5-4.9-2.7L7.1 19l1-5.5-4-3.8 5.5-.7z"/>'), 'tool fav-all', () => capFavs(fav));
  right.appendChild(fav);
  if (h) right.appendChild(islandChip('Dom', svg(FAV_ICONS.home), 'home', () => selectDest(h, false)));
}

// po każdej zmianie panelu sprawdzamy, czy pokazać wyspę
showSheet = ((orig) => function (...a) {
  const before = visibleSheet();
  const wasMini = document.body.classList.contains('home-mini');
  const r = orig.apply(this, a);
  homeRefresh(before === '#sheet-home' && !wasMini ? 'was' : 'shown');
  return r;
})(showSheet);
renderHome = ((orig) => function (...a) { const r = orig.apply(this, a); if (document.body.classList.contains('home-mini')) renderIsland(); return r; })(renderHome);
startNav = ((orig) => function (...a) { const r = orig.apply(this, a); homeRefresh(); return r; })(startNav);
stopNav = ((orig) => function (...a) { HOME.mini = true; const r = orig.apply(this, a); homeRefresh(); return r; })(stopNav);

$('#ti-search').addEventListener('click', () => openPicker('to'));
$('#ti-settings').addEventListener('click', () => { renderIslandPreviews(); $('#btn-settings').click(); });
$('#btn-settings').addEventListener('click', () => renderIslandPreviews());

// zwinięcie pełnego panelu (gest w dół / dotknięcie uchwytu) = powrót do wyspy
new MutationObserver(() => {
  const sh = $('#sheet-home');
  if (sh.classList.contains('collapsed')) { sh.classList.remove('collapsed'); HOME.mini = true; homeRefresh(); }
}).observe($('#sheet-home'), { attributes: true, attributeFilter: ['class'] });

// panel „Kontynuować trasę?” jest ważny – wtedy pełny panel zostaje
new MutationObserver(homeRefresh).observe($('#resume'), { attributes: true, attributeFilter: ['hidden'] });

// pogoda z lewego górnego rogu przenosi się do wyspy
new MutationObserver(() => {
  $('#ti-wx-i').innerHTML = $('#weather-i').innerHTML;
  $('#ti-wx-t').textContent = $('#weather-t').textContent;
  $('#ti-wx').hidden = $('#weather').hidden;
}).observe($('#weather'), { attributes: true, childList: true, subtree: true, characterData: true });

// planer włącza/wyłącza się klasą na body
new MutationObserver(() => {
  const want = homeMiniActive();
  if (want !== document.body.classList.contains('home-mini')) homeRefresh();
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

applyIslandStyle();
homeRefresh();
