// A text document prints as pages the app lays out (js/pages.js), with its
// header, footer and page numbers from Page setup: nothing lost or doubled
// where a page breaks, lists and tables going on, the same in each browser.
import { test, expect } from './helpers.mjs';

async function start(p, html) {
  await p.click('#editor');
  await p.evaluate((h) => {
    const ed = document.querySelector('#editor');
    ed.innerHTML = h;
    ed.dispatchEvent(new InputEvent('input'));
  }, html);
}

// Page setup's header, footer and numbers
async function setEdges(p, { header, headerAlign, footer, footerAlign, numbers, style, firstOff }) {
  await p.evaluate(() => document.querySelector('[data-action="page-setup"]').click());
  const dlg = p.locator('dialog[open]');
  await expect(dlg.locator('#ps-header')).toBeVisible();
  if (header != null) await dlg.locator('#ps-header').fill(header);
  if (headerAlign) await dlg.locator('#ps-header-align').selectOption(headerAlign);
  if (footer != null) await dlg.locator('#ps-footer').fill(footer);
  if (footerAlign) await dlg.locator('#ps-footer-align').selectOption(footerAlign);
  if (numbers != null) await dlg.locator('#ps-numbers').selectOption(numbers);
  if (style) await dlg.locator('#ps-number-style').selectOption(style);
  if (firstOff != null) await dlg.locator('#ps-first-off').setChecked(firstOff);
  await dlg.locator('button', { hasText: 'Apply' }).click();
  await expect(dlg).toHaveCount(0);
}

// Print, with the printer left out: the laid-out pages stay to be looked at
async function printPages(p) {
  await p.evaluate(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  await p.keyboard.press('ControlOrMeta+p');
  await p.waitForFunction(() => window.__printed > 0);
  return p.evaluate(() => {
    // shown (still off screen), so their text can be read
    document.querySelector('#print-sheets').style.visibility = 'visible';
    return Array.from(document.querySelectorAll('#print-sheets .np-sheet')).map((pg) => {
    const body = pg.querySelector('.np-sheet-body');
    const b = body.getBoundingClientRect();
    // whatever shows, inside the page's text area
    const over = Array.from(body.querySelectorAll('*')).some((n) => n.getClientRects().length && n.getBoundingClientRect().bottom > b.bottom + 1 && n.getBoundingClientRect().height > 0);
    const edge = (w) => { const e = pg.querySelector('.page-edge.' + w); return e ? Array.from(e.children).map((c) => c.textContent) : null; };
    return { text: body.innerText, html: body.innerHTML, over, top: edge('top'), bottom: edge('bottom') };
    });
  });
}

const words = (s) => s.replace(/\s+/g, ' ').trim();

test('a long document: pages full, nothing lost or doubled, header and numbers on each but the first', async ({ app: p }) => {
  const paras = Array.from({ length: 60 }, (_, i) => '<p>Paragraph ' + (i + 1) + ' starts here and runs on for a while, long enough to take up several lines of the page, so that some of them are split between two pages where the page ends. ' + 'More words. '.repeat(i % 7 * 3) + 'Words, words and words ' + (i + 1) + ' end.</p>');
  await start(p, '<h1>Report</h1>' + paras.join(''));
  await setEdges(p, { header: 'Quarterly report', headerAlign: 'left', numbers: 'bottom-center', style: 'n-of', firstOff: true });
  // the editor shows them faintly
  await expect(p.locator('#page > .page-edge.top')).toContainText('Quarterly report');
  await expect(p.locator('#page > .page-edge.bottom')).toContainText('Page # of #');
  const pages = await printPages(p);
  expect(pages.length).toBeGreaterThan(4);
  const n = pages.length;
  expect(pages.every((pg) => !pg.over)).toBe(true);
  // every word once, in order
  const all = await p.evaluate(() => document.querySelector('#editor').innerText);
  expect(words(pages.map((pg) => pg.text).join(' '))).toBe(words(all));
  // a paragraph went on to the next page
  expect(pages.slice(0, -1).some((pg, i) => !/end\.\s*$/.test(pg.text.trim()) && !/^Paragraph/.test(pages[i + 1].text.trim()))).toBe(true);
  expect(pages[0].top).toBeNull();
  expect(pages[0].bottom).toBeNull();
  pages.slice(1).forEach((pg, i) => {
    expect(pg.top).toEqual(['Quarterly report', '', '']);
    expect(pg.bottom).toEqual(['', 'Page ' + (i + 2) + ' of ' + n, '']);
  });
});

test('lists number on across pages, tables repeat their header row, page breaks start a page', async ({ app: p }) => {
  const items = Array.from({ length: 70 }, (_, i) => '<li>Item number ' + (i + 1) + '</li>').join('');
  const rows = Array.from({ length: 70 }, (_, i) => '<tr><td>Row ' + (i + 1) + '</td><td>value ' + (i + 1) + '</td></tr>').join('');
  await start(p, '<ol>' + items + '</ol><hr class="page-break"><p>After the break</p><table><tbody><tr><th>Name</th><th>Value</th></tr>' + rows + '</tbody></table>');
  await setEdges(p, { footer: 'Draft', footerAlign: 'right', numbers: 'bottom-left', style: 'n' });
  const pages = await printPages(p);
  expect(pages.every((pg) => !pg.over)).toBe(true);
  // the list: each page goes on from the number the last stopped at
  const lists = await p.evaluate(() => Array.from(document.querySelectorAll('#print-sheets .np-sheet-body > ol')).map((ol) => [ol.start || 1, ol.children.length]));
  expect(lists.length).toBeGreaterThan(1);
  for (let i = 1; i < lists.length; i++) expect(lists[i][0]).toBe(lists[i - 1][0] + lists[i - 1][1]);
  expect(lists.reduce((t, l) => t + l[1], 0)).toBe(70);
  // the page break: the text after it starts a page
  expect(pages.some((pg) => pg.text.trim().startsWith('After the break'))).toBe(true);
  // the table: every row once, the header row on each page it is on
  const tables = await p.evaluate(() => Array.from(document.querySelectorAll('#print-sheets .np-sheet-body > table')).map((t) => Array.from(t.rows).map((r) => r.cells[0].textContent)));
  expect(tables.length).toBeGreaterThan(1);
  tables.forEach((t) => expect(t[0]).toBe('Name'));
  expect(tables.flatMap((t) => t.slice(1))).toEqual(Array.from({ length: 70 }, (_, i) => 'Row ' + (i + 1)));
  pages.forEach((pg, i) => expect(pg.bottom).toEqual([String(i + 1), '', 'Draft']));
});

test('with nothing set, a document prints as pages with no header or footer', async ({ app: p }) => {
  await start(p, '<p>Just one line.</p>');
  await expect(p.locator('#page > .page-edge')).toHaveCount(0);
  const pages = await printPages(p);
  expect(pages.length).toBe(1);
  expect(pages[0].top).toBeNull();
  expect(pages[0].bottom).toBeNull();
  expect(pages[0].text.trim()).toBe('Just one line.');
});

test('a paragraph longer than a page goes on over several, keeping its bold; pictures and checklists stay whole', async ({ app: p }) => {
  const long = '<p>' + Array.from({ length: 900 }, (_, i) => (i % 9 === 4 ? '<b>bold words ' + i + ' run across here</b>' : 'word' + i)).join(' ') + '</p>';
  const pic = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; const g = c.getContext('2d'); g.fillStyle = '#4a86e8'; g.fillRect(0, 0, 300, 200); return c.toDataURL(); });
  const check = '<ul class="checklist">' + Array.from({ length: 40 }, (_, i) => '<li data-checked="' + (i % 2 ? 'true' : 'false') + '">Task ' + (i + 1) + '</li>').join('') + '</ul>';
  await start(p, long + '<p><img src="' + pic + '" alt=""></p>' + check);
  await setEdges(p, { numbers: 'top-right', style: 'page-n' });
  const pages = await printPages(p);
  expect(pages.length).toBeGreaterThan(2);
  expect(pages.every((pg) => !pg.over)).toBe(true);
  const all = await p.evaluate(() => document.querySelector('#editor').innerText);
  expect(words(pages.map((pg) => pg.text).join(' '))).toBe(words(all));
  // the long paragraph was cut between lines: the first page ends inside it
  expect(pages[0].text.trim()).not.toMatch(/word899$/);
  // bold stays bold on both sides of a page break
  const bold = await p.evaluate(() => Array.from(document.querySelectorAll('#print-sheets b')).map((b) => b.textContent).join(' '));
  const boldWas = await p.evaluate(() => Array.from(document.querySelectorAll('#editor b')).map((b) => b.textContent).join(' '));
  expect(words(bold)).toBe(words(boldWas));
  // one picture, whole; every task once, ticked as it was
  expect(await p.evaluate(() => document.querySelectorAll('#print-sheets img').length)).toBe(1);
  const tasks = await p.evaluate(() => Array.from(document.querySelectorAll('#print-sheets ul.checklist > li')).map((li) => li.textContent + ':' + li.dataset.checked));
  expect(tasks).toEqual(Array.from({ length: 40 }, (_, i) => 'Task ' + (i + 1) + ':' + (i % 2 ? 'true' : 'false')));
  pages.forEach((pg, i) => expect(pg.top).toEqual(['', '', 'Page ' + (i + 1)]));
});

test('landscape: the page turns wide in the editor and when printed, and stays so', async ({ app: p }) => {
  const paras = Array.from({ length: 30 }, (_, i) => '<p>Line ' + (i + 1) + ' of a wide document, with enough words in it to wrap across the page.</p>').join('');
  await start(p, paras);
  const portrait = await printPages(p);
  await p.evaluate(() => { document.getElementById('print-sheets').remove(); });
  await p.evaluate(() => document.querySelector('[data-action="page-setup"]').click());
  const dlg = p.locator('dialog[open]');
  await dlg.locator('label.radio', { hasText: 'Landscape' }).click();
  await dlg.locator('button', { hasText: 'Apply' }).click();
  await expect(dlg).toHaveCount(0);
  // the page is wider than tall, and the browser prints it that way
  const size = await p.evaluate(() => { const r = document.getElementById('page').getBoundingClientRect(); return [r.width, getComputedStyle(document.getElementById('page')).getPropertyValue('--paper-h')]; });
  expect(size[1].trim()).toBe('8.5in');
  expect(await p.evaluate(() => document.getElementById('page-rule').textContent)).toBe('@page { size: letter landscape; margin: 0; }');
  const wide = await printPages(p);
  const box = await p.evaluate(() => { const r = document.querySelector('#print-sheets .np-sheet').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  expect(box).toEqual([1056, 816]);
  // shorter pages: more of them, every word still there once
  expect(wide.length).toBeGreaterThan(portrait.length);
  expect(words(wide.map((pg) => pg.text).join(' '))).toBe(words(portrait.map((pg) => pg.text).join(' ')));
  await expect(p.locator('#save-status')).toHaveText(/Saved/);
  await p.reload(); await p.waitForSelector('body.ready');
  expect(await p.evaluate(() => document.getElementById('page-rule').textContent)).toBe('@page { size: letter landscape; margin: 0; }');
});
