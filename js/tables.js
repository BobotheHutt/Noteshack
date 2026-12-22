/* Noteshack — tables in a document: inserting one, rows and columns added
   and removed, cells merged and split, column widths dragged or set, cells
   shaded, the table's lines chosen (each one step of Undo), Tab from cell
   to cell. Cells may
   span rows and columns (from Word, or pasted): every change is worked out
   on the table's grid, never from a cell's place in its row.
   NpTables.grid(table) is also how the Word and Markdown exports read a
   table. NpTables.init(app) once, from js/app.js. */
(() => {
  'use strict';

  // the app's own parts this one uses (js/app.js), given by init
  let editor, exec, caretTo, closestInEditor, selectNode, replaceUndoable, updateCtxBar, uid, clamp, $$;

  /* ----- the grid ----- */

  // The table as a grid, as HTML lays it out: at[r][c] is the cell covering
  // that place, { cell, r, c, rs, cs } with where it starts and how far it
  // spans. A span stops at the table's end; a short row leaves places
  // empty; a cell is never laid over another. Only this table's own rows
  // (a table inside a cell is its own).
  function grid(table) {
    const rows = Array.from(table.rows);
    const at = rows.map(() => []);
    const of = new Map();
    rows.forEach((row, r) => {
      let c = 0;
      for (const cell of row.cells) {
        while (at[r][c]) c++;
        const rs = Math.max(1, Math.min(cell.rowSpan || rows.length - r, rows.length - r));
        let cs = Math.max(1, cell.colSpan || 1);
        // narrower where a cell from above already covers the way
        for (let k = 1; k < cs; k++) if (at[r][c + k]) { cs = k; break; }
        const e = { cell, r, c, rs, cs };
        of.set(cell, e);
        for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) if (!at[r + dr][c + dc]) at[r + dr][c + dc] = e;
        c += cs;
      }
    });
    const cols = Math.max(0, ...at.map((a) => a.length));
    return { rows, at, of, cols };
  }

  // the cells covering a row (or a column), each once
  const inRow = (g, r) => [...new Set(g.at[r].filter(Boolean))];
  const inCol = (g, c) => [...new Set(g.at.map((a) => a[c]).filter(Boolean))];

  /* ----- column widths ----- */

  // A table's column widths: a colgroup first in it, one col per grid
  // column, each a percentage of the table's width (so a table keeps its
  // shape when the page turns or its margins change). None: even columns.
  // setWidths is the one way they are written (js/sanitize.js checks a
  // stored table through it too): as many as the grid's columns, each at
  // least MIN_W, adding up to 100; even ones are left out.
  const MIN_W = 3;
  function widths(table) {
    const cg = Array.from(table.children).find((x) => x.tagName === 'COLGROUP');
    return cg ? Array.from(cg.children).map((c) => parseFloat(c.style.width)) : null;
  }
  const evenOf = (n) => Array.from({ length: n }, () => 100 / n);
  const widthsOr = (table) => widths(table) || evenOf(grid(table).cols);
  function setWidths(table, w) {
    for (const cg of Array.from(table.children).filter((x) => x.tagName === 'COLGROUP')) cg.remove();
    const n = grid(table).cols;
    if (!w || w.length !== n || n < 2 || !w.every((v) => Number.isFinite(v) && v > 0)) return;
    // to 100 in all, a narrow one held at MIN_W and the others sharing the rest as they were
    let v = w.slice();
    const fixed = new Set();
    for (let again = true; again;) {
      const free = v.reduce((t, x, i) => (fixed.has(i) ? t : t + x), 0);
      const room = 100 - MIN_W * fixed.size;
      v = v.map((x, i) => (fixed.has(i) ? MIN_W : x / free * room));
      again = false;
      v.forEach((x, i) => { if (!fixed.has(i) && x < MIN_W) { fixed.add(i); again = true; } });
    }
    if (v.every((x) => Math.abs(x - 100 / n) < 0.05)) return;
    const doc = table.ownerDocument;
    const cg = doc.createElement('colgroup');
    for (const x of v) {
      const col = doc.createElement('col');
      col.style.width = Math.round(x * 100) / 100 + '%';
      cg.append(col);
    }
    table.insertBefore(cg, table.firstChild);
  }
  const fitCols = (table) => setWidths(table, widths(table));

  function setSpan(cell, name, n) {
    if (n > 1) cell.setAttribute(name, n); else cell.removeAttribute(name);
  }

  // (from: the cell it is added beside or split from, whose shading it takes, as in Word)
  function newCell(tag, cs, from) {
    const cell = document.createElement(tag);
    cell.innerHTML = '<br>';
    setSpan(cell, 'colspan', cs || 1);
    if (from && from.style.backgroundColor) cell.style.backgroundColor = from.style.backgroundColor;
    return cell;
  }

  /* ----- lines and shading ----- */

  // The table's lines: all (no class), outside only, inside only, or none
  const BORDERS = ['all', 'outside', 'inside', 'none'];
  const bordersOf = (table) => BORDERS.find((b) => table.classList.contains('np-b-' + b)) || 'all';
  function setBorders(table, kind) {
    for (const b of BORDERS) table.classList.remove('np-b-' + b);
    if (kind !== 'all' && BORDERS.includes(kind)) table.classList.add('np-b-' + kind);
    if (!table.classList.length) table.removeAttribute('class');
  }

  // put a cell into row r of the grid at column c: before the first cell
  // there that starts at c or to its right
  function placeCell(g, r, cell, c) {
    const tr = g.rows[r];
    const next = Array.from(tr.cells).find((x) => g.of.get(x) && g.of.get(x).c >= c);
    tr.insertBefore(cell, next || null);
  }

  // the same cell as a header cell or a plain one, keeping all it holds
  function retag(cell, tag) {
    if (cell.tagName.toLowerCase() === tag) return cell;
    const n = document.createElement(tag);
    for (const a of cell.attributes) n.setAttribute(a.name, a.value);
    while (cell.firstChild) n.appendChild(cell.firstChild);
    cell.replaceWith(n);
    return n;
  }

  /* ----- changes, on a copy of the table ----- */

  // A new row before grid row R: a cell spanning across that line grows by
  // one row; every other column gets an empty cell, as wide as the cell
  // in the row it was added next to (ref).
  function addRow(table, R, ref, tag) {
    const g = grid(table);
    const tr = document.createElement('tr');
    if (R < g.rows.length) g.rows[R].parentNode.insertBefore(tr, g.rows[R]);
    else g.rows[g.rows.length - 1].parentNode.appendChild(tr);
    const grown = new Set();
    for (let c = 0; c < g.cols;) {
      const across = R > 0 && R < g.rows.length ? g.at[R][c] : null;
      if (across && across.r < R) {
        if (!grown.has(across.cell)) { grown.add(across.cell); setSpan(across.cell, 'rowspan', across.rs + 1); }
        c += across.cs - (c - across.c);
        continue;
      }
      // as wide as the cell beside it, where nothing spanning across is in the way
      const near = g.at[ref] && g.at[ref][c];
      let cs = 1;
      if (near && near.c === c) {
        while (cs < near.cs) {
          const a = R > 0 && R < g.rows.length ? g.at[R][c + cs] : null;
          if (a && a.r < R) break;
          cs++;
        }
      }
      tr.appendChild(newCell(tag, cs, near && near.cell));
      c += cs;
    }
  }

  // Grid row R taken out: a cell spanning into it from above loses a row;
  // one starting in it with more rows to go moves down a row, with what it
  // holds.
  function removeRow(table, R) {
    const g = grid(table);
    for (const e of inRow(g, R)) {
      if (e.rs === 1) continue;
      setSpan(e.cell, 'rowspan', e.rs - 1);
      if (e.r === R) placeCell(g, R + 1, e.cell, e.c);
    }
    g.rows[R].remove();
  }

  // A new column before grid column C: a cell spanning across that line
  // grows by one column; every other row gets an empty cell there.
  function addCol(table, C, ref) {
    const w = widths(table);
    if (w) setWidths(table, null);
    const g = grid(table);
    const grown = new Set();
    g.rows.forEach((tr, r) => {
      const at = g.at[r][C];
      if (at && at.c < C) {
        if (!grown.has(at.cell)) { grown.add(at.cell); setSpan(at.cell, 'colspan', at.cs + 1); }
        return;
      }
      const from = (g.at[r][ref] || at || g.at[r][C - 1] || {}).cell;
      if (at && at.r < r) return placeCell(g, r, newCell(at.cell.tagName === 'TH' ? 'th' : 'td', 1, from), C);
      const beside = at || g.at[r][C - 1];
      placeCell(g, r, newCell(beside && beside.cell.tagName === 'TH' ? 'th' : 'td', 1, from), C);
    });
    if (w) { w.splice(C, 0, w[clamp(ref, 0, w.length - 1)]); setWidths(table, w); }
  }

  // Grid column C taken out: a cell wider than it loses a column; the rest go.
  function removeCol(table, C) {
    const w = widths(table);
    if (w) setWidths(table, null);
    const g = grid(table);
    for (const e of inCol(g, C)) {
      if (e.cs > 1) setSpan(e.cell, 'colspan', e.cs - 1); else e.cell.remove();
    }
    if (w) { w.splice(C, 1); setWidths(table, w); }
  }

  // Rows and columns no cell starts in any more (a merge took them over)
  // go, the cells across them a row or column shorter: the grid stays as
  // small as what it shows, as Word keeps it.
  function tidy(table) {
    for (let g = grid(table), r = g.rows.length - 1; r >= 0; r--) {
      if (g.rows[r].cells.length || !g.at[r].length) continue;
      for (const e of inRow(g, r)) setSpan(e.cell, 'rowspan', e.rs - 1);
      g.rows[r].remove();
      g = grid(table);
    }
    const w = widthsOr(table);
    setWidths(table, null);
    for (let g = grid(table), c = g.cols - 1; c >= 0; c--) {
      const covering = inCol(g, c);
      if (!covering.length || covering.some((e) => e.c === c)) continue;
      for (const e of covering) setSpan(e.cell, 'colspan', e.cs - 1);
      if (c > 0) w[c - 1] += w[c];
      w.splice(c, 1);
      g = grid(table);
    }
    setWidths(table, w);
  }

  // The cells of this table the selection reaches, as grid places: the
  // cells its ends are in, as corners (as Word selects; a range from a to d
  // runs through b and c in the page's order, not in the grid's), one pair
  // for each range (Firefox selects cells as ranges of their own). An end
  // outside the table stands at its first or last cell.
  function touched(table) {
    const g = grid(table);
    const s = getSelection();
    const cells = Array.from(g.of.keys());
    if (!cells.length) return [];
    // (an end between a row's cells: the cell after a start, before an end)
    const cellAt = (node, off, end) => {
      const k = node.nodeType === 1 ? node.childNodes[end ? off - 1 : off] : null;
      const n = k && k.nodeType === 1 && /^T[DH]$/.test(k.tagName) ? k : node;
      for (let x = n.nodeType === 1 ? n : n.parentElement; x && x !== table; x = x.parentElement) if (g.of.has(x)) return x;
      if (!table.contains(n)) return table.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING ? cells[0] : cells[cells.length - 1];
      return null;
    };
    const out = new Set();
    for (let i = 0; i < s.rangeCount; i++) {
      const r = s.getRangeAt(i);
      if (!r.intersectsNode(table)) continue;
      for (const c of [cellAt(r.startContainer, r.startOffset, false), cellAt(r.endContainer, r.endOffset, true)]) if (c) out.add(g.of.get(c));
    }
    return [...out];
  }

  // The places as a rectangle on the grid, grown until no cell sticks out
  function rectOf(g, places) {
    let r0 = Math.min(...places.map((e) => e.r)), c0 = Math.min(...places.map((e) => e.c));
    let r1 = Math.max(...places.map((e) => e.r + e.rs - 1)), c1 = Math.max(...places.map((e) => e.c + e.cs - 1));
    for (let grew = true; grew;) {
      grew = false;
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const e = g.at[r] && g.at[r][c];
        if (!e) continue;
        if (e.r < r0) { r0 = e.r; grew = true; }
        if (e.c < c0) { c0 = e.c; grew = true; }
        if (e.r + e.rs - 1 > r1) { r1 = e.r + e.rs - 1; grew = true; }
        if (e.c + e.cs - 1 > c1) { c1 = e.c + e.cs - 1; grew = true; }
      }
    }
    return { r0, c0, r1, c1 };
  }

  // the cells inside that rectangle, in reading order
  function inRect(g, places) {
    const { r0, c0, r1, c1 } = rectOf(g, places);
    return [...new Set(g.at.slice(r0, r1 + 1).flatMap((row) => row.slice(c0, c1 + 1)).filter(Boolean))]
      .sort((a, b) => a.r - b.r || a.c - b.c);
  }

  const holds = (cell) => /\S/.test(cell.textContent) || !!cell.querySelector('img,table,hr');
  const BLOCKS = 'p,div,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,table,hr';

  // whether the selection touches two cells or more of the caret's table
  function canMerge() {
    const cell = closestInEditor('td,th');
    return !!cell && touched(cell.closest('table')).length > 1;
  }

  // Merge the cells the selection touches, rounded out to a rectangle: what
  // each holds goes into the top left one, in reading order, a paragraph
  // each; a header cell when all were.
  function merge(clone, places) {
    const g = grid(clone);
    const { r0, c0, r1, c1 } = rectOf(g, places);
    const inside = inRect(g, places);
    if (inside.length < 2) return null;
    const full = inside.filter((e) => holds(e.cell));
    let html = '<br>';
    if (full.length === 1) html = full[0].cell.innerHTML;
    else if (full.length) html = full.map((e) => (e.cell.querySelector(BLOCKS) ? e.cell.innerHTML : '<p>' + e.cell.innerHTML + '</p>')).join('');
    let keep = inside[0].cell;
    keep = retag(keep, inside.every((e) => e.cell.tagName === 'TH') ? 'th' : 'td');
    keep.innerHTML = html;
    setSpan(keep, 'rowspan', r1 - r0 + 1);
    setSpan(keep, 'colspan', c1 - c0 + 1);
    for (const e of inside.slice(1)) e.cell.remove();
    tidy(clone);
    return [r0, c0];
  }

  // Split a cell into cols × rows cells, as Word does: within the columns
  // and rows it covers when they are enough, else with new ones after it,
  // the cells beside it growing across them so the rest of the table looks
  // the same. What it holds stays in the first.
  function split(clone, place, cols, rows) {
    let g = grid(clone);
    const { r, c } = place;
    let { rs, cs } = place;
    const cell = g.at[r][c].cell;
    const X = c + cs - 1;
    const Y = r + rs - 1;
    if (cols > cs) {
      const more = cols - cs;
      const w = widthsOr(clone);
      setWidths(clone, null);
      for (const e of inCol(g, X)) if (e.cell !== cell) setSpan(e.cell, 'colspan', e.cs + more);
      w.splice(X, 1, ...Array.from({ length: more + 1 }, () => w[X] / (more + 1)));
      setWidths(clone, w);
      g = grid(clone);
      cs = cols;
    }
    if (rows > rs) {
      const more = rows - rs;
      for (const e of inRow(g, Y)) if (e.cell !== cell) setSpan(e.cell, 'rowspan', e.rs + more);
      const after = g.rows[Y];
      for (let k = 0; k < more; k++) after.parentNode.insertBefore(document.createElement('tr'), after.nextSibling);
      rs = rows;
    }
    // as even as can be: 3 columns into 2 are 2 and 1
    const parts = (n, k) => Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
    const ws = parts(cs, cols);
    const hs = parts(rs, rows);
    setSpan(cell, 'colspan', ws[0]);
    setSpan(cell, 'rowspan', hs[0]);
    const tag = cell.tagName === 'TH' ? 'th' : 'td';
    for (let i = 0, R = r; i < rows; R += hs[i], i++) {
      for (let j = 0, C = c; j < cols; C += ws[j], j++) {
        if (!i && !j) continue;
        const n = newCell(tag, ws[j], cell);
        setSpan(n, 'rowspan', hs[i]);
        placeCell(grid(clone), R, n, C);
      }
    }
    return [r, c];
  }

  const empty = (table) => !table.querySelector('td, th');

  // (opts.cell: the cell it is for, else the caret's; split: opts.cols ×
  // opts.rows; width: opts.pct, the cell's share of the table)
  function tableOp(op, opts = {}) {
    const { cols, rows, pct } = opts;
    const cell = opts.cell && opts.cell.isConnected ? opts.cell : closestInEditor('td,th');
    if (!cell) return;
    const table = cell.closest('table');
    if (op === 'del-table') { selectNode(table); exec('delete'); return; }
    const g = grid(table);
    const here = g.of.get(cell);
    if (!here) return;
    const { r, c, rs, cs } = here;
    // the change is made on a copy, put in place as one step of Undo
    const places = op === 'merge' || op === 'shade' ? touched(table) : null;
    const clone = table.cloneNode(true);
    let target = [r, c];
    // the same places on the copy
    const onClone = (e) => grid(clone).at[e.r][e.c];
    if (op === 'row-above') {
      const rows = grid(clone).rows;
      const header = r === 0 && Array.from(rows[0].cells).every((x) => x.tagName === 'TH');
      // a row above the header row becomes the header
      if (header) for (const x of Array.from(rows[0].cells)) retag(x, 'td');
      addRow(clone, r, r, header ? 'th' : 'td');
    } else if (op === 'row-below') {
      addRow(clone, r + rs, r + rs - 1, 'td');
      target = [r + rs, c];
    } else if (op === 'col-left') {
      addCol(clone, c, c);
    } else if (op === 'col-right') {
      addCol(clone, c + cs, c + cs - 1);
      target = [r, c + cs];
    } else if (op === 'del-row') {
      // the rows the cell covers, as Word does
      for (let k = r + rs - 1; k >= r; k--) removeRow(clone, k);
      target = [r, c];
    } else if (op === 'del-col') {
      for (let k = c + cs - 1; k >= c; k--) removeCol(clone, k);
      target = [r, Math.max(0, c - 1)];
    } else if (op === 'merge') {
      target = merge(clone, places.map(onClone));
      if (!target) return;
    } else if (op === 'split') {
      if (!(cols >= 1 && rows >= 1) || (cols === 1 && rows === 1 && rs === 1 && cs === 1)) return;
      target = split(clone, onClone(here), cols, rows);
    } else if (op === 'width') {
      if (!Number.isFinite(pct)) return;
      setWidths(clone, cellWidth(widthsOr(clone), c, cs, pct));
    } else if (op === 'shade') {
      // the selected cells (the caret's when none), as a #rrggbb colour or none
      const color = /^#[0-9a-f]{6}$/i.test(opts.color || '') ? opts.color : null;
      const cg = grid(clone);
      for (const e of inRect(cg, places.length ? places.map(onClone) : [onClone(here)])) {
        if (color) e.cell.style.backgroundColor = color; else e.cell.style.removeProperty('background-color');
        if (!e.cell.getAttribute('style')) e.cell.removeAttribute('style');
      }
    } else if (op === 'borders') {
      setBorders(clone, opts.kind);
    } else if (op === 'even') {
      setWidths(clone, null);
    } else if (op === 'header') {
      const first = grid(clone).rows[0];
      const toTag = first.cells[0] && first.cells[0].tagName === 'TH' ? 'td' : 'th';
      for (const x of Array.from(first.cells)) retag(x, toTag);
    }
    if (empty(clone)) { selectNode(table); exec('delete'); return; }
    put(table, clone, target);
  }

  // the changed copy in the table's place, as one step of Undo, the caret
  // in the cell at the grid place target
  function put(table, clone, target) {
    const tok = uid();
    clone.setAttribute('data-np-t', tok);
    const next = replaceUndoable(table, clone.outerHTML, 'table[data-np-t="' + tok + '"]');
    if (next && target) {
      const ng = grid(next);
      const row = ng.at[clamp(target[0], 0, ng.rows.length - 1)] || [];
      const e = row[clamp(target[1], 0, row.length - 1)] || row.find(Boolean);
      if (e) caretTo(e.cell, true);
    }
    updateCtxBar();
  }

  // Widths with the columns c … c+cs-1 together pct of the table (as they
  // were among themselves), the others sharing the rest as they did
  function cellWidth(w, c, cs, pct) {
    const n = w.length;
    const mine = w.slice(c, c + cs);
    const rest = n - cs;
    const p = clamp(pct, MIN_W * cs, rest ? 100 - MIN_W * rest : 100);
    const sumMine = mine.reduce((a, b) => a + b, 0);
    const sumRest = 100 - sumMine;
    return w.map((x, i) => (i >= c && i < c + cs ? x / sumMine * p : sumRest > 0 ? x / sumRest * (100 - p) : (100 - p) / rest));
  }

  // the cell's share of its table's width (percent)
  function cellShare(cell) {
    const table = cell.closest('table');
    const e = grid(table).of.get(cell);
    return e ? widthsOr(table).slice(e.c, e.c + e.cs).reduce((a, b) => a + b, 0) : 0;
  }

  /* ----- dragging a column border ----- */

  // The border between two columns under the pointer: { table, k } for the
  // line between grid columns k and k+1 (never the table's own edges, as it
  // fills the page's width), or null. Near: within a few pixels, more for a
  // finger.
  function borderAt(ev) {
    const t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
    const cell = t && t.closest('td,th');
    if (!cell || !editor.contains(cell)) return null;
    const table = cell.closest('table');
    const g = grid(table);
    const e = g.of.get(cell);
    if (!e) return null;
    const rtl = getComputedStyle(table).direction === 'rtl';
    const r = cell.getBoundingClientRect();
    const near = ev.pointerType === 'mouse' || !ev.pointerType ? 4 : 12;
    const end = rtl ? r.left : r.right;
    const start = rtl ? r.right : r.left;
    if (Math.abs(ev.clientX - end) <= near && e.c + e.cs < g.cols) return { table, k: e.c + e.cs - 1, rtl };
    if (Math.abs(ev.clientX - start) <= near && e.c > 0) return { table, k: e.c - 1, rtl };
    return null;
  }

  let drag = null;
  function onPointerMove(ev) {
    if (drag) {
      const d = (ev.clientX - drag.x) / drag.width * 100 * (drag.rtl ? -1 : 1);
      const w = drag.w0.slice();
      const pair = w[drag.k] + w[drag.k + 1];
      w[drag.k] = clamp(drag.w0[drag.k] + d, MIN_W, pair - MIN_W);
      w[drag.k + 1] = pair - w[drag.k];
      drag.w = w;
      setWidths(drag.table, w);
      ev.preventDefault();
      return;
    }
    editor.classList.toggle('np-col-resize', !!borderAt(ev));
  }
  function onPointerDown(ev) {
    if (ev.button !== 0 || drag) return;
    const b = borderAt(ev);
    if (!b) return;
    ev.preventDefault();
    const was = widths(b.table);
    drag = { table: b.table, k: b.k, rtl: b.rtl, x: ev.clientX, width: b.table.getBoundingClientRect().width, w0: widthsOr(b.table), was, w: null, id: ev.pointerId };
    try { editor.setPointerCapture(ev.pointerId); } catch (e) { /* the pointer is already gone */ }
    editor.classList.add('np-col-resize');
  }
  // the drag ends: the table as it was, then the change as one step of Undo
  function endDrag(keep) {
    if (!drag) return;
    const { table, w, was, id } = drag;
    drag = null;
    try { editor.releasePointerCapture(id); } catch (e) { /* not captured */ }
    editor.classList.remove('np-col-resize');
    setWidths(table, was);
    if (!keep || !w) return;
    const clone = table.cloneNode(true);
    setWidths(clone, w);
    put(table, clone, null);
  }

  /* ----- inserting, and moving between cells ----- */

  function insertTable(rows, cols) {
    let html = '<table><tbody>';
    for (let r = 0; r < rows; r++) {
      html += '<tr>';
      for (let c = 0; c < cols; c++) html += r === 0 && rows > 1 ? '<th><br></th>' : '<td><br></td>';
      html += '</tr>';
    }
    html += '</tbody></table><p><br></p>';
    exec('insertHTML', html);
    const tables = $$('table', editor);
    const s = getSelection();
    const near = tables.find((t) => s.rangeCount && t.compareDocumentPosition(s.getRangeAt(0).startContainer) & Node.DOCUMENT_POSITION_FOLLOWING && t.nextElementSibling && t.nextElementSibling.contains(s.getRangeAt(0).startContainer));
    const t = near || tables[tables.length - 1];
    if (t && t.rows[0]) caretTo(t.rows[0].cells[0]);
  }

  function moveCell(cell, dir) {
    const table = cell.closest('table');
    const cells = $$('th,td', table).filter((c) => c.closest('table') === table);
    const i = cells.indexOf(cell);
    const next = cells[i + dir];
    if (next) { selectNode(next, true); return; }
    if (dir > 0) {
      caretTo(cells[cells.length - 1], true);
      tableOp('row-below');
      const row = closestInEditor('tr');
      if (row && row.cells[0]) caretTo(row.cells[0]);
    }
  }

  function init(a) {
    ({ editor, exec, caretTo, closestInEditor, selectNode, replaceUndoable, updateCtxBar, uid, clamp, $$ } = a);
    editor.addEventListener('pointermove', onPointerMove);
    editor.addEventListener('pointerdown', onPointerDown);
    editor.addEventListener('pointerup', () => endDrag(true));
    editor.addEventListener('pointercancel', () => endDrag(false));
    editor.addEventListener('lostpointercapture', () => endDrag(true));
    document.addEventListener('keydown', (e) => { if (drag && e.key === 'Escape') { e.preventDefault(); endDrag(false); } }, true);
    // a finger on a border drags it instead of scrolling the page
    editor.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      if (e.touches.length === 1 && borderAt({ target: e.target, clientX: t.clientX, pointerType: 'touch' })) e.preventDefault();
    }, { passive: false });
  }

  window.NpTables = { init, grid, insertTable, tableOp, moveCell, canMerge, widths, widthsOr, fitCols, cellShare, bordersOf };
})();
