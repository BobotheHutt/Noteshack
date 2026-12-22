/* Noteshack — a table of contents (Insert → Table of contents).
   The document keeps only where it goes: an empty
   <div class="np-toc" contenteditable="false"></div> (checked in
   js/sanitize.js). The list is drawn from the headings (1 to 3, as Word's
   default), never stored as text: in the editor inside the marker's shadow
   root, redrawn as headings change, so the browser's Undo history is never
   touched; when printing, as lines with page numbers (NpToc.expand, from
   js/pages.js); in Word as Word's own contents field (js/docx.js); in a web
   page as links; in Markdown as a list.
   NpToc.entries(root) the headings it lists, NpToc.expand(root, opts) the
   markers in root as lines of their own, NpToc.init(app) the editor's. */
(() => {
  'use strict';

  const _ = NpI18n.t;
  const LEVELS = 'h1, h2, h3';
  const textOf = (h) => h.textContent.replace(/\s+/g, ' ').trim();

  // the headings listed, in order: { level, text, el }
  function entries(root) {
    return Array.from(root.querySelectorAll(LEVELS))
      .filter((h) => !h.closest('.np-toc') && textOf(h))
      .map((h) => ({ level: +h.tagName[1], text: textOf(h), el: h }));
  }

  // Each marker in root (a copy of the document) as lines of its own, each
  // a link to its heading (given an id here): <p class="np-toc-line
  // np-toc-l1"><a href="#np-h-0"><span class="np-toc-t">…</span><span
  // class="np-toc-dots"></span><span class="np-toc-n"></span></a></p>.
  // The page numbers are filled in by whoever knows them.
  function expand(root) {
    const marks = Array.from(root.querySelectorAll('div.np-toc'));
    if (!marks.length) return;
    const list = entries(root);
    list.forEach((e, i) => { e.el.id = 'np-h-' + i; });
    const doc = root.ownerDocument;
    for (const m of marks) {
      const lines = list.map((e, i) => {
        const p = doc.createElement('p');
        p.className = 'np-toc-line np-toc-l' + e.level;
        const a = doc.createElement('a');
        a.href = '#np-h-' + i;
        const t = doc.createElement('span');
        t.className = 'np-toc-t';
        t.textContent = e.text;
        const dots = doc.createElement('span');
        dots.className = 'np-toc-dots';
        const n = doc.createElement('span');
        n.className = 'np-toc-n';
        a.append(t, dots, n);
        p.append(a);
        return p;
      });
      m.replaceWith(...lines);
    }
  }

  /* ----- in the editor ----- */

  const CSS = ':host{display:block;margin:.4em 0 .8em;user-select:none;-webkit-user-select:none}' +
    'nav{display:block}' +
    'button{all:unset;display:block;box-sizing:border-box;width:100%;cursor:pointer;padding:.08em 0;line-height:1.5;overflow-wrap:anywhere}' +
    'button:hover{text-decoration:underline}button:focus-visible{outline:2px solid var(--accent,#2563eb);outline-offset:1px;border-radius:2px}' +
    '.l2{padding-inline-start:1.5em}.l3{padding-inline-start:3em}' +
    '.empty{opacity:.65;font-style:italic;border:1px dashed var(--paper-line,#c9ced6);border-radius:4px;padding:.4em .6em}';

  let app = null;
  let queued = false;

  function draw(host) {
    if (host.getAttribute('contenteditable') !== 'false') host.setAttribute('contenteditable', 'false');
    const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    const list = entries(app.editor);
    const key = list.map((e) => e.level + e.text).join('\n') + '|' + _('Table of contents');
    if (host._npTocKey === key) return;
    host._npTocKey = key;
    const nav = document.createElement('nav');
    nav.setAttribute('aria-label', _('Table of contents'));
    if (!list.length) {
      const p = document.createElement('div');
      p.className = 'empty';
      p.textContent = _('Headings you add will be listed here.');
      nav.append(p);
    }
    list.forEach((e, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'l' + e.level;
      b.textContent = e.text;
      b.addEventListener('mousedown', (ev) => ev.preventDefault());
      b.addEventListener('click', (ev) => { ev.preventDefault(); jump(i); });
      nav.append(b);
    });
    const style = document.createElement('style');
    style.textContent = CSS;
    root.replaceChildren(style, nav);
  }

  // to the i-th listed heading, the caret at its start
  function jump(i) {
    const h = (entries(app.editor)[i] || {}).el;
    if (!h) return;
    app.editor.focus({ preventScroll: true });
    app.caretTo(h);
    h.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function refresh() {
    queued = false;
    for (const host of app.editor.querySelectorAll('div.np-toc')) draw(host);
  }

  function init(a) {
    app = a;
    // every change to the document (typing, Undo, a document opened)
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(refresh);
    }).observe(app.editor, { childList: true, subtree: true, characterData: true });
    refresh();
  }

  window.NpToc = { init, entries, expand, refresh };
})();
