/* Noteshack: protected PDFs.
   A PDF can be locked with a password to open it, and can carry its
   author's marks: what may be done with it (print, copy, change, comment,
   fill in forms, arrange pages). Noteshack obeys the marks: a PDF with
   marks is kept as it came, unlocked only in memory so the PDF tools can
   read it, and what it saves is marked the same way again. A password the
   person types removes the lock on opening (the owner's password lifts the
   marks too). The work itself is qpdf's, in its own worker
   (js/qpdf-worker.js), loaded the first time a protected PDF is seen.

   marks: null (nothing restricted) or
   { copy, print, printHigh, assemble, form, annotate, modify }: true where allowed. */
(function () {
  'use strict';

  const KEYS = ['copy', 'print', 'printHigh', 'assemble', 'form', 'annotate', 'modify'];

  let worker = null;
  let idle = 0;
  let seq = 0;
  const waiting = new Map();

  function start() {
    if (worker) return worker;
    worker = new Worker('js/qpdf-worker.js?' + (window.NP_V || ''));
    worker.onmessage = (e) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.error) w.reject(new Error(e.data.error)); else w.resolve(e.data);
      rest();
    };
    worker.onerror = (e) => {
      e.preventDefault();
      const err = new Error(window._ ? _('Could not load the PDF tools. Check your connection and try again.') : 'qpdf failed');
      for (const w of waiting.values()) w.reject(err);
      waiting.clear();
      stop();
    };
    return worker;
  }
  function stop() { if (worker) worker.terminate(); worker = null; }
  // qpdf's memory is let go a while after the last job
  function rest() {
    clearTimeout(idle);
    if (!waiting.size) idle = setTimeout(stop, 30000);
  }

  function call(msg, transfer) {
    clearTimeout(idle);
    return new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      start().postMessage(Object.assign({ id }, msg), transfer || []);
    });
  }

  // marks as qpdf read them → null when nothing is restricted
  function tidy(marks) {
    if (!marks || KEYS.every((k) => marks[k] !== false)) return null;
    const m = {};
    for (const k of KEYS) m[k] = marks[k] !== false;
    if (!m.print) m.printHigh = false;
    return m;
  }

  window.NpProtect = {
    KEYS,
    // { plain (ArrayBuffer or null when it was not encrypted), owner, marks } or { wrong: true }
    async unlock(bytes, password) {
      const r = await call({ op: 'unlock', bytes: bytes.slice(0), password: password || '' });
      if (r.wrong) return { wrong: true };
      return { plain: r.plain || null, owner: !!r.owner, marks: r.owner ? null : tidy(r.marks) };
    },
    // the file protected with these marks: anyone can open it, and it allows only what they allow
    async lock(bytes, marks) {
      const m = tidy(marks);
      if (!m) return bytes;
      const r = await call({ op: 'lock', bytes: bytes.slice(0), marks: m });
      return r.bytes;
    },
    // the strictest of several sets of marks (null when none restricts anything)
    strictest(list) {
      let out = null;
      for (const m of list) {
        if (!m) continue;
        out = out || Object.fromEntries(KEYS.map((k) => [k, true]));
        for (const k of KEYS) out[k] = out[k] && m[k] !== false;
      }
      return tidy(out);
    },
    // whether marks allow something (form filling is also allowed by the comment mark)
    allows(marks, what) {
      if (!marks) return true;
      if (what === 'form') return marks.form !== false || marks.annotate !== false;
      return marks[what] !== false;
    },
    tidy
  };
})();
