// Tables with cells spanning rows and columns (from Word, or pasted): each
// tool is worked out on the table's grid (js/tables.js), the caret lands in
// the right cell, and Undo puts the table back in one step.
import { test, expect } from './helpers.mjs';

// A spans two rows, G two columns:  A B C / ^ D E / F G < / H I J
const BASE = '<table><tbody><tr><td rowspan="2" style="text-align: center;">A</td><td>B</td><td>C</td></tr>' +
  '<tr><td>D</td><td>E</td></tr><tr><td>F</td><td colspan="2">G</td></tr><tr><td>H</td><td>I</td><td>J</td></tr></tbody></table>';
// X spans two rows and two columns:  X < Y / ^ < Z / P Q R
const BOTH = '<table><tbody><tr><td colspan="2" rowspan="2">X</td><td>Y</td></tr><tr><td>Z</td></tr><tr><td>P</td><td>Q</td><td>R</td></tr></tbody></table>';

// the table as its grid: each cell's text where it starts ("_" when empty),
// "<" where the cell on the left spans over, "^" where the one above does
const shape = (p) => p.evaluate(() => {
  const t = document.querySelector('#editor table');
  if (!t) return '';
  const g = NpTables.grid(t);
  return g.at.map((row, r) => Array.from({ length: g.cols }, (_, c) => {
    const e = row[c];
    return !e ? '.' : e.c < c ? '<' : e.r < r ? '^' : (e.cell.textContent.trim() || '_');
  }).join(' ')).join(' / ');
});
// the grid place of the cell the caret is in
const caret = (p) => p.evaluate(() => {
  const n = getSelection().anchorNode;
  const cell = n && (n.nodeType === 1 ? n : n.parentElement).closest('td,th');
  if (!cell) return null;
  const e = NpTables.grid(cell.closest('table')).of.get(cell);
  return [e.r, e.c];
});

async function start(p, html) {
  await p.click('#editor');
  await p.evaluate((h) => {
    const ed = document.querySelector('#editor');
    ed.innerHTML = h + '<p>after</p>';
    ed.dispatchEvent(new InputEvent('input'));
  }, html);
}
const cellOf = (p, text) => p.locator('#editor td, #editor th').filter({ hasText: new RegExp('^' + text + '$') });

const CASES = [
  // rows
  [BASE, 'D', 'Insert row below', 'A B C / ^ D E / _ _ _ / F G < / H I J', [2, 1]],
  [BASE, 'B', 'Insert row below', 'A B C / ^ _ _ / ^ D E / F G < / H I J', [1, 1]],
  [BASE, 'A', 'Insert row below', 'A B C / ^ D E / _ _ _ / F G < / H I J', [2, 0]],
  [BASE, 'D', 'Insert row above', 'A B C / ^ _ _ / ^ D E / F G < / H I J', [1, 1]],
  [BASE, 'F', 'Insert row below', 'A B C / ^ D E / F G < / _ _ < / H I J', [3, 0]],
  [BASE, 'G', 'Insert row above', 'A B C / ^ D E / _ _ < / F G < / H I J', [2, 1]],
  [BASE, 'D', 'Delete row', 'A B C / F G < / H I J', [1, 1]],
  [BASE, 'B', 'Delete row', 'A D E / F G < / H I J', [0, 1]],
  [BASE, 'A', 'Delete row', 'F G < / H I J', [0, 0]],
  // columns
  [BASE, 'C', 'Insert column left', 'A B _ C / ^ D _ E / F G < < / H I _ J', [0, 2]],
  [BASE, 'A', 'Insert column right', 'A _ B C / ^ _ D E / F _ G < / H _ I J', [0, 1]],
  [BASE, 'E', 'Insert column right', 'A B C _ / ^ D E _ / F G < _ / H I J _', [1, 3]],
  [BASE, 'I', 'Insert column right', 'A B _ C / ^ D _ E / F G < < / H I _ J', [3, 2]],
  [BASE, 'G', 'Delete column', 'A / ^ / F / H', [2, 0]],
  [BASE, 'C', 'Delete column', 'A B / ^ D / F G / H I', [0, 1]],
  // a cell spanning both ways
  [BOTH, 'Q', 'Insert column left', 'X < < Y / ^ < < Z / P _ Q R', [2, 1]],
  [BOTH, 'Z', 'Delete row', 'X < Y / P Q R', [1, 2]],
  [BOTH, 'Y', 'Insert row below', 'X < Y / ^ < _ / ^ < Z / P Q R', [1, 2]],
  [BOTH, 'X', 'Delete column', 'Y / Z / R', [0, 0]]
];

for (const [html, at, tool, want, where] of CASES) {
  test(`${tool} in ${at} of ${html === BASE ? 'A B C / ^ D E / F G < / H I J' : 'X < Y / ^ < Z / P Q R'}`, async ({ app: p }) => {
    await start(p, html);
    const before = await shape(p);
    await cellOf(p, at).click();
    await p.click(`#ctxbar [aria-label="${tool}"]`);
    expect(await shape(p)).toBe(want);
    expect(await caret(p)).toEqual(where);
    await p.keyboard.press('Control+z');
    await expect.poll(() => shape(p)).toBe(before);
  });
}

test('header row on and off keeps each cell’s spans, formatting and text', async ({ app: p }) => {
  await start(p, BASE);
  await cellOf(p, 'B').click();
  await p.click('#ctxbar [aria-label="Header row on or off"]');
  const row = () => p.evaluate(() => Array.from(document.querySelector('#editor table').rows[0].cells).map((c) => c.outerHTML));
  expect(await row()).toEqual(['<th rowspan="2" style="text-align: center;">A</th>', '<th>B</th>', '<th>C</th>']);
  expect(await shape(p)).toBe('A B C / ^ D E / F G < / H I J');
  await cellOf(p, 'C').click();
  await p.click('#ctxbar [aria-label="Header row on or off"]');
  expect(await row()).toEqual(['<td rowspan="2" style="text-align: center;">A</td>', '<td>B</td>', '<td>C</td>']);
});

test('a row added above the header row becomes the header', async ({ app: p }) => {
  await start(p, '<table><tbody><tr><th>X</th><th>Y</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
  await cellOf(p, 'X').click();
  await p.click('#ctxbar [aria-label="Insert row above"]');
  expect(await shape(p)).toBe('_ _ / X Y / 1 2');
  expect(await p.evaluate(() => Array.from(document.querySelector('#editor table').rows).map((r) => Array.from(r.cells).map((c) => c.tagName).join(' ')))).toEqual(['TH TH', 'TD TD', 'TD TD']);
});

test('Tab moves through the cells in order, and past the last adds a row', async ({ app: p }) => {
  await start(p, BASE);
  await cellOf(p, 'A').click();
  const seen = [];
  for (let i = 0; i < 9; i++) { seen.push(await caret(p)); await p.keyboard.press('Tab'); }
  expect(seen).toEqual([[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 0], [2, 1], [3, 0], [3, 1]]);
  expect(await caret(p)).toEqual([3, 2]);
  await p.keyboard.press('Tab');
  expect(await shape(p)).toBe('A B C / ^ D E / F G < / H I J / _ _ _');
  expect(await caret(p)).toEqual([4, 0]);
});

test('an edited table with merged cells saves to Word and Markdown in line', async ({ app: p }) => {
  await start(p, BASE);
  await cellOf(p, 'B').click();
  await p.click('#ctxbar [aria-label="Insert row below"]');
  const want = 'A B C / ^ _ _ / ^ D E / F G < / H I J';
  expect(await shape(p)).toBe(want);
  const out = await p.evaluate(async () => {
    const t = document.querySelector('#editor table');
    const root = document.createElement('div');
    root.append(t.cloneNode(true));
    const blob = await NpDocx.export(root, { title: 'T', fontCss: 'Arial', size: 11, lineHeight: 1.15, page: 'letter', margins: 'normal', lang: 'en' });
    const back = document.createElement('div');
    back.innerHTML = (await NpDocx.import(await blob.arrayBuffer())).html;
    const g = NpTables.grid(back.querySelector('table'));
    const word = g.at.map((row, r) => Array.from({ length: g.cols }, (_, c) => {
      const e = row[c];
      return !e ? '.' : e.c < c ? '<' : e.r < r ? '^' : (e.cell.textContent.trim() || '_');
    }).join(' ')).join(' / ');
    return { word, md: NpMarkdown.fromDom(root) };
  });
  expect(out.word).toBe(want);
  expect(out.md.trim()).toBe('| A | B | C |\n| --- | --- | --- |\n|  |  |  |\n|  | D | E |\n| F | G |  |\n| H | I | J |');
});

/* ----- merging and splitting cells ----- */

const NINE = '<table><tbody><tr><td>a</td><td>b</td><td>c</td></tr><tr><td>d</td><td>e</td><td>f</td></tr><tr><td>g</td><td>h</td><td>i</td></tr></tbody></table>';
const NAME = { [NINE]: 'a b c / d e f / g h i', [BASE]: 'A B C / ^ D E / F G < / H I J', [BOTH]: 'X < Y / ^ < Z / P Q R' };
// select from the start of one cell's text to the end of another's
const selectCells = (p, from, to) => p.evaluate(([from, to]) => {
  const cells = Array.from(document.querySelectorAll('#editor td, #editor th'));
  const find = (t) => cells.find((c) => c.textContent.trim() === t);
  const r = document.createRange();
  r.setStart(find(from).firstChild, 0);
  const z = find(to).firstChild;
  r.setEnd(z, z.length);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}, [from, to]);

const MERGES = [
  [NINE, 'a', 'b', 'ab < c / d e f / g h i', [0, 0]],
  [NINE, 'a', 'd', 'ad b c / ^ e f / g h i', [0, 0]],
  [NINE, 'a', 'e', 'abde < c / ^ < f / g h i', [0, 0]],
  [NINE, 'e', 'i', 'a b c / d efhi < / g ^ <', [1, 1]],
  // whole rows: the row left with no cells of its own goes
  [NINE, 'a', 'f', 'abcdef < < / g h i', [0, 0]],
  // rounded out to a rectangle around the cells that span
  [BASE, 'D', 'G', 'A B C / ^ DEG < / F ^ < / H I J', [1, 1]],
  [BASE, 'A', 'B', 'ABD < C / ^ < E / F G < / H I J', [0, 0]],
  [BOTH, 'Q', 'R', 'X < Y / ^ < Z / P QR <', [2, 1]],
  // a cell spanning in from outside takes the whole table
  [BOTH, 'Z', 'Q', 'XYZPQR', [0, 0]]
];
for (const [html, from, to, want, where] of MERGES) {
  test(`Merge cells ${from} to ${to} of ${NAME[html]}`, async ({ app: p }) => {
    await start(p, html);
    const before = await shape(p);
    await cellOf(p, from).click();
    await expect(p.locator('#ctxbar button', { hasText: 'Merge cells' })).toBeDisabled();
    await selectCells(p, from, to);
    await expect(p.locator('#ctxbar button', { hasText: 'Merge cells' })).toBeEnabled();
    await p.locator('#ctxbar button', { hasText: 'Merge cells' }).click();
    expect(await shape(p)).toBe(want);
    expect(await caret(p)).toEqual(where);
    await p.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => shape(p)).toBe(before);
  });
}

test('merged cells keep each one’s text as a paragraph, and stay a header when all were', async ({ app: p }) => {
  await start(p, '<table><tbody><tr><th>Name</th><th><b>Date</b></th></tr><tr><td>x</td><td><br></td></tr></tbody></table>');
  await selectCells(p, 'Name', 'Date');
  await p.locator('#ctxbar button', { hasText: 'Merge cells' }).click();
  expect(await p.evaluate(() => document.querySelector('#editor table tr').innerHTML)).toBe('<th colspan="2"><p>Name</p><p><b>Date</b></p></th>');
  // one cell with text, one empty: the text as it was
  await p.evaluate(() => {
    const [x, empty] = document.querySelectorAll('#editor td');
    const r = document.createRange(); r.setStart(x.firstChild, 0); r.setEnd(empty, empty.childNodes.length);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await p.locator('#ctxbar button', { hasText: 'Merge cells' }).click();
  // (each row now one cell across: the table is one column wide)
  expect(await p.evaluate(() => document.querySelector('#editor table').innerHTML)).toBe('<tbody><tr><th><p>Name</p><p><b>Date</b></p></th></tr><tr><td>x</td></tr></tbody>');
});

test('Firefox’s selection of separate cells merges the same', async ({ app: p, browserName }) => {
  test.skip(browserName !== 'firefox', 'only Firefox selects cells as ranges of their own');
  await start(p, NINE);
  await cellOf(p, 'b').click();
  await p.evaluate(() => {
    const s = getSelection(); s.removeAllRanges();
    for (const t of ['b', 'e']) {
      const cell = Array.from(document.querySelectorAll('#editor td')).find((c) => c.textContent === t);
      const r = document.createRange(); r.selectNode(cell); s.addRange(r);
    }
  });
  await p.locator('#ctxbar button', { hasText: 'Merge cells' }).click();
  expect(await shape(p)).toBe('a be c / d ^ f / g h i');
});

const SPLITS = [
  [NINE, 'e', null, null, 'a b < c / d e _ f / g h < i', [1, 1]],
  [NINE, 'e', 1, 2, 'a b c / d e f / ^ _ ^ / g h i', [1, 1]],
  [NINE, 'e', 3, 2, 'a b < < c / d e _ _ f / ^ _ _ _ ^ / g h < < i', [1, 1]],
  [BOTH, 'X', null, null, 'X _ Y / _ _ Z / P Q R', [0, 0]],
  [BOTH, 'X', 1, 1, 'X < Y / ^ < Z / P Q R', null],
  [BOTH, 'X', 2, 1, 'X _ Y / ^ ^ Z / P Q R', [0, 0]],
  [BASE, 'A', 1, 2, 'A B C / _ D E / F G < / H I J', [0, 0]],
  [BASE, 'G', 3, 1, 'A B C < / ^ D E < / F G _ _ / H I J <', [2, 1]]
];
for (const [html, at, cols, rows, want, where] of SPLITS) {
  test(`Split cell ${at} of ${NAME[html]} into ${cols || 'default'} × ${rows || 'default'}`, async ({ app: p }) => {
    await start(p, html);
    const before = await shape(p);
    await cellOf(p, at).click();
    await p.locator('#ctxbar button', { hasText: 'Split cell' }).click();
    const dlg = p.locator('dialog[open]');
    if (cols) await dlg.locator('#split-cols').fill(String(cols));
    if (rows) await dlg.locator('#split-rows').fill(String(rows));
    await dlg.locator('button', { hasText: /^Split$/ }).click();
    await expect(dlg).toHaveCount(0);
    expect(await shape(p)).toBe(want);
    if (!where) return;
    expect(await caret(p)).toEqual(where);
    await expect(p.locator('#editor')).toContainText(at);
    await p.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => shape(p)).toBe(before);
  });
}

test('merged and split cells save to Word and open again the same', async ({ app: p }) => {
  await start(p, NINE);
  await selectCells(p, 'a', 'e');
  await p.locator('#ctxbar button', { hasText: 'Merge cells' }).click();
  await cellOf(p, 'i').click();
  await p.locator('#ctxbar button', { hasText: 'Split cell' }).click();
  await p.locator('dialog[open] button', { hasText: /^Split$/ }).click();
  const want = 'abde < c < / ^ < f < / g h i _';
  expect(await shape(p)).toBe(want);
  const word = await p.evaluate(async () => {
    const root = document.createElement('div');
    root.append(document.querySelector('#editor table').cloneNode(true));
    const blob = await NpDocx.export(root, { title: 'T', fontCss: 'Arial', size: 11, lineHeight: 1.15, page: 'letter', margins: 'normal', lang: 'en' });
    const back = document.createElement('div');
    back.innerHTML = (await NpDocx.import(await blob.arrayBuffer())).html;
    const g = NpTables.grid(back.querySelector('table'));
    return g.at.map((row, r) => Array.from({ length: g.cols }, (_, c) => {
      const e = row[c];
      return !e ? '.' : e.c < c ? '<' : e.r < r ? '^' : (e.cell.textContent.trim() || '_');
    }).join(' ')).join(' / ');
  });
  expect(word).toBe(want);
});

/* ----- column widths ----- */

const colWidths = (p) => p.evaluate(() => NpTables.widths(document.querySelector('#editor table')));
const near = (got, want) => { expect(got).not.toBeNull(); expect(got.length).toBe(want.length); got.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(0.6)); };
const W253 = '<table><colgroup><col style="width: 20%"><col style="width: 30%"><col style="width: 50%"></colgroup><tbody><tr><td>a</td><td>b</td><td>c</td></tr><tr><td>d</td><td>e</td><td>f</td></tr></tbody></table>';

test('dragging the line between two columns moves it, in one Undo step', async ({ app: p }) => {
  await start(p, NINE);
  const a = await cellOf(p, 'a').boundingBox();
  const t = await p.locator('#editor table').boundingBox();
  await p.mouse.move(a.x + a.width, a.y + a.height / 2);
  await expect(p.locator('#editor')).toHaveClass(/np-col-resize/);
  await p.mouse.down();
  await p.mouse.move(a.x + a.width + t.width * 0.2, a.y + a.height / 2, { steps: 5 });
  await p.mouse.up();
  near(await colWidths(p), [53.33, 13.33, 33.33]);
  await expect(p.locator('#editor')).toHaveText(/abcdefghi/);
  // never past the next column's own width
  await p.mouse.move(a.x + a.width + t.width * 0.2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(t.x + t.width - 2, a.y + a.height / 2, { steps: 5 });
  await p.mouse.up();
  near(await colWidths(p), [63.67, 3, 33.33]);
  await p.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => colWidths(p).then((w) => w && Math.round(w[0]))).toBe(53);
  await p.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => colWidths(p)).toBeNull();
});

test('Column width… sets a column in inches, Even columns puts them back', async ({ app: p }) => {
  await start(p, NINE);
  await cellOf(p, 'b').click();
  await expect(p.locator('#ctxbar button', { hasText: 'Even columns' })).toBeDisabled();
  await p.locator('#ctxbar button', { hasText: 'Column width' }).click();
  const dlg = p.locator('dialog[open]');
  // Letter, 1 inch margins: 6.5 inches of text, a third each
  await expect(dlg.locator('#col-width')).toHaveValue('2.17');
  await dlg.locator('#col-width').fill('1.3');
  await dlg.locator('button', { hasText: 'Apply' }).click();
  await expect.poll(() => colWidths(p)).not.toBeNull();
  near(await colWidths(p), [40, 20, 40]);
  await cellOf(p, 'b').click();
  await p.locator('#ctxbar button', { hasText: 'Even columns' }).click();
  await expect.poll(() => colWidths(p)).toBeNull();
  await p.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => colWidths(p).then((w) => w && Math.round(w[1]))).toBe(20);
});

test('the table tools keep the columns’ widths in step', async ({ app: p }) => {
  // (a dialog's change lands after it closes: wait for the table to have changed)
  const run = async (at, act, n = 3) => {
    await start(p, W253);
    const was = await p.evaluate(() => document.querySelector('#editor table').outerHTML);
    await cellOf(p, at).click();
    await act();
    await expect.poll(() => p.evaluate(() => document.querySelector('#editor table').outerHTML)).not.toBe(was);
    await expect.poll(() => colWidths(p).then((w) => w && w.length)).toBe(n);
    return colWidths(p);
  };
  const tool = (name) => () => p.click(`#ctxbar [aria-label="${name}"]`);
  // a new column as wide as the one beside it, the rest shrinking to fit
  near(await run('b', tool('Insert column right'), 4), [15.38, 23.08, 23.08, 38.46]);
  near(await run('a', tool('Insert column left'), 4), [16.67, 16.67, 25, 41.67]);
  // a deleted column's width shared out
  near(await run('a', tool('Delete column'), 2), [37.5, 62.5]);
  // splitting a cell into two columns halves its column
  near(await run('c', async () => {
    await p.locator('#ctxbar button', { hasText: 'Split cell' }).click();
    await p.locator('dialog[open] button', { hasText: /^Split$/ }).click();
  }, 4), [20, 30, 25, 25]);
  // merging the last two columns all the way down: one column as wide as both
  near(await run('b', async () => {
    await selectCells(p, 'b', 'f');
    await p.locator('#ctxbar button', { hasText: 'Merge cells' }).click();
  }, 2), [20, 80]);
  // rows leave them alone
  near(await run('b', tool('Insert row below')), [20, 30, 50]);
});

test('column widths are kept, checked when stored, and go to Word and back', async ({ app: p }) => {
  await start(p, W253);
  await expect(p.locator('#save-status')).toHaveText(/Saved/);
  await p.reload(); await p.waitForSelector('body.ready');
  near(await colWidths(p), [20, 30, 50]);
  const clean = await p.evaluate(() => {
    const one = (h) => { const d = document.createElement('div'); d.innerHTML = NpSanitize.html(h); return NpTables.widths(d.querySelector('table')); };
    const body = '<tbody><tr><td>a</td><td>b</td></tr></tbody></table>';
    return {
      pixels: one('<table><colgroup><col style="width: 50px"><col style="width: 80px"></colgroup>' + body),
      tooMany: one('<table><colgroup><col style="width: 20%"><col style="width: 30%"><col style="width: 50%"></colgroup>' + body),
      sum: one('<table><colgroup><col style="width: 10%"><col style="width: 30%"></colgroup>' + body),
      tiny: one('<table><colgroup><col style="width: 0.1%"><col style="width: 99.9%"></colgroup>' + body),
      pasted: (() => { const d = document.createElement('div'); d.innerHTML = NpSanitize.html('<table><colgroup><col style="width: 25%"><col style="width: 75%"></colgroup>' + body, { external: true }); return NpTables.widths(d.querySelector('table')); })()
    };
  });
  expect(clean.pixels).toBeNull();
  expect(clean.tooMany).toBeNull();
  expect(clean.sum).toEqual([25, 75]);
  expect(clean.tiny).toEqual([3, 97]);
  expect(clean.pasted).toBeNull();
  // Word: the grid's columns and each cell's width, as shares of 6.5 inches
  const out = await p.evaluate(async () => {
    const root = document.createElement('div');
    root.append(document.querySelector('#editor table').cloneNode(true));
    const blob = await NpDocx.export(root, { title: 'T', fontCss: 'Arial', size: 11, lineHeight: 1.15, page: 'letter', margins: 'normal', lang: 'en' });
    const zip = await NpZip.read(await blob.arrayBuffer());
    const xml = await zip.text('word/document.xml');
    const back = document.createElement('div');
    back.innerHTML = NpSanitize.html((await NpDocx.import(await blob.arrayBuffer())).html);
    return { grid: xml.match(/<w:gridCol w:w="\d+"\/>/g), back: NpTables.widths(back.querySelector('table')) };
  });
  expect(out.grid).toEqual(['<w:gridCol w:w="1872"/>', '<w:gridCol w:w="2808"/>', '<w:gridCol w:w="4680"/>']);
  near(out.back, [20, 30, 50]);
});

test('a table split across printed pages keeps its widths on each', async ({ app: p }) => {
  const rows = Array.from({ length: 70 }, (_, i) => '<tr><td>' + i + '</td><td>row ' + i + '</td></tr>').join('');
  await start(p, '<table><colgroup><col style="width: 15%"><col style="width: 85%"></colgroup><tbody>' + rows + '</tbody></table>');
  await p.evaluate(() => { window.print = () => { window.__printed = 1; }; });
  await p.keyboard.press('ControlOrMeta+p');
  await p.waitForFunction(() => window.__printed > 0);
  const pieces = await p.evaluate(() => Array.from(document.querySelectorAll('#print-sheets table')).map((t) => {
    const c = t.rows[0].cells;
    return Math.round(c[0].getBoundingClientRect().width / t.getBoundingClientRect().width * 100);
  }));
  expect(pieces.length).toBeGreaterThan(1);
  for (const x of pieces) expect(x).toBe(15);
});
