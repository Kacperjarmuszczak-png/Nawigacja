/* Minimalistyczny ekran startowy: zamiast dużego panelu mała wyspa u góry
   (wyszukiwanie, pogoda, ulubione i skróty), a przyciski mapy w pasku na dole.
   Pełny panel otwiera się dopiero na życzenie („Więcej”). */

const HOME = { mini: true };

function homeMiniActive() {
  return HOME.mini && visibleSheet() === '#sheet-home' && !state.nav && !document.body.classList.contains('planning') && $('#resume').hidden;
}

function homeRefresh() {
  const on = homeMiniActive();
  document.body.classList.toggle('home-mini', on);
  $('#top-island').hidden = !on;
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

function renderIsland() {
  const box = $('#ti-chips');
  box.innerHTML = '';
  const f = getFavs();
  const svg = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`;
  const fav = (key, label, icon, cls, p) => box.appendChild(islandChip(label, icon, cls, () => (p ? selectDest(p, false) : openPicker('fav:' + key))));
  if (f.home) fav('home', 'Dom', svg(FAV_ICONS.home), 'home', f.home);
  if (f.work) fav('work', 'Praca', svg(FAV_ICONS.work), 'work', f.work);
  f.extra.forEach((p, i) => {
    if (!p) return;
    const n = shortName(p.name);
    fav('x' + i, n, `<b>${escapeHtml((n.match(/[\p{L}\d]/u) || ['★'])[0].toUpperCase())}</b>`, 'extra c' + (favHue(p.name) % 5), p);
  });
  if (!f.home) fav('home', 'Dom', svg(FAV_ICONS.home), 'home add', null);
  box.appendChild(islandChip('Odjazdy', svg('<rect x="6" y="3" width="12" height="14.5" rx="3.5"/><path d="M6 10.5h12M9 17.5 7 21M15 17.5l2 3.5"/>'), 'tool board', () => $('#home-boards-btn').click()));
  box.appendChild(islandChip('Sklepy', svg('<path d="M3.5 4.5h2.2l2.1 10.2h10.4l2-7.2H7"/><circle cx="9.5" cy="19" r="1.5" class="fill"/><circle cx="16.5" cy="19" r="1.5" class="fill"/>'), 'tool shops', () => $('#home-shops-btn').click()));
  box.appendChild(islandChip('Więcej', svg('<circle cx="6" cy="12" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="18" cy="12" r="1.6" class="fill"/>'), 'tool more', () => { HOME.mini = false; homeRefresh(); }));
}

// po każdej zmianie panelu sprawdzamy, czy pokazać wyspę
showSheet = ((orig) => function (...a) { const r = orig.apply(this, a); homeRefresh(); return r; })(showSheet);
renderHome = ((orig) => function (...a) { const r = orig.apply(this, a); if (document.body.classList.contains('home-mini')) renderIsland(); return r; })(renderHome);
startNav = ((orig) => function (...a) { const r = orig.apply(this, a); homeRefresh(); return r; })(startNav);
stopNav = ((orig) => function (...a) { HOME.mini = true; const r = orig.apply(this, a); homeRefresh(); return r; })(stopNav);

$('#ti-search').addEventListener('click', () => openPicker('to'));
$('#ti-settings').addEventListener('click', () => $('#btn-settings').click());

// zwinięcie pełnego panelu (gest w dół / dotknięcie uchwytu) = powrót do wyspy
new MutationObserver(() => {
  const sh = $('#sheet-home');
  if (sh.classList.contains('collapsed')) { sh.classList.remove('collapsed'); HOME.mini = true; homeRefresh(); }
}).observe($('#sheet-home'), { attributes: true, attributeFilter: ['class'] });

// panel „Kontynuować trasę?” jest ważny – wtedy pełny panel zostaje
new MutationObserver(homeRefresh).observe($('#resume'), { attributes: true, attributeFilter: ['hidden'] });

// pogoda z lewego górnego rogu przenosi się do wyspy
new MutationObserver(() => {
  $('#ti-wx-i').textContent = $('#weather-i').textContent;
  $('#ti-wx-t').textContent = $('#weather-t').textContent;
  $('#ti-wx').hidden = $('#weather').hidden;
}).observe($('#weather'), { attributes: true, childList: true, subtree: true, characterData: true });

// planer włącza/wyłącza się klasą na body
new MutationObserver(() => {
  const want = homeMiniActive();
  if (want !== document.body.classList.contains('home-mini')) homeRefresh();
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

homeRefresh();
