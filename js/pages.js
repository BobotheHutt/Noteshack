/* Noteshack — a text document laid out as pages, for printing (and Export →
   PDF, which prints): each page the paper's size, with the document's
   margins, its header, footer and page number. The browser's own page
   breaking cannot number pages outside Chrome, so the app breaks them:
   blocks go onto a page while they fit; one that does not is split
   (a paragraph between lines, a list between items, a table between rows
   with its header row again, a quote between its paragraphs) or moves to
   the next page; a heading is not left alone at the foot of a page.
   NpPages.layout(html, opts) makes the pages, NpPages.edges(…) one page's
   header or footer (also shown faintly in the editor). */
(() => {
  'use strict';

  const _ = NpI18n.t;
  const TEXTISH = /^(P|H[1-6]|PRE|LI|DIV|TD|TH)$/;
  const LISTS = /^(UL|OL)$/;
  const HEADING = /^H[1-6]$/;

  // The header or footer of page n of total ('top' or 'bottom'): three
  // slots, left, center and right, holding the line of text and the number.
  // n null: the editor's faint copy, with # for the numbers.
  function edges(s, where, n, total) {
    if (!s) return null;
    const slots = { left: [], center: [], right: [] };
    const line = where === 'top' ? s.header : s.footer;
    if (line) slots[line.align].push(line.text);
    if (s.numbers && s.numbers.at.startsWith(where + '-')) {
      const num = n == null ? '#' : String(n);
      const all = total == null ? '#' : String(total);
      const st = s.numbers.style;
      slots[s.numbers.at.split('-')[1]].push(st === 'n-of' ? _('Page {n} of {total}', { n: num, total: all }) : st === 'page-n' ? _('Page {n}', { n: num }) : num);
    }
    if (!slots.left.length && !slots.center.length && !slots.right.length) return null;
    const box = document.createElement('div');
    box.className = 'page-edge ' + where;
    for (const k of ['left', 'center', 'right']) {
      const span = document.createElement('span');
      span.className = 'edge-' + k;
      span.textContent = slots[k].join('  ');
      box.append(span);
    }
    return box;
  }

  // A header or footer put in the margin of box (a page, or the editor):
  // across its text width, centered in the top or bottom margin.
  function place(edge, box) {
    const cs = getComputedStyle(box);
    const st = edge.style;
    st.left = cs.paddingLeft;
    st.right = cs.paddingRight;
    if (edge.classList.contains('top')) { st.top = '0px'; st.height = cs.paddingTop; } else { st.bottom = '0px'; st.height = cs.paddingBottom; }
  }

  /* ----- measuring ----- */

  // The bottom of what a block shows (its floats and last line), in the
  // page's coordinates.
  const bottomOf = (n) => n.getBoundingClientRect().bottom;

  // Atoms of a block in reading order: each character of its text, and each
  // picture or line break, as [node, offset] (offset -1: the element itself).
  function atoms(block) {
    const out = [];
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (n.nodeType === 3 ? (n.data.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) : /^(IMG|BR)$/.test(n.tagName) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)
    });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType === 3) for (let i = 0; i < n.data.length; i++) out.push([n, i]);
      else out.push([n, -1]);
    }
    return out;
  }

  const range = document.createRange();
  function rectOf([n, i]) {
    if (i < 0) {
      if (n.tagName === 'BR') { range.setStartBefore(n); range.setEndBefore(n); const r = range.getClientRects(); return r.length ? r[0] : null; }
      return n.getBoundingClientRect();
    }
    range.setStart(n, i);
    range.setEnd(n, i + 1);
    const rs = range.getClientRects();
    // a space where a line wraps can have no box, or a box at the line's end
    return rs.length ? rs[rs.length - 1] : null;
  }

  // Split a block of text between lines so the first part ends above
  // limit: the rest is moved into a copy of the block, returned. Null when
  // not even its first line fits, or all of it does.
  function splitLines(block, limit) {
    const list = atoms(block);
    if (!list.length) return null;
    const rects = new Map();
    const r = (k) => { if (!rects.has(k)) rects.set(k, rectOf(list[k])); return rects.get(k); };
    // the first atom that reaches past the limit
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      // atoms with no box (a wrapped space) count as before the line after them
      let k = mid;
      while (k < list.length && !r(k)) k++;
      if (k < list.length && r(k).bottom > limit + 0.5) hi = mid; else lo = mid + 1;
    }
    let at = lo;
    if (at >= list.length) return null;
    // back to the start of its line: atoms beside it share its line
    const top = r(at) ? r(at).top : null;
    if (top == null) return null;
    while (at > 0) {
      const p = r(at - 1);
      if (p && p.bottom > top + 1) at--;
      else if (!p) at--;
      else break;
    }
    // past spaces that started a line (they were the end of the last)
    while (at < list.length && list[at][1] >= 0 && /\s/.test(list[at][0].data[list[at][1]]) && (!r(at) || r(at).top < top - 1)) at++;
    if (at === 0) return null;
    const [n, i] = list[at];
    const cut = document.createRange();
    if (i < 0) cut.setStartBefore(n); else cut.setStart(n, i);
    cut.setEnd(block, block.childNodes.length);
    const rest = block.cloneNode(false);
    rest.append(cut.extractContents());
    rest.removeAttribute('id');
    // what is left ends a line: a trailing space would only add width
    return rest;
  }

  // Split a list, quote or other block of blocks between its children.
  function splitChildren(block, limit) {
    const kids = Array.from(block.children);
    let k = kids.findIndex((c) => bottomOf(c) > limit + 0.5);
    if (k < 0) return null;
    let part = split(kids[k], limit);
    if (!part && k === 0) return null;
    const rest = block.cloneNode(false);
    rest.removeAttribute('id');
    if (part) {
      // the rest of an item goes on without its bullet or number
      if (kids[k].tagName === 'LI') { part.classList.add('np-cont'); }
      rest.append(part);
      k++;
    }
    let moved = kids.slice(k);
    rest.append(...moved);
    if (block.tagName === 'OL') {
      // numbering goes on where it stopped (the rest of an item counts once)
      const start = block.hasAttribute('start') ? parseInt(block.getAttribute('start'), 10) || 1 : 1;
      const before = Array.from(block.children).filter((c) => c.tagName === 'LI').length - (part ? 1 : 0);
      rest.setAttribute('start', String(start + before));
    }
    return rest;
  }

  // A table split between rows; its header row goes on the next page too.
  function splitTable(table, limit) {
    const rows = Array.from(table.rows);
    const k = rows.findIndex((tr) => bottomOf(tr) > limit + 0.5);
    const head = rows[0] && rows[0].cells.length && Array.from(rows[0].cells).every((c) => c.tagName === 'TH') ? rows[0] : null;
    if (k < 0 || k === 0 || (head && k === 1)) return null;
    // a row spanning into the next one is kept with it
    let cut = k;
    while (cut > (head ? 1 : 0)) {
      const reach = rows.slice(0, cut).some((tr, i) => Array.from(tr.cells).some((c) => i + (c.rowSpan || 1) > cut));
      if (!reach) break;
      cut--;
    }
    if (cut === 0 || (head && cut === 1)) return null;
    const rest = table.cloneNode(false);
    rest.removeAttribute('id');
    // its column widths
    for (const cg of table.querySelectorAll(':scope > colgroup')) rest.append(cg.cloneNode(true));
    const body = (table.tBodies[0] || table).cloneNode(false);
    rest.append(body);
    if (head) body.append(head.cloneNode(true));
    for (const tr of rows.slice(cut)) body.append(tr);
    return rest;
  }

  // The part of block that does not fit above limit, moved out of it; null
  // when it cannot be split there.
  function split(block, limit) {
    if (block.nodeType !== 1) return null;
    const tag = block.tagName;
    if (tag === 'TABLE') return splitTable(block, limit);
    if (HEADING.test(tag) || tag === 'HR' || tag === 'IMG') return null;
    if (LISTS.test(tag) || tag === 'BLOCKQUOTE' || (block.children.length && Array.from(block.children).every((c) => /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|TABLE|DIV)$/.test(c.tagName)) && !block.querySelector(':scope > :not(p,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,table,div)'))) {
      if (Array.from(block.childNodes).every((c) => c.nodeType === 1 || !c.data.trim())) return splitChildren(block, limit);
    }
    if (TEXTISH.test(tag)) return splitLines(block, limit);
    return null;
  }

  /* ----- laying out ----- */

  // The document's HTML as pages. opts: { settings, paper: { w, h } (CSS
  // lengths), margins (CSS), font, size, lineHeight, lang, dir }. Returns the
  // element holding them, already in the page (hidden on screen; shown only
  // when printing).
  async function layout(html, opts) {
    const old = document.getElementById('print-sheets');
    if (old) old.remove();
    const root = document.createElement('div');
    root.id = 'print-sheets';
    root.className = 'print-sheets measuring';
    root.setAttribute('aria-hidden', 'true');
    const st = root.style;
    st.setProperty('--doc-font', opts.font);
    st.setProperty('--doc-size', opts.size);
    st.setProperty('--doc-lh', String(opts.lineHeight));
    st.setProperty('--doc-after', opts.after || '0pt');
    st.setProperty('--paper-w', opts.paper.w);
    st.setProperty('--paper-h', opts.paper.h);
    st.setProperty('--paper-pad', opts.margins);
    document.body.append(root);

    const src = document.createElement('div');
    src.innerHTML = html;
    // loose text and inline pieces at the top level go in a paragraph
    let loose = null;
    for (const n of Array.from(src.childNodes)) {
      const inline = n.nodeType === 3 || (n.nodeType === 1 && !/^(P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR|DIV|FIGURE)$/.test(n.tagName));
      if (!inline) { loose = null; continue; }
      if (n.nodeType === 3 && !n.data.trim() && !loose) { n.remove(); continue; }
      if (!loose) { loose = document.createElement('p'); src.insertBefore(loose, n); }
      loose.append(n);
    }
    // a table of contents as lines of its own, numbered once laid out
    if (window.NpToc) NpToc.expand(src);

    const pages = [];
    let body = null;
    let limit = 0;
    const newPage = () => {
      const pg = document.createElement('div');
      pg.className = 'np-sheet';
      body = document.createElement('div');
      body.className = 'editor np-sheet-body';
      if (opts.lang) body.lang = opts.lang;
      if (opts.dir) body.dir = opts.dir;
      pg.append(body);
      root.append(pg);
      pages.push(pg);
      const b = body.getBoundingClientRect();
      limit = b.top + body.clientHeight;
    };
    newPage();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    // pictures take their size before anything is measured
    await Promise.all(Array.from(src.querySelectorAll('img')).map((im) => (im.complete ? null : new Promise((res) => { im.onload = im.onerror = res; }))));

    const queue = Array.from(src.childNodes);
    // (the space after the last paragraph may run past the foot, as in Word)
    const fits = () => {
      const last = body.lastElementChild;
      const after = last ? parseFloat(getComputedStyle(last).marginBottom) || 0 : 0;
      return body.scrollHeight - after <= body.clientHeight + 0.5 && (!last || bottomOf(last) <= limit + 0.5);
    };
    let guard = 0;
    while (queue.length && guard++ < 100000) {
      const block = queue.shift();
      if (block.nodeType === 1 && block.tagName === 'HR' && block.classList.contains('page-break')) {
        if (body.childNodes.length) newPage();
        continue;
      }
      body.append(block);
      if (fits()) continue;
      const rest = split(block, limit);
      if (rest && fits()) {
        queue.unshift(rest);
        newPage();
        continue;
      }
      if (rest) {
        // split, yet still too tall (a float, a picture): put it back whole
        block.append(...Array.from(rest.childNodes));
      }
      if (body.childNodes.length === 1) {
        // alone on a page and too tall: it stays, cut off at the page's foot
        newPage();
        continue;
      }
      block.remove();
      // a heading goes with what follows it
      const prev = body.lastElementChild;
      if (prev && HEADING.test(prev.tagName) && body.children.length > 1) { prev.remove(); queue.unshift(block); queue.unshift(prev); } else queue.unshift(block);
      newPage();
    }
    if (pages.length > 1 && !body.childNodes.length) { pages.pop().remove(); }

    // the contents' page numbers
    for (const n of root.querySelectorAll('.np-toc-n')) {
      const h = root.querySelector('[id="' + n.parentNode.getAttribute('href').slice(1) + '"]');
      const pg = h && h.closest('.np-sheet');
      n.textContent = pg ? String(pages.indexOf(pg) + 1) : '';
    }

    // headers, footers and numbers, now the count is known
    const s = opts.settings || {};
    pages.forEach((pg, i) => {
      if (i === 0 && s.firstOff) return;
      const top = edges(s, 'top', i + 1, pages.length);
      const bottom = edges(s, 'bottom', i + 1, pages.length);
      if (top) { pg.prepend(top); place(top, pg); }
      if (bottom) { pg.append(bottom); place(bottom, pg); }
    });
    root.classList.remove('measuring');
    return root;
  }

  window.NpPages = { layout, edges, place };
})();
