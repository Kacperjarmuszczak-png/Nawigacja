'use strict';

/* =========================================================
   Komunikaty „po ludzku”: odmiana nazw ulic
   („skręć w ulicę Poznańską”, „jedź aleją…”). Aplikacja nie mówi –
   komunikaty są pokazywane jako napis (speak → toast w app.js).
   ========================================================= */

/* ---------------- Odmiana nazw ulic ---------------- */

// przymiotnik żeński: Poznańska, Leśna, Kwiatowa, Krótka, Długa, Zielona, Cicha
const ADJ_F = /(?:sk|ck|dzk|[^i]k|ow|ew|aw|[^aeiouyąęó]n|on|ni|ug|ot|st|ch|ł|ar)a$/i;
const isAdjF = (w) => w.length > 3 && ADJ_F.test(w) && !/^(Jana|Anna|Maria|Zofia)$/i.test(w);
const toInsF = (w) => w.replace(/a$/i, 'ą'); // biernik i narzędnik żeński: -a → -ą

function roadRef(name) {
  const m = String(name).trim().match(/^(A|S|DK|DW)\s?(\d{1,4})$/i);
  if (!m) return null;
  const t = m[1].toUpperCase(), n = m[2];
  return { acc: { A: `na autostradę A ${n}`, S: `na drogę ekspresową S ${n}`, DK: `na drogę krajową numer ${n}`, DW: `na drogę wojewódzką numer ${n}` }[t],
    ins: { A: `autostradą A ${n}`, S: `drogą ekspresową S ${n}`, DK: `drogą krajową numer ${n}`, DW: `drogą wojewódzką numer ${n}` }[t] };
}

// „w ulicę Poznańską”, „ulicą Mickiewicza”, „na rondo Solidarności”, „w Aleje Jerozolimskie”
function streetPhrase(name, kase) {
  let n = String(name || '').split(/\s*[;/]\s*/)[0].trim();
  const ref = roadRef(n);
  if (ref) return ref[kase];
  n = n.replace(/^(ul\.|ulica)\s+/i, '');
  const acc = kase === 'acc';
  const rest = (re) => n.replace(re, '').trim();
  if (/^(al\.|aleja)\s/i.test(n)) return (acc ? 'w aleję ' : 'aleją ') + rest(/^(al\.|aleja)\s+/i);
  if (/^aleje\s/i.test(n)) {
    const r = rest(/^aleje\s+/i);
    return acc ? `w Aleje ${r}` : `Alejami ${r.replace(/kie\b/g, 'kimi').replace(/skie\b/g, 'skimi')}`;
  }
  if (/^(pl\.|plac)\s/i.test(n)) return (acc ? 'na plac ' : 'przez plac ') + rest(/^(pl\.|plac)\s+/i);
  if (/^rondo\b/i.test(n)) return (acc ? 'na rondo ' : 'przez rondo ') + rest(/^rondo\s*/i);
  if (/^(os\.|osiedle)\s/i.test(n)) return (acc ? 'na osiedle ' : 'przez osiedle ') + rest(/^(os\.|osiedle)\s+/i);
  if (/^most\b/i.test(n)) return (acc ? 'na most ' : 'przez most ') + rest(/^most\s*/i);
  if (/^rynek\b/i.test(n)) return acc ? `na ${n}` : `przez ${n}`;
  const words = n.split(/\s+/);
  // „Stara Kaliska” → „Starą Kaliską”; nazwy w dopełniaczu („Jana Pawła II”, „Wojska Polskiego”) zostają
  const form = words.length && words.every(isAdjF) ? words.map(toInsF).join(' ') : n;
  return (acc ? 'w ulicę ' : 'ulicą ') + form;
}
