/* Noteshack — spell checking in the document's language.

   The browser's own spell check cannot be told which language to use, so
   for the languages Noteshack has a dictionary for it checks spelling
   itself, on this computer (js/spellworker.js), and underlines the words
   with the browser's highlight feature. For other languages the browser's
   own spell check stays on.

   NpSpell.has(lang)                a dictionary for that language
   NpSpell.check(lang, words)       the words that are misspelled
   NpSpell.suggest(lang, word)      corrections, best first
   NpSpell.learn(lang, word)        add to the person's own dictionary (kept) */
(function () {
  'use strict';
  const _ = NpI18n.t; // the app's own language (js/i18n.js)

  const LANGS = new Set(['en', 'es', 'fr', 'de', 'pt', 'it']);
  const OWN_KEY = 'np.dict.'; // + lang: the person's own words, kept in this browser

  // The engine runs in a worker. Should it stop, the next request starts a
  // new one, which is given the person's own words again before it checks.
  let worker = null;
  let seq = 0;
  const waiting = new Map();
  const loaded = new Map(); // lang → Promise: the person's own words added to this worker's engine
  function crashed() {
    const err = new Error(_('Spell checking stopped'));
    err.crashed = true;
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
    loaded.clear();
    if (worker) worker.terminate();
    worker = null;
  }
  // Leaving the page: the worker is stopped, so nothing it is fetching is
  // left cut off halfway; if the page is shown again (back and forward),
  // what it was asked is asked again of a new one.
  let parked = false;
  window.addEventListener('pagehide', () => {
    if (!worker) return;
    worker.terminate();
    worker = null;
    loaded.clear();
    parked = true;
  });
  window.addEventListener('pageshow', () => { if (parked) { parked = false; crashed(); } });
  function ask(msg) {
    if (!worker) {
      worker = new Worker('js/spellworker.js?' + window.NP_V, { type: 'module' });
      worker.onmessage = (e) => {
        const w = waiting.get(e.data.id);
        if (!w) return;
        waiting.delete(e.data.id);
        if (e.data.error) w.reject(new Error(e.data.error)); else w.resolve(e.data);
      };
      worker.onerror = crashed;
      worker.onmessageerror = crashed;
    }
    const id = ++seq;
    return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage(Object.assign({ id }, msg)); });
  }

  // the person's own words: those kept in this browser, and any added this
  // visit that the browser could not keep
  const added = new Map(); // lang → Set
  const own = (lang) => [...new Set([...NpRecords.storedOwnWords(lang), ...(added.get(lang) || [])])];
  const known = new Map(); // lang → Map(word → correct?)

  function ready(lang) {
    if (!loaded.has(lang)) {
      const words = own(lang);
      const p = words.length ? ask({ op: 'add', lang, words }) : Promise.resolve();
      loaded.set(lang, p);
      p.catch(() => { if (loaded.get(lang) === p) loaded.delete(lang); });
    }
    return loaded.get(lang);
  }
  // a request with the person's words in place, tried once more on a new
  // worker if the engine stopped meanwhile
  async function call(lang, msg) {
    for (let tries = 0; ; tries++) {
      try {
        await ready(lang);
        return await ask(msg);
      } catch (e) {
        if (!e.crashed || tries) throw e;
      }
    }
  }

  async function check(lang, words) {
    if (!LANGS.has(lang)) return [];
    if (!known.has(lang)) known.set(lang, new Map());
    const k = known.get(lang);
    const todo = [...new Set(words)].filter((w) => !k.has(w));
    if (todo.length) {
      const { bad } = await call(lang, { op: 'check', lang, words: todo });
      const badSet = new Set(bad);
      for (const w of todo) k.set(w, !badSet.has(w));
    }
    return words.filter((w) => k.get(w) === false);
  }

  async function suggest(lang, word) {
    if (!LANGS.has(lang)) return [];
    return (await call(lang, { op: 'suggest', lang, word })).list;
  }

  async function learn(lang, word) {
    if (!NpRecords.ownWords([word]).length) return;
    if (!added.has(lang)) added.set(lang, new Set());
    added.get(lang).add(word);
    const list = NpRecords.storedOwnWords(lang);
    if (!list.includes(word)) { list.push(word); try { localStorage.setItem(OWN_KEY + lang, JSON.stringify(NpRecords.ownWords(list))); } catch (e) { /* kept for this visit */ } }
    if (known.has(lang)) known.get(lang).set(word, true);
    // a worker given the list after this is already given the word
    if (loaded.has(lang)) await call(lang, { op: 'add', lang, words: [word] });
  }

  window.NpSpell = { has: (lang) => LANGS.has(lang), check, suggest, learn };
})();
