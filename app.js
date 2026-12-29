/* ==========================================================================
   Kartei — logica dell'app
   Tutto vive in localStorage, nessun server: funziona completamente offline.
   ========================================================================== */

const STORAGE_KEY = 'kartei_state_v1';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

// Ore di attesa prima del prossimo ripasso, indicizzate per "stage" (1..8).
// stage 0 = parola nuova, mai imparata.
const STAGE_HOURS = [null, 4, 24, 72, 168, 336, 720, 1440, 2880];
const MAX_STAGE = STAGE_HOURS.length - 1;
const RETRY_HOURS = 4; // quando si sbaglia, si ritenta presto

const NEW_BATCH_SIZE = 10;
const REVIEW_BATCH_SIZE = 30;
const CHOICES_COUNT = 4;
const DEFAULT_DAILY_GOAL = 20;

let STATE = null;
let SESSION = null; // sessione di pratica in corso

/* ---------------------------- Utilità generiche ---------------------------- */

function uid(prefix) {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function now() { return Date.now(); }

function pad2(n) { return String(n).padStart(2, '0'); }
function dateStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function todayStr() { return dateStr(new Date()); }

function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sample(arr, n) {
  return shuffle(arr).slice(0, n);
}

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function formatRelative(ms) {
  if (ms < HOUR) return 'meno di un\u2019ora';
  if (ms < DAY) return Math.round(ms / HOUR) + ' ore';
  if (ms < 30 * DAY) return Math.round(ms / DAY) + ' giorni';
  return Math.round(ms / (30 * DAY)) + ' mesi';
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  return d[m][n];
}

function simplifyUmlauts(s) {
  return s.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/Ä/g, 'ae').replace(/Ö/g, 'oe').replace(/Ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function normalizeDE(s) {
  return s
    .toLowerCase()
    .replace(/[\u00b4\u2019\u2018`]/g, "'")
    .replace(/\|/g, '')
    .replace(/\+\s*(akk|dat|gen)\b/g, '')
    .replace(/[.,;:!?()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^to /, '')
    .replace(/ \d+$/, '');
}

// Chiave per riconoscere la stessa parola tra versioni diverse dei dati
// (ignora maiuscole, "|", indicazioni +akk/dat/gen e il numero finale 1/2/3).
function wordKey(de) { return normalizeDE(String(de || '')); }

function answersMatchOne(input, target) {
  const a = normalizeDE(input);
  const b = normalizeDE(target);
  if (!a) return false;
  if (a === b) return true;
  if (simplifyUmlauts(a) === simplifyUmlauts(b)) return true;
  if (b.length >= 5 && levenshtein(simplifyUmlauts(a), simplifyUmlauts(b)) <= 1) return true;
  return false;
}

// I campi possono contenere più alternative separate da virgola (es. traduzioni
// italiane sinonime): basta indovinarne una.
// Verbi inglesi con le tre forme ("to go, went, have gone"): va scritta la voce completa
// (infinito, simple past e present perfect), quindi non si separano le virgole.
function isVerbForms(target) { return /^to [^,;]+,[^,;]+,[^,;]+$/i.test(String(target || '').trim()); }

function answersMatch(input, target) {
  if (isVerbForms(target)) return answersMatchOne(input, target);
  // frase intera (anche con virgole, es. "Ich gehe lieber zu Fuß, als den Bus zu nehmen")
  if (answersMatchOne(input, target)) return true;
  return String(target || '').split(/[,;]/).some(alt => answersMatchOne(input, alt));
}

/* ---------------------------- Storage / stato ---------------------------- */

function loadState() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { console.warn('localStorage non disponibile', e); }
  if (raw) {
    try {
      STATE = JSON.parse(raw);
      migrateState();
      saveState();
      return;
    } catch (e) { console.warn('Stato corrotto, reimposto dai dati originali', e); }
  }
  seedFromSource();
}

function freshProgress() {
  return { stage: 0, nextReview: null, lastReviewed: null, correctCount: 0, wrongCount: 0 };
}

function migrateState() {
  if (!STATE.settings) STATE.settings = { theme: 'auto' };
  if (typeof STATE.settings.dailyGoal !== 'number') STATE.settings.dailyGoal = DEFAULT_DAILY_GOAL;
  if (!STATE.meta) STATE.meta = { createdAt: now() };
  if (!STATE.meta.activeDays) STATE.meta.activeDays = {};
  STATE.words.forEach(w => {
    if (w.progress && w.progress.de && w.progress.en) {
      // Formato bilingue precedente (v2, progressi separati): li uniamo in una
      // scatola sola. Usiamo la lingua più indietro come riferimento, così la
      // parola non risulta "consolidata" finché non lo sono entrambe.
      const de = w.progress.de, en = w.progress.en;
      const reviews = [de.nextReview, en.nextReview].filter(v => v !== null && v !== undefined);
      w.progress = {
        stage: Math.min(de.stage ?? 0, en.stage ?? 0),
        nextReview: reviews.length ? Math.min(...reviews) : null,
        lastReviewed: Math.max(de.lastReviewed || 0, en.lastReviewed || 0) || null,
        correctCount: (de.correctCount || 0) + (en.correctCount || 0),
        wrongCount: (de.wrongCount || 0) + (en.wrongCount || 0),
      };
    } else if (!w.progress) {
      // Formato originale (v1): i campi erano diretti sulla parola.
      w.progress = {
        stage: typeof w.stage === 'number' ? w.stage : 0,
        nextReview: w.nextReview !== undefined ? w.nextReview : null,
        lastReviewed: w.lastReviewed !== undefined ? w.lastReviewed : null,
        correctCount: typeof w.correctCount === 'number' ? w.correctCount : 0,
        wrongCount: typeof w.wrongCount === 'number' ? w.wrongCount : 0,
      };
    }
    if (typeof w.progress.stage !== 'number') w.progress.stage = 0;
    if (w.progress.nextReview === undefined) w.progress.nextReview = null;
    if (w.progress.lastReviewed === undefined) w.progress.lastReviewed = null;
    if (typeof w.progress.correctCount !== 'number') w.progress.correctCount = 0;
    if (typeof w.progress.wrongCount !== 'number') w.progress.wrongCount = 0;
  });
  upgradeSeedIfNeeded();
  putEnglishCoursesFirst();
}

// Una volta sola: i corsi di inglese in cima alla lista, poi quelli di tedesco
// (l'ordine interno di ciascun gruppo resta quello di prima).
function putEnglishCoursesFirst() {
  if (STATE.meta.englishFirst) return;
  const isEnglish = c => /^e\d+$/.test(c.id) || /^inglese/i.test(c.name || '');
  STATE.courses.slice()
    .sort((a, b) => (isEnglish(a) ? 0 : 1) - (isEnglish(b) ? 0 : 1) || (a.order || 0) - (b.order || 0))
    .forEach((c, i) => { c.order = i + 1; });
  STATE.meta.englishFirst = true;
}

const SEED_VERSION = (typeof SEED_DATA !== 'undefined' && SEED_DATA.version) || 1;
const isSeedCourseId = id => /^([se]\d+|c\d+-tedesco-.+)$/.test(id);
// Per i corsi solo inglese si usa l'infinito (i verbi hanno anche le altre forme).
const progressKey = w => (hasLang(w, 'de') ? wordKey(w.de) : 'en:' + wordKey(String(w.en).split(',')[0]));

// Quando i dati originali (Excel) vengono aggiornati, i corsi e le parole originali
// vengono sostituiti dalla nuova versione. I progressi restano: ogni parola nuova
// eredita quelli della stessa parola tedesca presente prima. Le parole, i livelli e i
// corsi creati a mano nell'app vengono conservati.
function upgradeSeedIfNeeded() {
  if (typeof SEED_DATA === 'undefined' || (STATE.meta.seedVersion || 1) >= SEED_VERSION) return;

  const oldSeedVersion = STATE.meta.seedVersion || 1;
  // Dalla versione 12 gli id di corsi, livelli e parole sono stabili: da lì in poi
  // si possono riconoscere le cose che l'utente ha cancellato o riordinato nell'app.
  const stableIds = oldSeedVersion >= 12;
  const existedBefore = x => stableIds && (x.since || 0) <= oldSeedVersion;

  const oldCourses = STATE.courses, oldWords = STATE.words;
  const oldLevelInfo = new Map();
  oldCourses.forEach(c => c.levels.forEach(l => oldLevelInfo.set(l.id, { course: c, level: l })));
  const oldCourseById = new Map(oldCourses.map(c => [c.id, c]));
  const isSeedWord = w => isSeedCourseId(w.courseId) && /^(w\d+|[se]\d+-l\d+-\d+)$/.test(w.id);

  const progressByKey = new Map();
  oldWords.filter(isSeedWord).forEach(w => {
    const k = progressKey(w), prev = progressByKey.get(k);
    if (!prev || w.progress.stage > prev.stage) progressByKey.set(k, w.progress);
  });

  const seed = JSON.parse(JSON.stringify(SEED_DATA));
  const retiredIds = new Set(seed.retiredIds || []);          // parole cancellate nella revisione
  const retiredCourses = new Set(seed.retiredCourseIds || []); // corsi sostituiti da quelli nuovi
  const oldById = new Map(oldWords.map(w => [w.id, w]));
  const oldIndex = new Map(oldWords.map((w, i) => [w.id, i]));
  const txt = v => (v == null ? '' : String(v));

  // Corsi e livelli originali: si tolgono quelli cancellati nell'app e si tiene
  // l'ordine scelto dall'utente; i livelli nuovi vanno in fondo al corso.
  const seedCourses = seed.courses.filter(c => !(existedBefore(c) && !oldCourseById.has(c.id)));
  seedCourses.forEach(c => {
    const oc = oldCourseById.get(c.id);
    if (oc && stableIds) c.order = oc.order;
    c.levels = c.levels.filter(l => !(oc && existedBefore(l) && !oc.levels.some(x => x.id === l.id)));
    if (oc && stableIds) {
      let max = oc.levels.reduce((m, x) => Math.max(m, x.order || 0), 0);
      c.levels.forEach(l => {
        const ol = oc.levels.find(x => x.id === l.id);
        l.order = ol ? ol.order : ++max;
      });
    }
    c.levels.forEach(l => { delete l.since; });
    delete c.since;
  });
  const liveLevels = new Set();
  seedCourses.forEach(c => c.levels.forEach(l => liveLevels.add(l.id)));

  const keptSeed = seed.words.filter(w => liveLevels.has(w.levelId) && !(existedBefore(w) && !oldById.has(w.id)));
  const seedIds = new Set(seed.words.map(w => w.id));

  const newWords = keptSeed.map(w => {
    const { prev, prevNote, since, ...clean } = w;
    const o = oldById.get(w.id);
    // I progressi si cercano prima per id (la parola può aver cambiato testo nella
    // revisione), poi per parola tedesca / inglese.
    const p = o ? o.progress : progressByKey.get(progressKey(w));
    let out = clean;
    if (o) {
      // Se la parola è stata modificata a mano dopo la versione da cui è partita la
      // revisione, si tiene il testo dell'utente.
      // prev può contenere più versioni precedenti (es. [[de,it,en],[de,it,en]]).
      const befores = prev ? (Array.isArray(prev[0]) ? prev : [prev]) : [[clean.de, clean.it, clean.en]];
      const same = b => txt(o.de) === txt(b[0]) && txt(o.it) === txt(b[1]) && txt(o.en) === txt(b[2]);
      if (!same([clean.de, clean.it, clean.en]) && !befores.some(same)) {
        out = { ...clean, de: o.de, it: o.it, en: o.en };
      }
      // nota: si tiene quella dell'utente, salvo che la revisione l'abbia cambiata
      // partendo proprio da quella (prevNote)
      if (o.note !== undefined && txt(o.note) !== txt(clean.note)) {
        const notesBefore = prevNote === undefined ? [] : (Array.isArray(prevNote) ? prevNote : [prevNote]);
        if (!stableIds && o.note && !clean.note) out = { ...out, note: o.note };
        else if (stableIds && !notesBefore.some(n => txt(n) === txt(o.note))) out = { ...out, note: o.note };
      }
    }
    return { ...out, progress: p ? { ...p } : freshProgress() };
  });

  const customCourses = oldCourses.filter(c => !isSeedCourseId(c.id) && !retiredCourses.has(c.id));
  const newCourseBySource = new Map(seedCourses.map(c => [c.sourceName, c]));
  const customWords = [];

  // livelli creati a mano dentro corsi originali: si agganciano al corso con lo stesso foglio
  oldCourses.filter(c => isSeedCourseId(c.id)).forEach(oc => {
    const nc = newCourseBySource.get(oc.sourceName);
    if (!nc) return;
    oc.levels.filter(l => !/^(l\d+|c\d+-.+-liv\d+|[se]\d+-l\d+)$/.test(l.id)).forEach(l => {
      nc.levels.push(stableIds ? { ...l } : { ...l, order: nc.levels.reduce((m, x) => Math.max(m, x.order), 0) + 1 });
      oldWords.filter(w => w.levelId === l.id && !retiredIds.has(w.id)).forEach(w => customWords.push({ ...w, courseId: nc.id }));
    });
  });

  // parole aggiunte a mano dentro un livello originale: stesso foglio e stesso nome di livello
  oldWords.filter(w => !isSeedWord(w) && isSeedCourseId(w.courseId) && !seedIds.has(w.id) && !retiredIds.has(w.id)).forEach(w => {
    const info = oldLevelInfo.get(w.levelId);
    if (!info || customWords.some(x => x.id === w.id)) return;
    const nc = newCourseBySource.get(info.course.sourceName);
    const nl = nc && (nc.levels.find(l => l.id === w.levelId) || nc.levels.find(l => l.name === info.level.name) || nc.levels.find(l => l.order === info.level.order) || nc.levels[nc.levels.length - 1]);
    if (nl) customWords.push({ ...w, courseId: nc.id, levelId: nl.id });
  });

  // corsi creati a mano (con i loro livelli e parole)
  const customCourseWords = oldWords.filter(w => customCourses.some(c => c.id === w.courseId));
  if (!stableIds) {
    const baseOrder = seedCourses.length;
    customCourses.forEach((c, i) => { c.order = baseOrder + i + 1; });
  }

  STATE.courses = seedCourses.concat(customCourses);
  let words = newWords.concat(customWords, customCourseWords);
  if (stableIds) {
    // Ordine delle parole: quello dell'app per le parole già presenti (originali o
    // aggiunte a mano); le parole originali nuove vanno subito dopo la parola che le
    // precede nei dati originali.
    const keyOf = new Map();
    let last = -1;
    newWords.forEach(w => {
      const k = oldIndex.has(w.id) ? oldIndex.get(w.id) : last + 0.0001;
      keyOf.set(w.id, k); last = k;
    });
    words.forEach(w => { if (!keyOf.has(w.id)) keyOf.set(w.id, oldIndex.has(w.id) ? oldIndex.get(w.id) : Infinity); });
    words = words.map((w, i) => ({ w, i }))
      .sort((x, y) => (keyOf.get(x.w.id) - keyOf.get(y.w.id)) || (x.i - y.i))
      .map(x => x.w);
  }
  STATE.words = words;
  STATE.meta.seedVersion = SEED_VERSION;
}

function seedFromSource() {
  const seed = typeof SEED_DATA !== 'undefined' ? SEED_DATA : { courses: [], words: [] };
  STATE = {
    courses: JSON.parse(JSON.stringify(seed.courses)).map(({ since, ...c }) => ({ ...c, levels: c.levels.map(({ since: _s, ...l }) => l) })),
    words: JSON.parse(JSON.stringify(seed.words)).map(({ prev, prevNote, since, ...w }) => ({
      ...w,
      progress: freshProgress(),
    })),
    settings: { theme: 'auto', dailyGoal: DEFAULT_DAILY_GOAL },
    meta: { createdAt: now(), activeDays: {}, seedVersion: SEED_VERSION },
  };
  saveState();
}

function saveState() {
  STATE.meta.updatedAt = now();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(STATE));
  } catch (e) {
    console.error('Impossibile salvare lo stato', e);
    toast('Attenzione: salvataggio non riuscito');
  }
}

/* ---------------------------- Selettori dati ---------------------------- */

function getCourse(id) { return STATE.courses.find(c => c.id === id); }
function getLevel(id) {
  for (const c of STATE.courses) {
    const l = c.levels.find(l => l.id === id);
    if (l) return { level: l, course: c };
  }
  return null;
}
function wordsOfLevel(levelId) { return STATE.words.filter(w => w.levelId === levelId); }
function wordsOfCourse(courseId) { return STATE.words.filter(w => w.courseId === courseId); }

const LANGS = ['de', 'en'];
function langLabel(lang) { return lang === 'de' ? 'tedesco' : 'inglese'; }
function langLabelShort(lang) { return lang === 'de' ? 'DE' : 'EN'; }

// Una lingua è "attiva" per una parola solo se è stata compilata (testo non vuoto).
// Le parole dei corsi "solo inglese" non hanno il tedesco.
function hasLang(word, lang) { return !!(word[lang] && String(word[lang]).trim()); }

// Lingua che decide se una parola è "saputa", per corso:
//  - corsi di tedesco: conta il tedesco (l'inglese è facoltativo)
//  - corsi di inglese: conta l'inglese (il tedesco è facoltativo)
//  - Preposizioni: contano entrambe
// Un corso può anche avere il campo "required" ('de', 'en' o 'both').
function requiredLangForCourse(course) {
  if (!course) return 'both';
  if (course.required) return course.required;
  if (/^e\d+$/.test(course.id) || isEnOnlyCourse(course)) return 'en';
  if (course.id === 's1') return 'both';
  return 'de';
}

// Lingue obbligatorie per una parola (fra quelle compilate).
function requiredLangsForWord(word) {
  const langs = LANGS.filter(l => hasLang(word, l));
  const found = getLevel(word.levelId);
  const req = requiredLangForCourse(found && found.course);
  if (req === 'both' || !langs.includes(req)) return langs.length ? langs : ['de'];
  return [req];
}

function isOptionalLang(word, lang) { return !requiredLangsForWord(word).includes(lang); }

// Le lingue da esercitare per una parola: prima quelle obbligatorie (in ordine
// casuale), poi quella facoltativa, se nelle impostazioni è attiva.
function langsForWord(word) {
  const langs = LANGS.filter(l => hasLang(word, l));
  const req = requiredLangsForWord(word);
  const opt = langs.filter(l => !req.includes(l));
  const askOptional = STATE.settings.askOptional !== false;
  return shuffle(req.slice()).concat(askOptional ? opt : []);
}

function isEnOnlyCourse(course) { return !!(course && course.enOnly); }
// Corsi di inglese: l'inglese si mostra per primo, poi tedesco, poi italiano.
function englishFirst(word) {
  const f = getLevel(word.levelId);
  return !!f && requiredLangForCourse(f.course) === 'en' && hasLang(word, 'en');
}
// Righe tedesco/inglese per gli elenchi di parole, nell'ordine giusto per il corso.
function wordLangLines(w) {
  if (englishFirst(w)) return `<div class="word-row-line"><span class="de">${esc(w.en)}</span>${speakBtn(w, 'speak-sm')}</div>
        ${hasLang(w, 'de') ? `<div class="word-row-line"><span class="en">${esc(w.de)}</span></div>` : ''}`;
  if (hasLang(w, 'de')) return `<div class="word-row-line"><span class="de">${esc(w.de)}</span></div>
        ${hasLang(w, 'en') ? `<div class="word-row-line"><span class="en">${esc(w.en)}</span>${speakBtn(w, 'speak-sm')}</div>` : ''}`;
  return `<div class="word-row-line"><span class="de">${esc(w.en)}</span>${speakBtn(w, 'speak-sm')}</div>`;
}

// Corsi di grammatica "completa la frase": nel campo italiano c'è la frase con
// "___" (e un suggerimento tra parentesi), nel campo inglese la parola mancante.
// Si chiede sempre di completare la frase, mai il contrario.
function isClozeCourse(course) { return !!(course && course.cloze); }
function isClozeWord(word) {
  const found = word && getLevel(word.levelId);
  return !!(found && isClozeCourse(found.course));
}

// Frase con lo spazio vuoto evidenziato (o riempito con la risposta).
function clozeHtml(text, fill) {
  const parts = String(text || '').split('___');
  if (parts.length < 2) return esc(text);
  const gap = fill ? `<span class="gap gap-filled">${esc(fill)}</span>` : '<span class="gap"></span>';
  return parts.map(esc).join(gap);
}

// Prima alternativa di una risposta ("First of all, To begin with" -> "First of all").
function firstAlternative(s) {
  const t = String(s || '').trim();
  if (/^to [^,;]+,[^,;]+,[^,;]+$/i.test(t)) return t; // forme del verbo: si leggono tutte
  return t.split(/[,;]/)[0].trim();
}

// Nota facoltativa della parola (pronuncia, regola di grammatica, esempio).
function noteHtml(word, cls) {
  return word && word.note && String(word.note).trim()
    ? `<div class="${cls || 'word-note'}">${esc(word.note)}</div>` : '';
}

/* ---------------------------- Pronuncia (sintesi vocale) ---------------------------- */
// Usa la voce inglese dell'iPhone (funziona anche offline). Il pulsante 🔊 legge
// la parola inglese; nei corsi di grammatica legge la frase completa.

const SPEECH_OK = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
let EN_VOICE = null;

function pickEnglishVoice() {
  if (!SPEECH_OK) return;
  const voices = window.speechSynthesis.getVoices() || [];
  const us = voices.filter(v => /^en[-_]US/i.test(v.lang));
  EN_VOICE = us.find(v => /samantha|ava|allison|susan|alex|nicky/i.test(v.name) && v.localService)
    || us.find(v => v.localService) || us[0]
    || voices.find(v => /^en/i.test(v.lang)) || null;
}
if (SPEECH_OK) {
  pickEnglishVoice();
  if (window.speechSynthesis.addEventListener) window.speechSynthesis.addEventListener('voiceschanged', pickEnglishVoice);
}

function speakableText(word) {
  if (!word) return '';
  if (isClozeWord(word)) {
    const sentence = String(word.it || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    const ans = firstAlternative(word.en);
    if (sentence.includes('___')) return sentence.replace('___', ans).replace(/^(\w)/, m => m.toUpperCase());
    return ans;
  }
  return String(word.en || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bsb\b/g, 'somebody')
    .replace(/\bsth\b/g, 'something')
    .replace(/\s*\/\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function speakText(text) {
  if (!SPEECH_OK || !text) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    if (!EN_VOICE) pickEnglishVoice();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    if (EN_VOICE) u.voice = EN_VOICE;
    u.rate = 0.9;
    synth.speak(u);
  } catch (e) { console.warn('Sintesi vocale non disponibile', e); }
}

function speakWord(word) { speakText(speakableText(word)); }

function iconSpeaker() {
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
}

function speakBtn(word, extraClass) {
  if (!SPEECH_OK || !word || !hasLang(word, 'en')) return '';
  return `<button type="button" class="speak-btn ${extraClass || ''}" data-action="speak" data-word-id="${word.id}" aria-label="Ascolta la pronuncia inglese">${iconSpeaker()}</button>`;
}

// Un solo ascoltatore per tutti i pulsanti 🔊, anche quelli aggiunti dopo una risposta.
document.addEventListener('click', e => {
  const btn = e.target.closest && e.target.closest('[data-action="speak"]');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const w = STATE && STATE.words.find(x => x.id === btn.dataset.wordId);
  if (w) speakWord(w);
}, true);

// Lettura automatica dopo una risposta in inglese (si attiva nelle impostazioni).
function autoSpeak(word, lang) {
  if (lang === 'en' && STATE.settings.autoSpeak) speakWord(word);
}

function isDue(word) {
  const p = word.progress;
  return p.stage >= 1 && p.nextReview !== null && p.nextReview <= now();
}
function isNew(word) { return word.progress.stage === 0; }

function dueCount(words) { return words.filter(isDue).length; }
function newCount(words) { return words.filter(isNew).length; }
function masteredCount(words) { return words.filter(w => w.progress.stage >= 6).length; }

/* ---------------------------- Serie giornaliera (streak) ---------------------------- */

function recordActivityToday() {
  const t = todayStr();
  STATE.meta.activeDays[t] = (STATE.meta.activeDays[t] || 0) + 1;
}

function todayAnswerCount() { return STATE.meta.activeDays[todayStr()] || 0; }

// Giorni consecutivi con almeno una risposta, contando all'indietro da oggi
// (o da ieri, se oggi non si è ancora esercitato: la serie non è ancora rotta).
function currentStreak() {
  const days = STATE.meta.activeDays || {};
  const d = new Date();
  if (!days[dateStr(d)]) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (days[dateStr(d)]) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function stageBucket(stage) {
  if (stage === 0) return 'none';
  if (stage <= 2) return 'low';
  if (stage <= 5) return 'mid';
  return 'high';
}

/* ---------------------------- Algoritmo di ripetizione ---------------------------- */
// Una parola avanza di scatola se, nella sessione, sono state risposte
// correttamente le sue lingue obbligatorie (vedi requiredLangForCourse).

function courseRuleText(course) {
  const req = requiredLangForCourse(course);
  if (isEnOnlyCourse(course)) return 'ogni parola avanza quando sai l\u2019inglese';
  if (req === 'de') return 'conta il tedesco \u00b7 inglese facoltativo';
  if (req === 'en') return 'conta l\u2019inglese \u00b7 tedesco facoltativo';
  return 'ogni parola avanza solo se sai sia il tedesco sia l\u2019inglese';
}

function recordAnswer(word, correct) {
  const p = word.progress;
  if (correct) {
    p.stage = Math.min((p.stage || 0) + 1, MAX_STAGE);
    p.nextReview = now() + STAGE_HOURS[p.stage] * HOUR;
    p.correctCount++;
  } else {
    p.stage = Math.max((p.stage || 1) - 1, 1);
    p.nextReview = now() + RETRY_HOURS * HOUR;
    p.wrongCount++;
  }
  p.lastReviewed = now();
}

/* ---------------------------- Router ---------------------------- */

function currentRoute() {
  const hash = location.hash.replace(/^#/, '') || '/home';
  const parts = hash.split('/').filter(Boolean);
  return parts;
}

window.addEventListener('hashchange', render);

function nav(path) { location.hash = path; }

function render() {
  const parts = currentRoute();
  const root = document.getElementById('app');
  const [seg0, seg1, seg2, seg3] = parts;

  let html = '';
  let showTabs = false;

  if (seg0 === 'home' || parts.length === 0) {
    html = viewHome(); showTabs = true;
  } else if (seg0 === 'course' && seg1) {
    html = viewCourse(seg1);
  } else if (seg0 === 'level' && seg1) {
    html = viewLevel(seg1);
  } else if (seg0 === 'session' && seg1 && seg2 && seg3) {
    html = viewSessionStart(seg1, seg2, seg3); // mode / scopeType / scopeId
  } else if (seg0 === 'add' && !seg1) {
    html = viewAddMenu(); showTabs = true;
  } else if (seg0 === 'add' && seg1 === 'course') {
    html = viewCourseForm();
  } else if (seg0 === 'add' && seg1 === 'level' && seg2) {
    html = viewLevelForm(seg2);
  } else if (seg0 === 'add' && seg1 === 'word' && seg2) {
    html = viewWordForm(seg2, null);
  } else if (seg0 === 'edit' && seg1 === 'word' && seg2) {
    html = viewWordForm(null, seg2);
  } else if (seg0 === 'import') {
    html = viewImport(seg1 || null);
  } else if (seg0 === 'search') {
    html = viewSearch();
  } else if (seg0 === 'manage' && seg1 === 'courses') {
    html = viewManageCourses();
  } else if (seg0 === 'settings') {
    html = viewSettings(); showTabs = true;
  } else {
    html = viewHome(); showTabs = true;
  }

  root.innerHTML = `
    <div class="screen ${seg0 === 'session' ? 'screen--session' : ''}">${html}</div>
    ${showTabs ? viewTabbar(seg0) : ''}
    <div class="toast" id="toast"></div>
  `;
  window.scrollTo(0, 0);
  attachHandlers(parts);
}

function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 1800);
}

/* ---------------------------- Componenti condivisi ---------------------------- */

function iconBack() {
  return `<svg viewBox="0 0 24 24" fill="none" width="22" height="22"><path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function iconChevron() {
  return `<svg viewBox="0 0 24 24" fill="none" width="18" height="18"><path d="M9 18l6-6-6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function iconGear() {
  return `<svg viewBox="0 0 24 24" fill="none" width="20" height="20"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2"/><path d="M19.4 13a7.97 7.97 0 000-2l2-1.5-2-3.4-2.4 1a8 8 0 00-1.7-1L15 3h-6l-.3 2.6a8 8 0 00-1.7 1l-2.4-1-2 3.4L4.6 11a7.97 7.97 0 000 2l-2 1.5 2 3.4 2.4-1a8 8 0 001.7 1L9 21h6l.3-2.6a8 8 0 001.7-1l2.4 1 2-3.4-2-1.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}
function iconSearch() {
  return `<svg viewBox="0 0 24 24" fill="none" width="20" height="20"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/><path d="M21 21l-4.3-4.3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
}
function iconTrash() {
  return `<svg viewBox="0 0 24 24" fill="none" width="15" height="15"><path d="M4 7h16M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2m2 0-1 13a2 2 0 01-2 2H8a2 2 0 01-2-2L5 7h14z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function iconUp() {
  return `<svg viewBox="0 0 24 24" fill="none" width="14" height="14"><path d="M6 15l6-6 6 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function iconDown() {
  return `<svg viewBox="0 0 24 24" fill="none" width="14" height="14"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function backRow(label, href) {
  return `<div class="back-row">
    <a href="#${href}" aria-label="Torna a ${esc(label)}">${iconBack()}</a>
    <span style="font-size:13px;color:var(--ink-soft);font-weight:600">${esc(label)}</span>
  </div>`;
}

function viewTabbar(active) {
  const tabs = [
    { id: 'home', href: '/home', label: 'Home', icon: `<path d="M4 11.5L12 4l8 7.5M6 10v9h12v-9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` },
    { id: 'add', href: '/add', label: 'Aggiungi', icon: `<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/>` },
    { id: 'settings', href: '/settings', label: 'Impostazioni', icon: `<circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2" fill="none"/><path d="M19.4 13a7.97 7.97 0 000-2l2-1.5-2-3.4-2.4 1a8 8 0 00-1.7-1L15 3h-6l-.3 2.6a8 8 0 00-1.7 1l-2.4-1-2 3.4L4.6 11a7.97 7.97 0 000 2l-2 1.5 2 3.4 2.4-1a8 8 0 001.7 1L9 21h6l.3-2.6a8 8 0 001.7-1l2.4 1 2-3.4-2-1.5z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" fill="none"/>` },
  ];
  return `<nav class="tabbar">
    ${tabs.map(t => `<a href="#${t.href}" class="${active === t.id ? 'active' : ''}">
      <svg viewBox="0 0 24 24" width="22" height="22">${t.icon}</svg>
      <span>${t.label}</span>
    </a>`).join('')}
  </nav>`;
}

/* ---------------------------- Vista: Home ---------------------------- */

function viewHome() {
  const allWords = STATE.words;
  const totalDue = dueCount(allWords);
  const totalNew = newCount(allWords);

  const streak = currentStreak();
  const goal = STATE.settings.dailyGoal || DEFAULT_DAILY_GOAL;
  const done = todayAnswerCount();
  const goalPct = Math.min(100, Math.round((done / goal) * 100));
  const streakBar = `
    <div class="streak-row">
      <div class="streak-flame ${streak > 0 ? 'lit' : ''}">${streak > 0 ? '\u{1F525}' : '\u{1F9CA}'}<span>${streak} ${streak === 1 ? 'giorno' : 'giorni'}</span></div>
      <div class="streak-goal">
        <div class="streak-goal-label">Oggi: ${done}/${goal} risposte</div>
        <div class="progress-track"><div class="progress-fill" style="width:${goalPct}%;background:var(--gold)"></div></div>
      </div>
    </div>
  `;

  const hero = totalDue > 0 ? `
    <div class="hero">
      <div class="hero-num">${totalDue}</div>
      <div class="hero-label">parol${totalDue === 1 ? 'a' : 'e'} da ripassare oggi</div>
      <button class="btn btn-primary" data-action="start-review-all">Ripassa ora</button>
    </div>
  ` : `
    <div class="hero">
      <div class="hero-empty">${totalNew > 0 ? 'Nessuna parola in scadenza. Ottimo lavoro \u2014 puoi imparare parole nuove qui sotto.' : 'Nessuna parola in scadenza oggi.'}</div>
    </div>
  `;

  const secondary = totalNew > 0 ? `
    <div class="hero-secondary">
      <div>
        <div class="label">Parole nuove da imparare</div>
        <div class="num">${totalNew}</div>
      </div>
      <button class="btn btn-secondary btn-sm" data-action="start-learn-all">Impara nuove</button>
    </div>
  ` : '';

  const courses = STATE.courses.slice().sort((a, b) => a.order - b.order);
  const courseCards = courses.map(c => {
    const words = wordsOfCourse(c.id);
    const total = words.length;
    const mastered = masteredCount(words);
    const due = dueCount(words);
    const pct = total ? Math.round((mastered / total) * 100) : 0;
    return `<a class="course-card accent-${c.color}" href="#/course/${c.id}">
      <div class="chip"></div>
      <div class="body">
        <div class="name">${esc(c.name)}</div>
        <div class="meta">${total} parole \u00b7 ${mastered} consolidate</div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>
      ${due > 0 ? `<div class="badge">${due}</div>` : ''}
    </a>`;
  }).join('');

  return `
    <div class="topbar" style="padding:0 0 6px">
      <div class="wordmark"><span class="mark"></span>Kartei</div>
      <div style="display:flex;gap:4px">
        <a class="icon-btn" href="#/search" aria-label="Cerca parole">${iconSearch()}</a>
        <a class="icon-btn" href="#/settings" aria-label="Impostazioni">${iconGear()}</a>
      </div>
    </div>
    ${streakBar}
    ${hero}
    ${secondary}
    <div class="section-title">I tuoi corsi</div>
    ${courseCards || emptyState('Nessun corso ancora', 'Crea il tuo primo corso per iniziare a imparare.', '/add/course', 'Crea un corso')}
  `;
}

function emptyState(title, sub, href, cta) {
  return `<div class="empty">
    <div class="big">\u{1F4C7}</div>
    <div style="font-weight:800;color:var(--ink);font-size:16px">${esc(title)}</div>
    <p>${esc(sub)}</p>
    ${href ? `<a href="#${href}" class="btn btn-primary" style="display:inline-flex;width:auto;padding-left:22px;padding-right:22px">${esc(cta)}</a>` : ''}
  </div>`;
}

/* ---------------------------- Vista: Corso ---------------------------- */

function viewCourse(courseId) {
  const c = getCourse(courseId);
  if (!c) return emptyState('Corso non trovato', 'Torna alla home.', '/home', 'Home');
  const levels = c.levels.slice().sort((a, b) => a.order - b.order);

  const rows = levels.map((l, i) => {
    const words = wordsOfLevel(l.id);
    const due = dueCount(words);
    const nw = newCount(words);
    const mastered = masteredCount(words);
    return `<div class="level-row-wrap">
      <a class="level-row" href="#/level/${l.id}">
        <div class="num" style="--accent:var(--${colorVar(c.color)})">${levelNum(l)}</div>
        <div class="body">
          <div class="name">${esc(l.name)}</div>
          <div class="meta">${words.length} parole \u00b7 ${mastered} consolidate${due ? ` \u00b7 ${due} da ripassare` : ''}${nw ? ` \u00b7 ${nw} nuove` : ''}</div>
        </div>
        <div class="chev">${iconChevron()}</div>
      </a>
      <div class="manage-actions">
        <button class="icon-btn" data-action="level-up" data-level-id="${l.id}" aria-label="Sposta su" ${i === 0 ? 'disabled' : ''}>${iconUp()}</button>
        <button class="icon-btn" data-action="level-down" data-level-id="${l.id}" aria-label="Sposta gi\u00f9" ${i === levels.length - 1 ? 'disabled' : ''}>${iconDown()}</button>
        <button class="icon-btn" data-action="level-delete" data-level-id="${l.id}" aria-label="Elimina livello ${esc(l.name)}" style="color:var(--bad)">${iconTrash()}</button>
      </div>
    </div>`;
  }).join('');

  const words = wordsOfCourse(c.id);
  const totalDue = dueCount(words);

  return `
    ${backRow('Home', '/home')}
    <div class="page-title">${esc(c.name)}</div>
    <div class="page-sub">${words.length} parole in ${levels.length} livelli</div>
    ${totalDue > 0 ? `<button class="btn btn-primary" style="margin-bottom:18px" data-action="start-review" data-scope-type="course" data-scope-id="${c.id}">Ripassa le ${totalDue} dovute</button>` : ''}
    <div class="section-title">Livelli</div>
    ${rows}
    <div class="list-actions">
      <a class="btn btn-secondary" href="#/add/level/${c.id}">+ Nuovo livello</a>
    </div>
    <button class="settings-item danger" style="margin-top:18px" data-action="course-delete" data-course-id="${c.id}">Elimina corso
      <span class="sub">Cancella \u201c${esc(c.name)}\u201d e tutte le sue ${words.length} parole</span>
    </button>
  `;
}

function colorVar(color) {
  const map = { blue: 'blue', red: 'red', gold: 'gold', teal: 'teal', violet: 'violet', green: 'green', pink: 'pink', orange: 'orange', sky: 'sky' };
  return map[color] || 'navy';
}

// Numero mostrato nel riquadro del livello: quello scritto nel nome (come nel file Excel).
function levelNum(l) {
  const m = /\d+/.exec(l.name || '');
  return m ? m[0] : l.order;
}

/* ---------------------------- Vista: Livello ---------------------------- */

function viewLevel(levelId) {
  const found = getLevel(levelId);
  if (!found) return emptyState('Livello non trovato', 'Torna alla home.', '/home', 'Home');
  const { level: l, course: c } = found;
  const words = wordsOfLevel(l.id); // ordine originale del file Excel (nessun riordino alfabetico)
  const due = dueCount(words);
  const nw = newCount(words);

  const sortedLevels = c.levels.slice().sort((a, b) => a.order - b.order);
  const idx = sortedLevels.findIndex(lv => lv.id === l.id);
  const prevLevel = idx > 0 ? sortedLevels[idx - 1] : null;
  const nextLevel = idx < sortedLevels.length - 1 ? sortedLevels[idx + 1] : null;

  // Distribuzione per stage (visualizzazione "schedario Leitner"), unica per parola
  const labels = ['Nuove', 'Scatola 1', 'Scatola 2', 'Scatola 3'];
  const buckets = [0, 0, 0, 0];
  words.forEach(w => {
    const b = stageBucket(w.progress.stage);
    if (b === 'none') buckets[0]++; else if (b === 'low') buckets[1]++; else if (b === 'mid') buckets[2]++; else buckets[3]++;
  });
  const maxB = Math.max(...buckets, 1);
  const leitner = `<div class="leitner accent-${c.color}">
    <div class="leitner-legend">${labels.map(l => `<span>${l}</span>`).join('')}</div>
    <div class="leitner-row">
      <div class="leitner-bars">
        ${buckets.map((v, i) => `<div class="leitner-col">
          <div class="leitner-bar" style="height:${Math.max(4, (v / maxB) * 44)}px; ${i === 0 ? 'background:var(--line)' : ''}"></div>
          <div class="leitner-label">${v}</div>
        </div>`).join('')}
      </div>
    </div>
  </div>`;

  const wordRows = words.map((w, wi) => `
    <div class="word-row" data-word-id="${w.id}">
      <span class="stage-dot" data-lvl="${stageBucket(w.progress.stage)}"></span>
      <div class="word-row-main">
        ${isClozeCourse(c)
          ? `<div class="word-row-line"><span class="de cloze-line">${clozeHtml(w.it, firstAlternative(w.en))}</span>${speakBtn(w, 'speak-sm')}</div>`
          : wordLangLines(w)}
        ${isClozeCourse(c) ? '' : `<div class="it">${esc(w.it)}</div>`}
        ${noteHtml(w, 'word-row-note')}
      </div>
      <div class="word-move">
        <button class="icon-btn" data-action="word-up" data-word-id="${w.id}" aria-label="Sposta su" ${wi === 0 ? 'disabled' : ''}>${iconUp()}</button>
        <button class="icon-btn" data-action="word-down" data-word-id="${w.id}" aria-label="Sposta giù" ${wi === words.length - 1 ? 'disabled' : ''}>${iconDown()}</button>
      </div>
      <a class="icon-btn" style="width:26px;height:26px" href="#/edit/word/${w.id}" aria-label="Modifica parola ${esc(w.de || w.en)}">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 000-3L18 6a2.1 2.1 0 00-3 0L4.5 16.5V20z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
      </a>
    </div>
  `).join('');

  return `
    ${backRow(c.name, '/course/' + c.id)}
    <div class="page-title">${esc(l.name)}</div>
    <div class="page-sub">${words.length} parole \u00b7 ${courseRuleText(c)}</div>
    ${leitner}
    <div class="btn-row" style="margin-bottom:22px">
      <button class="btn btn-primary" data-action="start-learn" data-scope-type="level" data-scope-id="${l.id}" ${nw === 0 ? 'disabled' : ''}>Impara nuove (${nw})</button>
      <button class="btn btn-secondary" data-action="start-review" data-scope-type="level" data-scope-id="${l.id}" ${due === 0 ? 'disabled' : ''}>Ripassa (${due})</button>
    </div>
    <div class="section-title">Parole</div>
    <div class="card" style="padding:6px 10px">
      ${wordRows || '<div class="empty" style="padding:20px"><p>Nessuna parola in questo livello.</p></div>'}
    </div>
    <div class="list-actions">
      <a class="btn btn-secondary" href="#/add/word/${l.id}">+ Aggiungi parola</a>
      <a class="btn btn-secondary" href="#/import/${l.id}">Importa in blocco</a>
    </div>
    <div class="level-nav">
      ${prevLevel
        ? `<a class="level-nav-btn" href="#/level/${prevLevel.id}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${esc(prevLevel.name)}</span></a>`
        : `<span class="level-nav-btn disabled"></span>`}
      ${nextLevel
        ? `<a class="level-nav-btn" href="#/level/${nextLevel.id}"><span>${esc(nextLevel.name)}</span><svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M9 18l6-6-6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`
        : `<span class="level-nav-btn disabled"></span>`}
    </div>
  `;
}

/* ---------------------------- Vista: Aggiungi (menu) ---------------------------- */

function viewAddMenu() {
  return `
    <div class="page-title">Aggiungi</div>
    <div class="page-sub">Crea nuovi corsi, livelli o parole</div>
    <a class="settings-item" href="#/add/course">Nuovo corso
      <span class="sub">Un nuovo blocco indipendente, come un tab nel tuo Excel</span>
    </a>
    ${STATE.courses.length ? STATE.courses.map(c => `
      <a class="settings-item" href="#/add/level/${c.id}">Nuovo livello in \u201c${esc(c.name)}\u201d
        <span class="sub">Aggiungi un nuovo blocco di parole a questo corso</span>
      </a>
    `).join('') : ''}
    ${STATE.courses.length ? `
      <a class="settings-item" href="#/import">Importa parole in blocco
        <span class="sub">Incolla un elenco di parole (tedesco;italiano) in un livello esistente o nuovo</span>
      </a>
    ` : ''}
  `;
}

function viewCourseForm() {
  const colors = ['blue', 'red', 'gold', 'teal', 'violet', 'green', 'pink', 'orange', 'sky'];
  return `
    ${backRow('Aggiungi', '/add')}
    <div class="page-title">Nuovo corso</div>
    <form id="courseForm">
      <div class="card">
        <label class="field-label" for="cname">Nome del corso</label>
        <input type="text" id="cname" placeholder="Es. Francese \u2014 Base" required>
        <label class="field-label">Colore</label>
        <div class="color-picker">
          ${colors.map((c, i) => `<div class="color-swatch accent-${c} ${i === 0 ? 'selected' : ''}" style="background:var(--${c})" data-color="${c}"></div>`).join('')}
        </div>
        <input type="hidden" id="ccolor" value="blue">
        <label class="field-label" for="ctype">Tipo di corso</label>
        <select id="ctype">
          <option value="de-en">Tedesco + inglese</option>
          <option value="en">Solo inglese</option>
          <option value="cloze">Grammatica inglese (completa la frase)</option>
        </select>
      </div>
      <button class="btn btn-primary" type="submit">Crea corso</button>
    </form>
  `;
}

function viewLevelForm(courseId) {
  const c = getCourse(courseId);
  if (!c) return emptyState('Corso non trovato', '', '/home', 'Home');
  const nextOrder = (c.levels.reduce((m, l) => Math.max(m, l.order), 0) || 0) + 1;
  return `
    ${backRow(c.name, '/course/' + c.id)}
    <div class="page-title">Nuovo livello</div>
    <form id="levelForm" data-course-id="${c.id}">
      <div class="card">
        <label class="field-label" for="lname">Nome del livello</label>
        <input type="text" id="lname" value="Livello ${nextOrder}" required>
      </div>
      <button class="btn btn-primary" type="submit">Crea livello</button>
    </form>
  `;
}

function viewWordForm(levelIdForNew, wordIdForEdit) {
  const isEdit = !!wordIdForEdit;
  const word = isEdit ? STATE.words.find(w => w.id === wordIdForEdit) : null;
  const levelId = isEdit ? word.levelId : levelIdForNew;
  const found = getLevel(levelId);
  if (!found) return emptyState('Livello non trovato', '', '/home', 'Home');
  const { level: l, course: c } = found;
  const levelWords = wordsOfLevel(l.id);
  const totalPos = levelWords.length + (isEdit ? 0 : 1);
  const currentPos = isEdit ? levelWords.findIndex(w => w.id === word.id) + 1 : totalPos;

  return `
    ${backRow(l.name, '/level/' + l.id)}
    <div class="page-title">${isEdit ? 'Modifica parola' : 'Nuova parola'}</div>
    <div class="page-sub">${esc(c.name)} \u2014 ${esc(l.name)}</div>
    <form id="wordForm" data-level-id="${l.id}" ${isEdit ? `data-word-id="${word.id}"` : ''} ${isEnOnlyCourse(c) ? 'data-en-only="1"' : ''} ${requiredLangForCourse(c) === 'en' ? 'data-en-first="1"' : ''}>
      <div class="card">
        ${isEnOnlyCourse(c) ? '' : requiredLangForCourse(c) === 'en'
          ? `<label class="field-label" for="wen">Inglese</label>
        <input type="text" id="wen" value="${esc(isEdit && word.en ? word.en : '')}" required>
        <label class="field-label" for="wde">Tedesco <span style="font-weight:500;color:var(--ink-faint)">(lascia vuoto se non lo sai ancora)</span></label>
        <input type="text" id="wde" value="${esc(isEdit && word.de ? word.de : '')}">`
          : `<label class="field-label" for="wde">Tedesco</label>
        <input type="text" id="wde" value="${esc(isEdit ? word.de : '')}" required>`}
        <label class="field-label" for="wit">${isClozeCourse(c) ? 'Frase da completare <span style="font-weight:500;color:var(--ink-faint)">(usa ___ per lo spazio, suggerimento tra parentesi)</span>' : 'Italiano'}</label>
        <input type="text" id="wit" value="${esc(isEdit ? word.it : '')}" required>
        ${requiredLangForCourse(c) === 'en' && !isEnOnlyCourse(c) ? ''
          : isEnOnlyCourse(c)
          ? `<label class="field-label" for="wen">${isClozeCourse(c) ? 'Risposta' : 'Inglese'}</label>
        <input type="text" id="wen" value="${esc(isEdit && word.en ? word.en : '')}" required>`
          : `<label class="field-label" for="wen">Inglese <span style="font-weight:500;color:var(--ink-faint)">(lascia vuoto se non lo sai ancora)</span></label>
        <input type="text" id="wen" value="${esc(isEdit && word.en ? word.en : '')}">`}
        <label class="field-label" for="wnote">Nota <span style="font-weight:500;color:var(--ink-faint)">(facoltativa: pronuncia, regola, esempio)</span></label>
        <input type="text" id="wnote" value="${esc(isEdit && word.note ? word.note : '')}">
        <label class="field-label" for="wpos">Posizione nel livello <span style="font-weight:500;color:var(--ink-faint)">(1 = in cima, ${totalPos} = in fondo)</span></label>
        <input type="number" id="wpos" min="1" max="${totalPos}" value="${currentPos}" inputmode="numeric">
      </div>
      <button class="btn btn-primary" type="submit">${isEdit ? 'Salva modifiche' : 'Aggiungi parola'}</button>
      ${isEdit ? `<button type="button" class="btn btn-danger" style="margin-top:10px" data-action="delete-word" data-word-id="${word.id}">Elimina parola</button>` : ''}
    </form>
  `;
}
