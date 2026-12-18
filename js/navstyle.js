'use strict';

/* =========================================================
   Ekran nawigacji: jeden styl – Petal (pozostałe usunięte)
   ========================================================= */

const navStyle = 'petal';
function applyNavStyle() {
  $('#nav').classList.add('ns-petal');
  if (state.nav) requestAnimationFrame(() => { if (typeof placePuck === 'function') placePuck(); });
}
applyNavStyle();

{
  const baseStart = startNav;
  startNav = function (sim) { baseStart(sim); applyNavStyle(); };
}
