// Line and paragraph spacing: the toolbar's menu and dialog for the selected
// paragraphs (one Undo step), Page setup's space after each paragraph, and
// both kept through a reload, Save as Word and printing.
import fs from 'node:fs';
import { test, expect, saveAsType } from './helpers.mjs';

async function start(p, html) {
  await p.click('#editor');
  await p.evaluate((h) => {
    const ed = document.querySelector('#editor');
    ed.innerHTML = h;
    ed.dispatchEvent(new InputEvent('input'));
  }, html);
}

// select from the start of one paragraph to the end of another (0-based)
const selectParas = (p, a, b) => p.evaluate(([a, b]) => {
  const ps = document.querySelectorAll('#editor > p');
  const r = document.createRange();
  r.setStart(ps[a].firstChild, 0);
  r.setEnd(ps[b].firstChild, ps[b].firstChild.length);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  document.dispatchEvent(new Event('selectionchange'));
}, [a, b]);
const styles = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#editor > p')).map((e) => e.getAttribute('style') || ''));
const menu = async (p, item) => {
  await p.click('[data-action="spacing-menu"]');
  await p.locator('.spacing-pop button', { hasText: item }).click();
};

test('the spacing menu sets line and paragraph spacing on the selected paragraphs, in one Undo step', async ({ app: p }) => {
  await start(p, '<p>One</p><p>Two</p><p>Three</p><p>Four</p>');
  await selectParas(p, 1, 2);
  await menu(p, 'Add space after paragraph');
  expect(await styles(p)).toEqual(['', 'margin-bottom: 12pt;', 'margin-bottom: 12pt;', '']);
  await menu(p, 'Double');
  expect(await styles(p)).toEqual(['', 'margin-bottom: 12pt; line-height: 2;', 'margin-bottom: 12pt; line-height: 2;', '']);
  // the menu shows what the paragraph has
  await p.click('[data-action="spacing-menu"]');
  await expect(p.locator('.spacing-pop button.on')).toHaveText('Double');
  await expect(p.locator('.spacing-pop button', { hasText: 'Remove space after paragraph' })).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.locator('#editor')).toHaveText('OneTwoThreeFour');
  await p.keyboard.press('ControlOrMeta+z');
  expect(await styles(p)).toEqual(['', 'margin-bottom: 12pt;', 'margin-bottom: 12pt;', '']);
  await p.keyboard.press('ControlOrMeta+z');
  expect(await styles(p)).toEqual(['', '', '', '']);
  await expect(p.locator('#editor')).toHaveText('OneTwoThreeFour');
  // Redo puts it back; typing after it, Undo takes the typing back first
  await p.click('#toolbar [data-arg="redo"]');
  expect(await styles(p)).toEqual(['', 'margin-bottom: 12pt;', 'margin-bottom: 12pt;', '']);
  await p.evaluate(() => { const t = document.querySelectorAll('#editor > p')[3].firstChild; const r = document.createRange(); r.setStart(t, 4); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await p.keyboard.type(' more');
  // (how much typing one Undo takes back is the browser's own)
  for (let i = 0; i < 6 && (await p.locator('#editor').textContent()) !== 'OneTwoThreeFour'; i++) await p.keyboard.press('ControlOrMeta+z');
  await expect(p.locator('#editor')).toHaveText('OneTwoThreeFour');
  expect(await styles(p)).toEqual(['', 'margin-bottom: 12pt;', 'margin-bottom: 12pt;', '']);
  await p.click('#toolbar [data-arg="undo"]');
  expect(await styles(p)).toEqual(['', '', '', '']);

  // exact points in the dialog; an empty field is the document's own
  await selectParas(p, 0, 0);
  await menu(p, 'Spacing options');
  const dlg = p.locator('dialog[open]');
  await dlg.locator('#sp-before').fill('18');
  await dlg.locator('#sp-after').fill('6');
  await dlg.locator('#sp-line').selectOption('1.5');
  await dlg.locator('button', { hasText: 'Apply' }).click();
  await expect.poll(async () => (await styles(p))[0]).toBe('margin-top: 18pt; margin-bottom: 6pt; line-height: 1.5;');
  await selectParas(p, 0, 0);
  await menu(p, 'Spacing options');
  await expect(dlg.locator('#sp-before')).toHaveValue('18');
  await dlg.locator('#sp-before').fill('');
  await dlg.locator('#sp-line').selectOption('');
  await dlg.locator('button', { hasText: 'Apply' }).click();
  await expect.poll(async () => (await styles(p))[0]).toBe('margin-bottom: 6pt;');

  // kept through a reload
  await expect(p.locator('#save-status')).toHaveText(/Saved/);
  await p.reload(); await p.waitForSelector('body.ready');
  expect((await styles(p))[0]).toBe('margin-bottom: 6pt;');
});

test('Page setup’s space after each paragraph: shown, printed and saved as Word', async ({ app: p }) => {
  await start(p, '<p>First paragraph.</p><p style="margin-bottom: 0pt;">Second, with none.</p><p>Third.</p><ul><li>An item</li></ul>');
  const gap = () => p.evaluate(() => { const ps = document.querySelectorAll('#editor > p'); return Math.round(ps[1].getBoundingClientRect().top - ps[0].getBoundingClientRect().bottom); });
  expect(await gap(p)).toBe(0);
  await p.evaluate(() => document.querySelector('[data-action="page-setup"]').click());
  const dlg = p.locator('dialog[open]');
  await dlg.locator('label.radio', { hasText: '12 pt' }).click();
  await dlg.locator('button', { hasText: 'Apply' }).click();
  await expect(dlg).toHaveCount(0);
  expect(await gap(p)).toBe(16);
  // the paragraph's own spacing wins
  expect(await p.evaluate(() => { const ps = document.querySelectorAll('#editor > p'); return Math.round(ps[2].getBoundingClientRect().top - ps[1].getBoundingClientRect().bottom); })).toBe(0);

  // printed pages have it too
  await p.evaluate(() => { window.print = () => { window.__printed = 1; }; });
  await p.keyboard.press('ControlOrMeta+p');
  await p.waitForFunction(() => window.__printed > 0);
  expect(await p.evaluate(() => { const ps = document.querySelectorAll('#print-sheets .np-sheet-body > p'); return Math.round(ps[1].getBoundingClientRect().top - ps[0].getBoundingClientRect().bottom); })).toBe(16);
  await p.evaluate(() => document.getElementById('print-sheets').remove());

  // Word: 12 pt after each paragraph with none of its own, not list items
  const dl = await saveAsType(p, 'docx');
  const file = test.info().outputPath('spaced.docx');
  await dl.saveAs(file);
  const xml = await p.evaluate(async (b) => (await NpZip.read(new Uint8Array(b).buffer)).text('word/document.xml'), [...fs.readFileSync(file)]);
  const paras = xml.match(/<w:p>.*?<\/w:p>/g);
  expect(paras[0]).toContain('<w:spacing w:after="240"/>');
  expect(paras[1]).toContain('<w:spacing w:after="0"/>');
  expect(paras[2]).toContain('<w:spacing w:after="240"/>');
  expect(paras[3]).not.toContain('w:after="240"');
  // and it opens with the same space between them
  await p.setInputFiles('#file-open', file);
  await expect(p.locator('#editor')).toContainText('Second, with none.');
  expect(await gap(p)).toBe(16);
});
