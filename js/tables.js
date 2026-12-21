/* Noteshack — tables in a document: inserting one, rows and columns added
   and removed (each one step of Undo), Tab from cell to cell.
   NpTables.init(app) once, from js/app.js. */
(() => {
  'use strict';

  // the app's own parts this one uses (js/app.js), given by init
  let editor, exec, caretTo, closestInEditor, selectNode, replaceUndoable, updateCtxBar, uid, clamp, $$;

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

  function emptyCell(tag) { return '<' + tag + '><br></' + tag + '>'; }

  function tableOp(op) {
    const cell = closestInEditor('td,th');
    if (!cell) return;
    const table = cell.closest('table');
    if (op === 'del-table') { selectNode(table); exec('delete'); return; }
    const rIdx = cell.parentElement.rowIndex;
    const cIdx = cell.cellIndex;
    const clone = table.cloneNode(true);
    const rows = Array.from(clone.rows);
    const row = rows[rIdx];
    let target = [rIdx, cIdx];
    if (op === 'row-above' || op === 'row-below') {
      const n = Array.from(row.cells).reduce((s, c) => s + (c.colSpan || 1), 0);
      const nr = document.createElement('tr');
      nr.innerHTML = Array(n).fill(emptyCell('td')).join('');
      if (op === 'row-above' && rIdx === 0 && row.cells[0].tagName === 'TH') {
        // a row above the header row becomes the new header
        nr.innerHTML = Array(n).fill(emptyCell('th')).join('');
        row.innerHTML = Array.from(row.cells).map((c) => '<td' + (c.colSpan > 1 ? ' colspan="' + c.colSpan + '"' : '') + '>' + c.innerHTML + '</td>').join('');
      }
      row.parentNode.insertBefore(nr, op === 'row-above' ? row : row.nextSibling);
      target = [op === 'row-above' ? rIdx : rIdx + 1, Math.min(cIdx, n - 1)];
    } else if (op === 'col-left' || op === 'col-right') {
      for (const r of rows) {
        const ref = r.cells[Math.min(cIdx, r.cells.length - 1)];
        const tag = ref ? ref.tagName.toLowerCase() : 'td';
        const tmp = document.createElement('tr');
        tmp.innerHTML = emptyCell(tag);
        const nc = tmp.firstChild;
        if (!ref) r.appendChild(nc);
        else r.insertBefore(nc, op === 'col-left' ? ref : ref.nextSibling);
      }
      target = [rIdx, op === 'col-left' ? cIdx : cIdx + 1];
    } else if (op === 'del-row') {
      if (rows.length <= 1) { selectNode(table); exec('delete'); return; }
      row.remove();
      target = [Math.min(rIdx, rows.length - 2), cIdx];
    } else if (op === 'del-col') {
      if (rows.every((r) => r.cells.length <= 1)) { selectNode(table); exec('delete'); return; }
      for (const r of rows) if (r.cells[cIdx]) r.cells[cIdx].remove();
      target = [rIdx, Math.max(0, cIdx - 1)];
    } else if (op === 'header') {
      const first = rows[0];
      const toTag = first.cells[0] && first.cells[0].tagName === 'TH' ? 'td' : 'th';
      first.innerHTML = Array.from(first.cells).map((c) => '<' + toTag + (c.colSpan > 1 ? ' colspan="' + c.colSpan + '"' : '') + '>' + c.innerHTML + '</' + toTag + '>').join('');
    }
    const tok = uid();
    clone.setAttribute('data-np-t', tok);
    const next = replaceUndoable(table, clone.outerHTML, 'table[data-np-t="' + tok + '"]');
    if (next) {
      const r = next.rows[clamp(target[0], 0, next.rows.length - 1)];
      const c = r && r.cells[clamp(target[1], 0, r.cells.length - 1)];
      if (c) caretTo(c, true);
    }
    updateCtxBar();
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

  window.NpTables = { init, insertTable, tableOp, moveCell };
})();
