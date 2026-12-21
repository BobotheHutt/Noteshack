/* Noteshack — tables in a document: inserting one, rows and columns added
   and removed (each one step of Undo), Tab from cell to cell. Cells may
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

  const empty = (table) => !table.querySelector('td, th');

  function tableOp(op) {
    const cell = closestInEditor('td,th');
    if (!cell) return;
    const table = cell.closest('table');
    if (op === 'del-table') { selectNode(table); exec('delete'); return; }
    const g = grid(table);
    const here = g.of.get(cell);
    if (!here) return;
    const { r, c, rs, cs } = here;
    // the change is made on a copy, put in place as one step of Undo
    const clone = table.cloneNode(true);
    let target = [r, c];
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

  window.NpTables = { init, grid, insertTable, tableOp, moveCell };
})();
