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
