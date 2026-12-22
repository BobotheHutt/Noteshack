/* Noteshack — tables in a document: inserting one, rows and columns added
   and removed, cells merged and split (each one step of Undo), Tab from
   cell to cell. Cells may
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

  function setSpan(cell, name, n) {
    if (n > 1) cell.setAttribute(name, n); else cell.removeAttribute(name);
  }

  function newCell(tag, cs) {
    const cell = document.createElement(tag);
    cell.innerHTML = '<br>';
    setSpan(cell, 'colspan', cs || 1);
    return cell;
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
      tr.appendChild(newCell(tag, cs));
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
  function addCol(table, C) {
    const g = grid(table);
    const grown = new Set();
    g.rows.forEach((tr, r) => {
      const at = g.at[r][C];
      if (at && at.c < C) {
        if (!grown.has(at.cell)) { grown.add(at.cell); setSpan(at.cell, 'colspan', at.cs + 1); }
        return;
      }
      if (at && at.r < r) return placeCell(g, r, newCell(at.cell.tagName === 'TH' ? 'th' : 'td'), C);
      const beside = at || g.at[r][C - 1];
      placeCell(g, r, newCell(beside && beside.cell.tagName === 'TH' ? 'th' : 'td'), C);
    });
  }

  // Grid column C taken out: a cell wider than it loses a column; the rest go.
  function removeCol(table, C) {
    const g = grid(table);
    for (const e of inCol(g, C)) {
      if (e.cs > 1) setSpan(e.cell, 'colspan', e.cs - 1); else e.cell.remove();
    }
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
    for (let g = grid(table), c = g.cols - 1; c >= 0; c--) {
      const covering = inCol(g, c);
      if (!covering.length || covering.some((e) => e.c === c)) continue;
      for (const e of covering) setSpan(e.cell, 'colspan', e.cs - 1);
      g = grid(table);
    }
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
    const inside = [...new Set(g.at.slice(r0, r1 + 1).flatMap((row) => row.slice(c0, c1 + 1)).filter(Boolean))]
      .sort((a, b) => a.r - b.r || a.c - b.c);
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
      for (const e of inCol(g, X)) if (e.cell !== cell) setSpan(e.cell, 'colspan', e.cs + more);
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
        const n = newCell(tag, ws[j]);
        setSpan(n, 'rowspan', hs[i]);
        placeCell(grid(clone), R, n, C);
      }
    }
    return [r, c];
  }

  const empty = (table) => !table.querySelector('td, th');

  // (split: into cols × rows, of the cell given; the caret's cell otherwise)
  function tableOp(op, cols, rows, of) {
    const cell = of && of.isConnected ? of : closestInEditor('td,th');
    if (!cell) return;
    const table = cell.closest('table');
    if (op === 'del-table') { selectNode(table); exec('delete'); return; }
    const g = grid(table);
    const here = g.of.get(cell);
    if (!here) return;
    const { r, c, rs, cs } = here;
    // the change is made on a copy, put in place as one step of Undo
    const places = op === 'merge' ? touched(table) : null;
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
      addCol(clone, c);
    } else if (op === 'col-right') {
      addCol(clone, c + cs);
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
    } else if (op === 'header') {
      const first = grid(clone).rows[0];
      const toTag = first.cells[0] && first.cells[0].tagName === 'TH' ? 'td' : 'th';
      for (const x of Array.from(first.cells)) retag(x, toTag);
    }
    if (empty(clone)) { selectNode(table); exec('delete'); return; }
    const tok = uid();
    clone.setAttribute('data-np-t', tok);
    const next = replaceUndoable(table, clone.outerHTML, 'table[data-np-t="' + tok + '"]');
    if (next) {
      const ng = grid(next);
      const row = ng.at[clamp(target[0], 0, ng.rows.length - 1)] || [];
      const e = row[clamp(target[1], 0, row.length - 1)] || row.find(Boolean);
      if (e) caretTo(e.cell, true);
    }
    updateCtxBar();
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
  }

  window.NpTables = { init, grid, insertTable, tableOp, moveCell, canMerge };
})();
