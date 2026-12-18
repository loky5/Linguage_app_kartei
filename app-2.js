// Kartei — seconda parte del codice (continua da app.js).
/* ---------------------------- Vista: Importa in blocco ---------------------------- */

function viewImport(levelId) {
  const found = levelId ? getLevel(levelId) : null;
  const courseOptions = STATE.courses.map(c => `<option value="${c.id}" ${found && found.course.id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const levelsForFirstCourse = (found ? found.course : STATE.courses[0]);
  const levelOptions = levelsForFirstCourse ? levelsForFirstCourse.levels.map(l => `<option value="${l.id}" ${found && found.level.id === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('') : '';

  return `
    ${backRow('Indietro', found ? '/level/' + found.level.id : '/add')}
    <div class="page-title">Importa parole</div>
    <div class="page-sub">Una parola per riga: <code>tedesco;italiano</code> oppure <code>tedesco;italiano;inglese</code>. Nei corsi solo inglese: <code>inglese;italiano</code></div>
    <form id="importForm">
      <div class="card">
        <label class="field-label" for="impCourse">Corso</label>
        <select id="impCourse">${courseOptions}</select>
        <label class="field-label" for="impLevel">Livello</label>
        <select id="impLevel">${levelOptions}</select>
        <label class="field-label" for="impText">Parole</label>
        <textarea id="impText" placeholder="die Prüfung;esame&#10;der Termin;appuntamento, scadenza"></textarea>
      </div>
      <button class="btn btn-primary" type="submit">Importa</button>
    </form>
  `;
}

/* ---------------------------- Vista: Cerca ---------------------------- */

function searchResultsHtml(query) {
  const q = query.trim().toLowerCase();
  if (!q) return `<div class="empty" style="padding:30px 20px"><p>Digita per cercare tra le ${STATE.words.length} parole (tedesco, italiano o inglese).</p></div>`;
  const matches = STATE.words.filter(w =>
    (w.de && w.de.toLowerCase().includes(q)) ||
    (w.it && w.it.toLowerCase().includes(q)) ||
    (w.en && w.en.toLowerCase().includes(q))
  ).slice(0, 100);
  if (matches.length === 0) return `<div class="empty" style="padding:30px 20px"><p>Nessuna parola trovata per “${esc(query)}”.</p></div>`;
  return matches.map(w => {
    const found = getLevel(w.levelId);
    const ctx = found ? `${esc(found.course.name)} · ${esc(found.level.name)}` : '';
    return `<a class="word-row search-result" href="#/edit/word/${w.id}">
      <span class="stage-dot" data-lvl="${stageBucket(w.progress.stage)}"></span>
      <div class="word-row-main">
        ${hasLang(w, 'de')
          ? `<div class="word-row-line"><span class="de">${esc(w.de)}</span></div>
        ${hasLang(w, 'en') ? `<div class="word-row-line"><span class="en">${esc(w.en)}</span>${speakBtn(w, 'speak-sm')}</div>` : ''}`
          : `<div class="word-row-line"><span class="de">${esc(w.en)}</span>${speakBtn(w, 'speak-sm')}</div>`}
        <div class="it">${esc(w.it)}</div>
        ${ctx ? `<div class="search-ctx">${ctx}</div>` : ''}
      </div>
    </a>`;
  }).join('');
}

function viewSearch() {
  return `
    ${backRow('Home', '/home')}
    <div class="page-title">Cerca</div>
    <div class="page-sub">Trova una parola tra i tuoi corsi, in qualunque lingua</div>
    <input type="text" id="searchInput" class="type-input" style="text-align:left" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Cerca in tedesco, italiano o inglese…">
    <div class="card" style="padding:6px 10px;margin-top:16px" id="searchResults">
      ${searchResultsHtml('')}
    </div>
  `;
}

/* ---------------------------- Vista: Gestisci corsi ---------------------------- */

function viewManageCourses() {
  const courses = STATE.courses.slice().sort((a, b) => a.order - b.order);
  const rows = courses.map((c, i) => {
    const words = wordsOfCourse(c.id);
    return `<div class="manage-row">
      <div class="chip accent-${c.color}" style="background:var(--accent)"></div>
      <div class="body">
        <div class="name">${esc(c.name)}</div>
        <div class="meta">${words.length} parole · ${c.levels.length} livelli</div>
      </div>
      <div class="manage-actions">
        <button class="icon-btn" data-action="course-up" data-course-id="${c.id}" aria-label="Sposta su" ${i === 0 ? 'disabled' : ''}>${iconUp()}</button>
        <button class="icon-btn" data-action="course-down" data-course-id="${c.id}" aria-label="Sposta giù" ${i === courses.length - 1 ? 'disabled' : ''}>${iconDown()}</button>
        <button class="icon-btn" data-action="course-delete" data-course-id="${c.id}" aria-label="Elimina corso ${esc(c.name)}" style="color:var(--bad)">${iconTrash()}</button>
      </div>
    </div>`;
  }).join('');

  return `
    ${backRow('Impostazioni', '/settings')}
    <div class="page-title">Gestisci corsi</div>
    <div class="page-sub">Riordina o elimina i tuoi corsi</div>
    ${rows || emptyState('Nessun corso', 'Crea il tuo primo corso.', '/add/course', 'Crea un corso')}
  `;
}

/* ---------------------------- Vista: Sessione (pratica) ---------------------------- */

function buildScopeWords(scopeType, scopeId) {
  if (scopeType === 'all') return STATE.words;
  if (scopeType === 'course') return wordsOfCourse(scopeId);
  if (scopeType === 'level') return wordsOfLevel(scopeId);
  return [];
}

function buildItemQueue(chosen) {
  const queue = [];
  chosen.forEach(w => langsForWord(w).forEach(l => queue.push({ wordId: w.id, lang: l })));
  return queue;
}
// "Impara nuove" segue l'ordine originale del livello (come nel file Excel),
// non un ordine casuale, così le parole si imparano in sequenza.
function buildLearnQueue(scopeWords) {
  return buildItemQueue(scopeWords.filter(isNew).slice(0, NEW_BATCH_SIZE));
}
// Il ripasso pesca invece a caso tra le parole dovute, per non rivedere sempre le stesse.
function buildReviewQueue(scopeWords) {
  return buildItemQueue(sample(scopeWords.filter(isDue), REVIEW_BATCH_SIZE));
}

function viewSessionStart(mode, scopeType, scopeId) {
  const scopeWords = buildScopeWords(scopeType, scopeId === '_' ? null : scopeId);
  const queue = mode === 'learn' ? buildLearnQueue(scopeWords) : buildReviewQueue(scopeWords);

  if (queue.length === 0) {
    return `
      ${emptyState('Niente da fare qui', mode === 'learn' ? 'Non ci sono parole nuove da imparare in questo momento.' : 'Non ci sono parole da ripassare in questo momento.', '/home', 'Torna alla home')}
    `;
  }

  SESSION = {
    mode, // 'learn' | 'review'
    scopeType, scopeId,
    queue,
    pos: 0,
    correct: 0,
    wrong: 0,
    total: queue.length,
    pool: scopeWords, // per generare distrattori
    stepState: null,
    lastPresentedWordId: null,
  };

  return renderSessionStep();
}

function currentSessionItem() {
  const entry = SESSION.queue[SESSION.pos];
  return { word: STATE.words.find(w => w.id === entry.wordId), lang: entry.lang };
}

// Significati separati da ";" o ",": un distrattore non deve condividerne nessuno con la
// risposta giusta (es. "fare" e "fare; creare" sarebbero entrambi corretti).
function meaningsOf(s) { return String(s || '').toLowerCase().split(/[;,]/).map(t => t.trim()).filter(Boolean); }

function distractorsFor(word, field, count) {
  const correct = new Set(meaningsOf(word[field]));
  const ok = w => w.id !== word.id && w[field] && w[field] !== word[field] && !meaningsOf(w[field]).some(t => correct.has(t));
  let pool;
  if (isClozeWord(word)) {
    // grammatica: distrattori dallo stesso livello (stesso argomento), poi dallo stesso corso
    pool = wordsOfLevel(word.levelId).filter(ok);
    if (pool.length < count) pool = wordsOfCourse(word.courseId).filter(ok);
  } else {
    pool = SESSION.pool.filter(ok);
  }
  if (pool.length < count) pool = STATE.words.filter(ok);
  const chosen = sample(pool, count);
  const seen = new Set([word[field]]);
  const result = [];
  for (const w of chosen) {
    if (!seen.has(w[field])) { seen.add(w[field]); result.push(w[field]); }
  }
  return result;
}

function renderSessionProgress() {
  const pct = Math.round((SESSION.pos / SESSION.total) * 100);
  return `<div class="session-top">
    <a class="icon-btn" href="#/home" aria-label="Esci dalla sessione" onclick="return confirm('Uscire dalla sessione? I progressi fatti finora restano salvati.')">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
    </a>
    <div class="session-progress"><div class="session-progress-fill" style="width:${pct}%"></div></div>
    <div style="font-size:12px;font-weight:700;color:var(--ink-soft)">${SESSION.pos}/${SESSION.total}</div>
  </div>`;
}

function langBadge(lang, word) {
  const opt = word && isOptionalLang(word, lang);
  return `<span class="lang-badge lang-badge-${lang}">${langLabelShort(lang)}</span>${opt ? '<span class="opt-badge">facoltativo</span>' : ''}`;
}

function renderLearnPresentation(word, accentColor) {
  if (isClozeWord(word)) {
    return `
    ${renderSessionProgress()}
    <div class="quiz-kicker">Nuova regola</div>
    <div class="learn-card accent-${accentColor}">
      <div class="learn-cloze">${clozeHtml(word.it, firstAlternative(word.en))}</div>
      <div class="learn-speak-row">${speakBtn(word)}</div>
      ${noteHtml(word, 'learn-note')}
    </div>
    <button class="btn btn-primary" data-action="learn-continue">Ho capito, testami</button>
  `;
  }
  return `
    ${renderSessionProgress()}
    <div class="quiz-kicker">Nuova parola</div>
    <div class="learn-card accent-${accentColor}">
      ${hasLang(word, 'de')
        ? `<div class="learn-de">${esc(word.de)}</div>
      ${hasLang(word, 'en') ? `<div class="learn-en-big">${esc(word.en)}${speakBtn(word)}</div>` : ''}`
        : `<div class="learn-de">${esc(word.en)}${speakBtn(word)}</div>`}
      <div class="learn-div"></div>
      <div class="learn-it">${esc(word.it)}</div>
      ${noteHtml(word, 'learn-note')}
    </div>
    <button class="btn btn-primary" data-action="learn-continue">Ho capito, testami</button>
  `;
}

function renderSessionStep() {
  if (SESSION.pos >= SESSION.total) return renderSessionSummary();
  const { word, lang } = currentSessionItem();
  const found = getLevel(word.levelId);
  const accentColor = found ? found.course.color : 'blue';

  if (SESSION.mode === 'learn' && SESSION.stepState === null && SESSION.lastPresentedWordId !== word.id) {
    SESSION.stepState = 'present';
    SESSION.lastPresentedWordId = word.id;
    return renderLearnPresentation(word, accentColor);
  }

  // scelta tipo di esercizio: multiple choice o scrittura, alternati
  if (!SESSION.stepState || SESSION.stepState === 'present' || SESSION.stepState === 'present-done') {
    const exerciseType = SESSION.mode === 'learn' ? 'choice' : (Math.random() < 0.5 ? 'choice' : 'typing');
    SESSION.stepState = exerciseType;
  }

  if (SESSION.stepState === 'choice') {
    return renderChoiceExercise(word, lang, accentColor);
  } else {
    return renderTypingExercise(word, lang, accentColor);
  }
}

function renderChoiceExercise(word, lang, accentColor) {
  const cloze = isClozeWord(word);
  const reverse = !cloze && SESSION.mode === 'review' && Math.random() < 0.3;
  const promptField = cloze ? 'it' : (reverse ? 'it' : lang);
  const answerField = cloze ? 'en' : (reverse ? lang : 'it');
  if (!SESSION.exercise || SESSION.exercise.wordId !== word.id || SESSION.exercise.lang !== lang || SESSION.exercise.kind !== 'choice') {
    const distractors = distractorsFor(word, answerField, CHOICES_COUNT - 1);
    const options = shuffle([word[answerField], ...distractors]);
    SESSION.exercise = { kind: 'choice', wordId: word.id, lang, promptField, answerField, options, answered: false };
  }
  const ex = SESSION.exercise;
  const kicker = cloze ? 'Completa la frase' : (ex.promptField === 'it' ? `Come si dice in ${langLabel(lang)}?` : 'Cosa significa?');
  const promptHtml = cloze
    ? `<div class="prompt-sub prompt-cloze">${clozeHtml(word.it)}</div>`
    : `<div class="prompt-word">${esc(word[ex.promptField])}${ex.promptField === 'en' ? speakBtn(word) : ''}</div>`;
  return `
    ${renderSessionProgress()}
    <div class="quiz-kicker-row"><span class="quiz-kicker">${kicker}</span>${langBadge(lang, word)}</div>
    <div class="prompt-card accent-${accentColor}">
      ${promptHtml}
    </div>
    <div class="choice-grid" id="choiceGrid">
      ${ex.options.map((opt, i) => `<button class="choice-btn" data-idx="${i}" data-action="answer-choice">${esc(opt)}</button>`).join('')}
    </div>
    <div id="choiceFeedback"></div>
  `;
}

function renderTypingExercise(word, lang, accentColor) {
  const cloze = isClozeWord(word);
  const reverse = !cloze && SESSION.mode === 'review' && Math.random() < 0.3;
  if (!SESSION.exercise || SESSION.exercise.wordId !== word.id || SESSION.exercise.lang !== lang || SESSION.exercise.kind !== 'typing') {
    const promptField = reverse ? lang : 'it';
    const answerField = reverse ? 'it' : lang;
    SESSION.exercise = { kind: 'typing', wordId: word.id, lang, promptField, answerField, answered: false };
  }
  const ex = SESSION.exercise;
  const kicker = cloze ? 'Completa la frase' : (ex.answerField === 'it' ? 'Scrivi in italiano' : `Scrivi in ${langLabel(lang)}`);
  const promptHtml = cloze
    ? `<div class="prompt-sub prompt-cloze">${clozeHtml(word.it)}</div>`
    : `<div class="prompt-sub">${esc(word[ex.promptField])}${ex.promptField === 'en' ? speakBtn(word) : ''}</div>`;
  return `
    ${renderSessionProgress()}
    <div class="quiz-kicker-row"><span class="quiz-kicker">${kicker}</span>${langBadge(lang, word)}</div>
    <div class="prompt-card accent-${accentColor}">
      ${promptHtml}
    </div>
    <form id="typingForm">
      <input type="text" id="typingInput" class="type-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="\u2026">
      <button class="btn btn-primary" type="submit" style="margin-top:14px">Controlla</button>
    </form>
    <div id="typingFeedback"></div>
  `;
}

function afterAnswer(correct, word, lang) {
  if (!SESSION.pendingResults) SESSION.pendingResults = {};
  if (!SESSION.pendingResults[word.id]) SESSION.pendingResults[word.id] = [];
  SESSION.pendingResults[word.id].push({ lang, correct });
  if (correct) SESSION.correct++; else SESSION.wrong++;
  recordActivityToday();
}

// Quando una parola ha esaurito le sue lingue in coda, la scatola avanza se
// tutte le risposte nelle lingue OBBLIGATORIE del corso erano corrette
// (la lingua facoltativa si esercita ma non blocca la parola).
function finalizeWordIfDone(word) {
  const nextEntry = SESSION.queue[SESSION.pos + 1];
  const stillPending = nextEntry && nextEntry.wordId === word.id;
  if (stillPending) return;
  const results = SESSION.pendingResults[word.id] || [];
  const req = requiredLangsForWord(word);
  const counted = results.filter(r => req.includes(r.lang));
  const used = counted.length ? counted : results;
  const combined = used.length > 0 && used.every(r => r.correct);
  recordAnswer(word, combined);
  delete SESSION.pendingResults[word.id];
  saveState();
}

function goNextStep(delay, word) {
  const session = SESSION;
  setTimeout(() => {
    // se nel frattempo si è usciti dalla sessione (o ne è iniziata un'altra) non fare nulla
    if (SESSION !== session || !session || !session.pendingResults) return;
    finalizeWordIfDone(word);
    if (currentRoute()[0] !== 'session') return; // uscito dalla sessione: la risposta è salvata, niente da disegnare
    SESSION.pos++;
    SESSION.stepState = null;
    SESSION.exercise = null;
    document.getElementById('app').querySelector('.screen').innerHTML = renderSessionStep();
    attachHandlers(currentRoute());
  }, delay);
}

function renderSessionSummary() {
  const accuracy = SESSION.total ? Math.round((SESSION.correct / (SESSION.correct + SESSION.wrong || 1)) * 100) : 0;
  const uniqueWords = new Set(SESSION.queue.map(it => it.wordId)).size;
  const summary = `
    <div class="quiz-kicker">${SESSION.mode === 'learn' ? 'Parole imparate' : 'Ripasso completato'}</div>
    <div class="card" style="text-align:center;padding:28px 16px">
      <div style="font-size:40px">${accuracy >= 80 ? '\u2728' : accuracy >= 50 ? '\u{1F44D}' : '\u{1F4AA}'}</div>
      <div style="font-weight:800;font-size:19px;margin-top:6px">Ottimo lavoro!</div>
    </div>
    <div class="card">
      <div class="summary-stat"><span class="label">Parole in questa sessione</span><span class="val">${uniqueWords}</span></div>
      <div class="summary-stat"><span class="label">Domande totali</span><span class="val">${SESSION.total}</span></div>
      <div class="summary-stat"><span class="label">Risposte corrette</span><span class="val" style="color:var(--good)">${SESSION.correct}</span></div>
      <div class="summary-stat"><span class="label">Risposte sbagliate</span><span class="val" style="color:var(--bad)">${SESSION.wrong}</span></div>
      <div class="summary-stat"><span class="label">Precisione</span><span class="val">${accuracy}%</span></div>
    </div>
    <div class="btn-row">
      <a class="btn btn-secondary" href="#/home">Torna alla home</a>
      ${SESSION.mode === 'learn' ? `<button class="btn btn-primary" data-action="learn-more" data-scope-type="${SESSION.scopeType}" data-scope-id="${SESSION.scopeId}">Impara altre 10</button>` : ''}
    </div>
  `;
  SESSION.done = true;
  return summary;
}

/* ---------------------------- Vista: Impostazioni ---------------------------- */

function viewSettings() {
  const totalWords = STATE.words.length;
  const totalCourses = STATE.courses.length;
  const mastered = masteredCount(STATE.words);
  const created = new Date(STATE.meta.createdAt).toLocaleDateString('it-IT');

  return `
    <div class="page-title">Impostazioni</div>
    <div class="card">
      <div class="kv"><span class="k">Corsi</span><span class="v">${totalCourses}</span></div>
      <div class="kv"><span class="k">Parole totali</span><span class="v">${totalWords}</span></div>
      <div class="kv"><span class="k">Parole consolidate</span><span class="v">${mastered}</span></div>
      <div class="kv"><span class="k">In uso dal</span><span class="v">${created}</span></div>
    </div>

    <div class="section-title">Aspetto</div>
    <div class="card">
      <label class="field-label" for="themeSelect">Tema</label>
      <select id="themeSelect">
        <option value="auto" ${STATE.settings.theme === 'auto' ? 'selected' : ''}>Automatico (di sistema)</option>
        <option value="light" ${STATE.settings.theme === 'light' ? 'selected' : ''}>Chiaro</option>
        <option value="dark" ${STATE.settings.theme === 'dark' ? 'selected' : ''}>Scuro</option>
      </select>
    </div>

    <div class="section-title">Obiettivo giornaliero</div>
    <div class="card">
      <label class="field-label" for="goalInput">Risposte al giorno per tenere viva la serie</label>
      <input type="number" id="goalInput" min="1" max="500" value="${STATE.settings.dailyGoal || DEFAULT_DAILY_GOAL}">
    </div>

    <div class="section-title">Lingue nelle sessioni</div>
    <div class="card">
      <label class="toggle-row"><input type="checkbox" id="askOptionalToggle" ${STATE.settings.askOptional !== false ? 'checked' : ''}>
        <span>Chiedi anche la lingua facoltativa</span></label>
      <div class="page-sub" style="margin-top:8px">Corsi di tedesco: conta il tedesco, l'inglese è facoltativo. Corsi di inglese: conta l'inglese, il tedesco è facoltativo. Preposizioni: contano entrambe. La lingua facoltativa si esercita ma un errore non blocca la parola.</div>
    </div>

    <div class="section-title">Pronuncia inglese</div>
    <div class="card">
      ${SPEECH_OK ? `
      <label class="toggle-row"><input type="checkbox" id="autoSpeakToggle" ${STATE.settings.autoSpeak ? 'checked' : ''}>
        <span>Leggi ad alta voce l'inglese dopo ogni risposta</span></label>
      <div class="page-sub" style="margin:8px 0 10px">Il pulsante ${iconSpeaker()} accanto alle parole inglesi funziona sempre. Se non senti nulla, controlla che l'iPhone non sia in modalità silenziosa.</div>
      <button type="button" class="btn" id="testVoiceBtn">Prova la voce</button>`
      : `<div class="page-sub">La sintesi vocale non è disponibile su questo dispositivo.</div>`}
    </div>

    <div class="section-title">Corsi</div>
    <a class="settings-item" href="#/manage/courses">Gestisci corsi
      <span class="sub">Riordina o elimina corsi esistenti</span>
    </a>

    <div class="section-title">Backup</div>
    <button class="settings-item" data-action="export-backup">Esporta backup
      <span class="sub">Salva un file con tutti i tuoi corsi e progressi</span>
    </button>
    <button class="settings-item" data-action="import-backup">Importa backup
      <span class="sub">Ripristina da un file esportato in precedenza</span>
    </button>
    <input type="file" id="backupFile" accept="application/json" style="display:none">

    <div class="section-title">Dati</div>
    <button class="settings-item danger" data-action="reset-progress">Reimposta tutti i progressi
      <span class="sub">Riporta ogni parola a \u201cnuova\u201d, mantenendo corsi e parole</span>
    </button>
    <button class="settings-item danger" data-action="reset-all">Ripristina i dati originali
      <span class="sub">Cancella tutto e reimporta i corsi originali del tuo Excel</span>
    </button>
  `;
}

/* ---------------------------- Gestione corsi e livelli ---------------------------- */

// Scambia l'ordine con il vicino (sopra o sotto) in base alla posizione ordinata attuale.
function swapOrder(sortedList, id, dir) {
  const idx = sortedList.findIndex(x => x.id === id);
  const swapIdx = idx + dir;
  if (idx < 0 || swapIdx < 0 || swapIdx >= sortedList.length) return;
  const a = sortedList[idx], b = sortedList[swapIdx];
  const tmp = a.order; a.order = b.order; b.order = tmp;
}

function moveCourse(courseId, dir) {
  const sorted = STATE.courses.slice().sort((a, b) => a.order - b.order);
  swapOrder(sorted, courseId, dir);
  saveState();
  render();
}

// Riordino delle parole dentro un livello: le parole del livello mantengono gli stessi
// "posti" nell'elenco generale, cambia solo l'ordine tra loro.
function moveWordTo(wordId, newIndex) {
  const w = STATE.words.find(x => x.id === wordId);
  if (!w) return;
  const slots = [];
  STATE.words.forEach((x, i) => { if (x.levelId === w.levelId) slots.push(i); });
  const list = slots.map(i => STATE.words[i]).filter(x => x.id !== wordId);
  list.splice(Math.max(0, Math.min(newIndex, list.length)), 0, w);
  slots.forEach((slot, k) => { STATE.words[slot] = list[k]; });
}

function moveWord(wordId, dir) {
  const w = STATE.words.find(x => x.id === wordId);
  if (!w) return;
  const list = wordsOfLevel(w.levelId);
  const target = list.findIndex(x => x.id === wordId) + dir;
  if (target < 0 || target >= list.length) return;
  moveWordTo(wordId, target);
  saveState();
  render();
  // la parola spostata resta in vista, così si può continuare a spostarla
  const row = document.querySelector(`.word-row[data-word-id="${wordId}"]`);
  if (row) {
    row.scrollIntoView({ block: 'center' });
    row.classList.add('just-moved');
    setTimeout(() => row.classList.remove('just-moved'), 900);
  }
}

function moveLevel(levelId, dir) {
  const found = getLevel(levelId);
  if (!found) return;
  const sorted = found.course.levels.slice().sort((a, b) => a.order - b.order);
  swapOrder(sorted, levelId, dir);
  saveState();
  render();
}

function deleteCourse(courseId) {
  const c = getCourse(courseId);
  if (!c) return;
  const words = wordsOfCourse(courseId);
  if (!confirm(`Eliminare il corso “${c.name}” e tutte le sue ${words.length} parole? Questa azione non si può annullare.`)) return;
  STATE.courses = STATE.courses.filter(x => x.id !== courseId);
  STATE.words = STATE.words.filter(w => w.courseId !== courseId);
  saveState();
  toast('Corso eliminato');
  nav('/home');
}

function deleteLevel(levelId) {
  const found = getLevel(levelId);
  if (!found) return;
  const words = wordsOfLevel(levelId);
  if (!confirm(`Eliminare il livello “${found.level.name}” e tutte le sue ${words.length} parole? Questa azione non si può annullare.`)) return;
  found.course.levels = found.course.levels.filter(l => l.id !== levelId);
  STATE.words = STATE.words.filter(w => w.levelId !== levelId);
  saveState();
  toast('Livello eliminato');
  nav('/course/' + found.course.id);
}

/* ---------------------------- Gestione eventi ---------------------------- */

function applyTheme() {
  const t = STATE.settings.theme;
  document.documentElement.setAttribute('data-theme', t === 'auto' ? '' : t);
}

function attachHandlers(parts) {
  applyTheme();
  const app = document.getElementById('app');

  // colore corso (form nuovo corso)
  app.querySelectorAll('.color-swatch').forEach(el => {
    el.addEventListener('click', () => {
      app.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
      el.classList.add('selected');
      document.getElementById('ccolor').value = el.dataset.color;
    });
  });

  const courseForm = document.getElementById('courseForm');
  if (courseForm) courseForm.addEventListener('submit', e => {
    e.preventDefault();
    const name = document.getElementById('cname').value.trim();
    const color = document.getElementById('ccolor').value;
    if (!name) return;
    const typeSel = document.getElementById('ctype');
    const ctype = typeSel ? typeSel.value : 'de-en';
    const c = { id: uid('c'), name, sourceName: name, color, order: STATE.courses.length + 1, levels: [] };
    if (ctype === 'en' || ctype === 'cloze') c.enOnly = true;
    if (ctype === 'cloze') c.cloze = true;
    STATE.courses.push(c);
    saveState();
    toast('Corso creato');
    nav('/course/' + c.id);
  });

  const levelForm = document.getElementById('levelForm');
  if (levelForm) levelForm.addEventListener('submit', e => {
    e.preventDefault();
    const courseId = levelForm.dataset.courseId;
    const c = getCourse(courseId);
    const name = document.getElementById('lname').value.trim();
    if (!name || !c) return;
    const order = (c.levels.reduce((m, l) => Math.max(m, l.order), 0) || 0) + 1;
    const l = { id: uid('l'), name, order };
    c.levels.push(l);
    saveState();
    toast('Livello creato');
    nav('/level/' + l.id);
  });

  const wordForm = document.getElementById('wordForm');
  if (wordForm) wordForm.addEventListener('submit', e => {
    e.preventDefault();
    const enOnly = !!wordForm.dataset.enOnly;
    const de = enOnly ? '' : document.getElementById('wde').value.trim();
    const it = document.getElementById('wit').value.trim();
    const en = document.getElementById('wen').value.trim();
    const noteInput = document.getElementById('wnote');
    const note = noteInput ? noteInput.value.trim() : '';
    if ((!enOnly && !de) || !it || (enOnly && !en)) return;
    const wordId = wordForm.dataset.wordId;
    const posInput = document.getElementById('wpos');
    const wantedPos = posInput ? parseInt(posInput.value, 10) : NaN;
    if (wordId) {
      const w = STATE.words.find(x => x.id === wordId);
      w.de = de; w.it = it; w.en = en || null;
      if (note) w.note = note; else delete w.note;
      if (wantedPos > 0) moveWordTo(w.id, wantedPos - 1);
      saveState();
      toast('Parola aggiornata');
      nav('/level/' + w.levelId);
    } else {
      const levelId = wordForm.dataset.levelId;
      const found = getLevel(levelId);
      const w = { id: uid('w'), courseId: found.course.id, levelId, de, it, en: en || null, progress: freshProgress() };
      if (note) w.note = note;
      STATE.words.push(w);
      if (wantedPos > 0) moveWordTo(w.id, wantedPos - 1);
      saveState();
      toast('Parola aggiunta');
      nav('/level/' + levelId);
    }
  });

  app.querySelectorAll('[data-action="delete-word"]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!confirm('Eliminare questa parola definitivamente?')) return;
      const wordId = btn.dataset.wordId;
      const w = STATE.words.find(x => x.id === wordId);
      const levelId = w.levelId;
      STATE.words = STATE.words.filter(x => x.id !== wordId);
      saveState();
      toast('Parola eliminata');
      nav('/level/' + levelId);
    });
  });

  // corso -> aggiorna elenco livelli quando si cambia corso nell'import
  const impCourse = document.getElementById('impCourse');
  const impLevel = document.getElementById('impLevel');
  if (impCourse) impCourse.addEventListener('change', () => {
    const c = getCourse(impCourse.value);
    impLevel.innerHTML = c.levels.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
  });

  const importForm = document.getElementById('importForm');
  if (importForm) importForm.addEventListener('submit', e => {
    e.preventDefault();
    const levelId = document.getElementById('impLevel').value;
    const found = getLevel(levelId);
    if (!found) { toast('Seleziona un livello valido'); return; }
    const text = document.getElementById('impText').value;
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    let added = 0;
    lines.forEach(line => {
      const parts = line.split(/;|\t/).map(p => p.trim());
      if (isEnOnlyCourse(found.course)) {
        // corsi solo inglese: inglese;italiano (i significati multipli dell'italiano restano uniti)
        if (parts.length >= 2 && parts[0] && parts[1]) {
          STATE.words.push({
            id: uid('w'), courseId: found.course.id, levelId,
            de: '', en: parts[0], it: parts.slice(1).filter(Boolean).join('; '),
            progress: freshProgress(),
          });
          added++;
        }
        return;
      }
      if (parts.length >= 2 && parts[0] && parts[1]) {
        STATE.words.push({
          id: uid('w'), courseId: found.course.id, levelId,
          de: parts[0], it: parts[1], en: parts[2] || null,
          progress: freshProgress(),
        });
        added++;
      }
    });
    saveState();
    toast(`${added} parole importate`);
    nav('/level/' + levelId);
  });

  // sessioni
  app.querySelectorAll('[data-action="start-review-all"]').forEach(b => b.addEventListener('click', () => nav('/session/review/all/_')));
  app.querySelectorAll('[data-action="start-learn-all"]').forEach(b => b.addEventListener('click', () => nav('/session/learn/all/_')));
  app.querySelectorAll('[data-action="start-review"]').forEach(b => b.addEventListener('click', () => nav(`/session/review/${b.dataset.scopeType}/${b.dataset.scopeId}`)));
  app.querySelectorAll('[data-action="start-learn"]').forEach(b => b.addEventListener('click', () => nav(`/session/learn/${b.dataset.scopeType}/${b.dataset.scopeId}`)));
  app.querySelectorAll('[data-action="learn-more"]').forEach(b => b.addEventListener('click', () => {
    location.hash = `/session/learn/${b.dataset.scopeType}/${b.dataset.scopeId}`;
    render();
  }));

  const learnContinue = app.querySelector('[data-action="learn-continue"]');
  if (learnContinue) learnContinue.addEventListener('click', () => {
    SESSION.stepState = 'present-done';
    app.querySelector('.screen').innerHTML = renderSessionStep();
    attachHandlers(parts);
  });

  app.querySelectorAll('[data-action="answer-choice"]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (SESSION.exercise.answered) return;
      SESSION.exercise.answered = true;
      const { word, lang } = currentSessionItem();
      const chosen = btn.textContent;
      const correct = chosen === word[SESSION.exercise.answerField];
      app.querySelectorAll('.choice-btn').forEach(b => {
        b.disabled = true;
        if (b.textContent === word[SESSION.exercise.answerField]) b.classList.add('correct');
        else if (b === btn) b.classList.add('wrong');
      });
      const showNote = !correct && word.note;
      const cfb = document.getElementById('choiceFeedback');
      if (cfb && (showNote || (!correct && isClozeWord(word)))) {
        cfb.innerHTML = `<div class="type-feedback bad">${isClozeWord(word) ? `<span class="answer">${clozeHtml(word.it, firstAlternative(word.en))}</span>` : ''}${noteHtml(word, 'feedback-note')}</div>`;
      }
      afterAnswer(correct, word, lang);
      if (SESSION.exercise.answerField === 'en' || SESSION.exercise.promptField === 'en') autoSpeak(word, 'en');
      goNextStep(correct ? 650 : (showNote || isClozeWord(word) ? 2800 : 1300), word);
    });
  });

  const typingForm = document.getElementById('typingForm');
  if (typingForm) {
    const input = document.getElementById('typingInput');
    input.focus();
    typingForm.addEventListener('submit', e => {
      e.preventDefault();
      if (SESSION.exercise.answered) return;
      SESSION.exercise.answered = true;
      const { word, lang } = currentSessionItem();
      const answerField = SESSION.exercise.answerField;
      const correct = answersMatch(input.value, word[answerField]);
      input.disabled = true;
      const fb = document.getElementById('typingFeedback');
      const cloze = isClozeWord(word);
      const answerHtml = cloze ? clozeHtml(word.it, firstAlternative(word.en)) : esc(word[answerField]);
      fb.innerHTML = `<div class="type-feedback ${correct ? 'good' : 'bad'}">${correct ? 'Esatto!' : 'Non proprio.'}${!correct ? `<span class="answer">${answerHtml}</span>${noteHtml(word, 'feedback-note')}` : ''}</div>`;
      afterAnswer(correct, word, lang);
      if (answerField === 'en' || SESSION.exercise.promptField === 'en') autoSpeak(word, 'en');
      goNextStep(correct ? 750 : (word.note || cloze ? 3000 : 1700), word);
    });
  }

  // impostazioni
  const themeSelect = document.getElementById('themeSelect');
  if (themeSelect) themeSelect.addEventListener('change', () => {
    STATE.settings.theme = themeSelect.value;
    saveState();
    applyTheme();
    toast('Tema aggiornato');
  });

  const goalInput = document.getElementById('goalInput');
  if (goalInput) goalInput.addEventListener('change', () => {
    const v = parseInt(goalInput.value, 10);
    STATE.settings.dailyGoal = (v > 0) ? v : DEFAULT_DAILY_GOAL;
    saveState();
    toast('Obiettivo aggiornato');
  });

  const askOptionalToggle = document.getElementById('askOptionalToggle');
  if (askOptionalToggle) askOptionalToggle.addEventListener('change', () => {
    STATE.settings.askOptional = askOptionalToggle.checked;
    saveState();
    toast(askOptionalToggle.checked ? 'La lingua facoltativa verrà chiesta' : 'Solo la lingua che conta');
  });
  const autoSpeakToggle = document.getElementById('autoSpeakToggle');
  if (autoSpeakToggle) autoSpeakToggle.addEventListener('change', () => {
    STATE.settings.autoSpeak = autoSpeakToggle.checked;
    saveState();
    toast(autoSpeakToggle.checked ? 'Lettura automatica attivata' : 'Lettura automatica disattivata');
  });
  const testVoiceBtn = document.getElementById('testVoiceBtn');
  if (testVoiceBtn) testVoiceBtn.addEventListener('click', () => speakText('Hello Daniel! This is how English words will sound.'));

  // gestione corsi (riordino/eliminazione)
  app.querySelectorAll('[data-action="course-up"]').forEach(b => b.addEventListener('click', () => moveCourse(b.dataset.courseId, -1)));
  app.querySelectorAll('[data-action="course-down"]').forEach(b => b.addEventListener('click', () => moveCourse(b.dataset.courseId, 1)));
  app.querySelectorAll('[data-action="course-delete"]').forEach(b => b.addEventListener('click', () => deleteCourse(b.dataset.courseId)));

  // riordino delle parole nel livello
  app.querySelectorAll('[data-action="word-up"]').forEach(b => b.addEventListener('click', () => moveWord(b.dataset.wordId, -1)));
  app.querySelectorAll('[data-action="word-down"]').forEach(b => b.addEventListener('click', () => moveWord(b.dataset.wordId, 1)));

  // gestione livelli (riordino/eliminazione)
  app.querySelectorAll('[data-action="level-up"]').forEach(b => b.addEventListener('click', () => moveLevel(b.dataset.levelId, -1)));
  app.querySelectorAll('[data-action="level-down"]').forEach(b => b.addEventListener('click', () => moveLevel(b.dataset.levelId, 1)));
  app.querySelectorAll('[data-action="level-delete"]').forEach(b => b.addEventListener('click', () => deleteLevel(b.dataset.levelId)));

  // ricerca (filtro live, senza cambiare rotta a ogni carattere)
  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.focus();
    searchInput.addEventListener('input', () => {
      document.getElementById('searchResults').innerHTML = searchResultsHtml(searchInput.value);
    });
  }

  const exportBtn = app.querySelector('[data-action="export-backup"]');
  if (exportBtn) exportBtn.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(STATE, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date().toISOString().slice(0, 10);
    a.href = url; a.download = `kartei-backup-${d}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast('Backup esportato');
  });

  const importBtn = app.querySelector('[data-action="import-backup"]');
  const fileInput = document.getElementById('backupFile');
  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(reader.result);
          if (!data.courses || !data.words) throw new Error('formato non valido');
          if (!confirm('Questo sostituirà tutti i dati attuali con quelli del backup. Continuare?')) return;
          STATE = data;
          migrateState();
          saveState();
          toast('Backup ripristinato');
          nav('/home');
        } catch (err) {
          toast('File non valido');
        }
      };
      reader.readAsText(file);
    });
  }

  const resetProgress = app.querySelector('[data-action="reset-progress"]');
  if (resetProgress) resetProgress.addEventListener('click', () => {
    if (!confirm('Tutte le parole torneranno allo stato \u201cnuova\u201d. I corsi e le parole restano. Continuare?')) return;
    STATE.words.forEach(w => { w.progress = freshProgress(); });
    saveState();
    toast('Progressi reimpostati');
    render();
  });

  const resetAll = app.querySelector('[data-action="reset-all"]');
  if (resetAll) resetAll.addEventListener('click', () => {
    if (!confirm('Questo cancella corsi, parole e progressi personalizzati e reimporta i dati originali del tuo Excel. Continuare?')) return;
    seedFromSource();
    toast('Dati originali ripristinati');
    nav('/home');
  });
}

/* ---------------------------- Avvio ---------------------------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // Quando arriva una nuova versione dell'app, la pagina si ricarica da sola una volta,
  // così basta riaprire l'app (non serve chiuderla e riaprirla più volte).
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').then(reg => {
      // controlla se c'è una versione nuova ogni volta che l'app torna in primo piano
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(err => console.warn('SW non registrato', err));
  });
}

function init() {
  loadState();
  applyTheme();
  render();
  registerServiceWorker();
}

init();
