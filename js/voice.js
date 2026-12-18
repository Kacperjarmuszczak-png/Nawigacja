'use strict';

/* =========================================================
   Głos: wybór najlepszego polskiego głosu i tekst „po ludzku”
   (odmiana nazw ulic, rozwinięte skróty, liczebniki, bez kodów słupków)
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

/* ---------------- Tekst do czytania ---------------- */

const ROMAN = { II: 'Drugiego', III: 'Trzeciego', IV: 'Czwartego', V: 'Piątego', VI: 'Szóstego', VII: 'Siódmego', VIII: 'Ósmego', IX: 'Dziewiątego', X: 'Dziesiątego', XI: 'Jedenastego', XII: 'Dwunastego', XIII: 'Trzynastego', XXIII: 'Dwudziestego Trzeciego' };
const ORD_GEN = ['', 'pierwszego', 'drugiego', 'trzeciego', 'czwartego', 'piątego', 'szóstego', 'siódmego', 'ósmego', 'dziewiątego', 'dziesiątego', 'jedenastego', 'dwunastego', 'trzynastego', 'czternastego', 'piętnastego', 'szesnastego', 'siedemnastego', 'osiemnastego', 'dziewiętnastego', 'dwudziestego', 'dwudziestego pierwszego', 'dwudziestego drugiego', 'dwudziestego trzeciego', 'dwudziestego czwartego', 'dwudziestego piątego', 'dwudziestego szóstego', 'dwudziestego siódmego', 'dwudziestego ósmego', 'dwudziestego dziewiątego', 'trzydziestego', 'trzydziestego pierwszego'];
const MONTHS_GEN = 'Stycznia|Lutego|Marca|Kwietnia|Maja|Czerwca|Lipca|Sierpnia|Września|Października|Listopada|Grudnia';
const ABBR = [
  [/(?<!\p{L})[śŚ]w\.\s*/gu, 'świętego '], [/\bgen\.\s*/gi, 'generała '], [/\bks\.\s*/gi, 'księdza '], [/\bkard\.\s*/gi, 'kardynała '],
  [/\bmarsz\.\s*/gi, 'marszałka '], [/\bprof\.\s*/gi, 'profesora '], [/\bdr\.?\s+(?=[A-ZŁŚŻŹ])/g, 'doktora '], [/\bim\.\s*/gi, 'imienia '],
  [/\bppłk\.\s*/gi, 'podpułkownika '], [/\bpłk\.\s*/gi, 'pułkownika '], [/\bkpt\.\s*/gi, 'kapitana '], [/\bpor\.\s*/gi, 'porucznika '],
  [/\bal\.\s*/gi, 'aleja '], [/\bpl\.\s*/gi, 'plac '], [/\bos\.\s*/gi, 'osiedle '], [/\bul\.\s*/gi, ''],
  [/\bWlkp\.?/g, 'Wielkopolski'], [/\bMaz\.?(?=\s|$|,)/g, 'Mazowiecki'], [/\bTrzeb\.?/g, 'Trzebnicki'], [/\bDw\.\s*/g, 'Dworzec '],
  [/\bGł\.?(?=\s|$|,)/g, 'Główny'], [/\bZach\.?(?=\s|$|,)/g, 'Zachodni'], [/\bWsch\.?(?=\s|$|,)/g, 'Wschodni'], [/\bPłd\.?(?=\s|$|,)/g, 'Południowy'],
  [/\bPn\.?(?=\s|$|,)/g, 'Północny'], [/\bn\/\s*/g, 'nad '], [/\bk\.\s*(?=[A-ZŁŚŻŹ])/g, 'koło '], [/\bd\.k\.?\s*/gi, ''],
  [/\bp\.\s*przyj\.?/gi, ''], [/\bnż\b/gi, ''], [/\bPKS\b/g, 'pe ka es'], [/\bPKP\b/g, 'pe ka pe'], [/\bSKM\b/g, 'es ka em'],
  [/\bZTM\b/g, 'zet te em'], [/\bMPK\b/g, 'em pe ka'], [/\bIC\b/g, 'Inter City'], [/\bTLK\b/g, 'te el ka'], [/\bEIP\b/g, 'e i pe'], [/\bEIC\b/g, 'e i ce'],
];

function spokenText(t) {
  let s = String(t || '');
  // kody słupków przystanków: „Centrum 07”, „Dworzec 02” – na głos zbędne
  s = s.replace(/(\p{L})\s+0\d\b/gu, '$1');
  s = s.replace(new RegExp(`\\b(\\d{1,2})\\s+(${MONTHS_GEN})\\b`, 'g'), (m, d, mo) => (ORD_GEN[+d] ? `${ORD_GEN[+d]} ${mo}` : m));
  s = s.replace(/\b([A-ZŁŚŻŹĆŃÓ][a-ząćęłńóśźż]+)\s+(II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIII|XXIII)\b/g, (m, w, r) => `${w} ${ROMAN[r]}`);
  for (const [re, v] of ABBR) s = s.replace(re, v);
  s = s.replace(/\b(A|S|DK|DW)(\d{1,4})\b/g, (m, a, n) => ({ A: 'A ', S: 'S ', DK: 'drogi krajowej ', DW: 'drogi wojewódzkiej ' }[a] + n));
  s = s.replace(/\s*[→·|]\s*/g, ', ').replace(/\s*-\s+/g, ', ').replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').replace(/,\s*,/g, ',');
  return s.trim();
}

/* ---------------- Wybór głosu ---------------- */

const escVoice = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function voiceScore(v) {
  const n = `${v.name} ${v.voiceURI || ''}`;
  let sc = 0;
  if (/premium/i.test(n)) sc += 100;
  if (/enhanced|ulepsz|neural|natural|wavenet|online/i.test(n)) sc += 60;
  if (/google/i.test(n)) sc += 40;             // Android / Chrome: naturalny głos Google
  if (/siri/i.test(n)) sc += 50;
  if (/ewa|zosia|maja|agata|marek|krzysztof/i.test(n)) sc += 10;
  if (/compact|eloquence|espeak/i.test(n)) sc -= 40;
  if (v.localService === false) sc += 5;
  if (v.lang === 'pl-PL') sc += 3;
  return sc;
}
function voiceLabel(v) {
  const n = `${v.name} ${v.voiceURI || ''}`;
  const q = /premium/i.test(n) ? ' · Premium' : /enhanced|ulepsz|mejorad/i.test(n) ? ' · Ulepszony' : /google|neural|natural/i.test(n) ? ' · Naturalny' : '';
  const reg = /^es/i.test(v.lang) && !/^es-ES$/i.test(v.lang) ? ` (${v.lang.slice(3)})` : ''; // es-MX, es-US…
  return v.name.replace(/\s*\((Premium|Enhanced|Ulepszony|Mejorada|Polish|polski|Spanish|español)[^)]*\)/gi, '').replace(/^com\.apple\.\S+\./, '') + q + reg;
}
const voicesOf = (re) => ('speechSynthesis' in window ? speechSynthesis.getVoices() : []).filter((v) => re.test(v.lang || '')).sort((a, b) => voiceScore(b) - voiceScore(a));
const plVoices = () => voicesOf(/^pl/i);
const esVoices = () => voicesOf(/^es/i);
const anyVoices = () => [...plVoices(), ...esVoices()];
const voiceCfg = { uri: store.get('voiceURI', ''), rate: store.get('voiceRate', 1) };

pickVoice = function () {
  // wybrany na liście (także hiszpański), a domyślnie najlepszy polski
  plVoice = anyVoices().find((v) => v.voiceURI === voiceCfg.uri) || plVoices()[0] || null;
  renderVoicePick();
};

function renderVoicePick() {
  const sel = $('#set-voice-pick');
  if (!sel) return;
  const pl = plVoices(), es = esVoices();
  const all = 'speechSynthesis' in window ? speechSynthesis.getVoices().length : 0;
  const info = $('#set-voice-info');
  if (info) info.textContent = `Głosy udostępnione przez telefon: ${pl.length} polskich, ${es.length} hiszpańskich (wszystkich ${all}).`;
  if (!pl.length && !es.length) { sel.innerHTML = '<option>Głos systemowy</option>'; sel.disabled = true; return; }
  sel.disabled = false;
  const opt = (v) => `<option value="${escVoice(v.voiceURI)}"${plVoice === v ? ' selected' : ''}>${escVoice(voiceLabel(v))}</option>`;
  sel.innerHTML = (pl.length ? `<optgroup label="Polskie">${pl.map(opt).join('')}</optgroup>` : '')
    + (es.length ? `<optgroup label="Hiszpańskie (czytają polski tekst z akcentem)">${es.map(opt).join('')}</optgroup>` : '');
  $('#voice-hint').hidden = !!pl[0] && voiceScore(pl[0]) >= 100; // głos Premium już jest
}

// iPhone wczytuje głosy z opóźnieniem – pytamy kilka razy przez ~3 s
function refreshVoices() {
  let n = 0;
  const tick = () => { pickVoice(); if (++n < 7) setTimeout(tick, 500); };
  try { speechSynthesis.getVoices(); } catch {}
  tick();
}

let lastSaid = { t: '', at: 0 };
speak = function (text) {
  if (!settings.voice || !('speechSynthesis' in window)) return;
  // ten sam komunikat dwa razy pod rząd brzmi jak zacięty automat
  if (text === lastSaid.t && Date.now() - lastSaid.at < 8000) return;
  lastSaid = { t: text, at: Date.now() };
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(spokenText(text));
    u.lang = plVoice ? plVoice.lang : 'pl-PL';
    if (plVoice) u.voice = plVoice;
    u.rate = voiceCfg.rate;
    u.pitch = 1;
    speechSynthesis.speak(u);
  } catch {}
};

$('#set-voice-pick').addEventListener('change', (e) => {
  voiceCfg.uri = e.target.value;
  store.set('voiceURI', voiceCfg.uri);
  plVoice = anyVoices().find((v) => v.voiceURI === voiceCfg.uri) || plVoice;
  speakSample();
});
$('#set-voice-rate').value = voiceCfg.rate;
$('#set-voice-rate').addEventListener('change', (e) => { voiceCfg.rate = +e.target.value; store.set('voiceRate', voiceCfg.rate); speakSample(); });
function speakSample() {
  const was = settings.voice;
  settings.voice = true;
  speak('Za 300 metrów skręć w prawo w ulicę Poznańską. Potem na rondzie zjedź drugim zjazdem.');
  settings.voice = was;
}
$('#set-voice-test').addEventListener('click', speakSample);
$('#btn-settings')?.addEventListener('click', () => refreshVoices());
// „Odśwież”: ponownie pyta telefon o głosy; jeśli nic nowego nie przyszło – przeładowuje stronę
$('#set-voice-refresh')?.addEventListener('click', () => {
  const before = speechSynthesis.getVoices().map((v) => v.voiceURI).join('|');
  refreshVoices();
  toast('Szukam głosów…', 1500);
  setTimeout(() => {
    const after = speechSynthesis.getVoices().map((v) => v.voiceURI).join('|');
    if (after === before) location.reload();
    else toast('Lista głosów odświeżona', 1800);
  }, 3200);
});

if ('speechSynthesis' in window) { refreshVoices(); speechSynthesis.addEventListener?.('voiceschanged', () => pickVoice()); }
