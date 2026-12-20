import { test, expect, openFile, newestDoc, fixture } from './helpers.mjs';

// a downloaded PDF, opened again in the app: what it reads as
async function reopen(p, dl, name) {
  const file = test.info().outputPath(name);
  await dl.saveAs(file);
  await p.setInputFiles('#file-open', file);
  await p.waitForSelector('.pdf-page canvas');
  await p.waitForTimeout(800);
  return newestDoc(p, name.replace(/\.pdf$/, ''));
}

test('a typed PDF: edit its text, and the download carries the change', async ({ app: p }) => {
  await openFile(p, 'letter.pdf');
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  // a PDF with no scanned page has no use for reading
  await expect(p.locator('#pdf-readall-wrap')).toBeHidden();
  await p.click('[data-pdf-tool="edit"]');
  await p.locator('.pdf-target[aria-label^="Edit: Total due"]').first().click();
  const box = p.locator('.pdf-textbox.editing');
  await expect(box).toContainText('Total due: $450.00');
  await p.evaluate(() => { const n = document.querySelector('.pdf-textbox.editing'); n.textContent = 'Total due: $512.00'; });
  await p.keyboard.press('Escape');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  const doc = await reopen(p, dl, 'letter-out.pdf');
  expect(doc.pages).toBe(2);
  expect(doc.text).toContain('$512.00');
  expect(doc.text).not.toContain('$450.00');
});

test('boxes and notes, with undo and redo', async ({ app: p }) => {
  await openFile(p, 'letter.pdf');
  const bb = await p.locator('.pdf-page').first().boundingBox();
  await p.click('[data-pdf-tool="box"]');
  await p.mouse.move(bb.x + 100, bb.y + 400); await p.mouse.down(); await p.mouse.move(bb.x + 220, bb.y + 470, { steps: 3 }); await p.mouse.up();
  await expect(p.locator('.pdf-box')).toHaveCount(1);
  await p.click('[data-pdf-tool="text"]');
  await p.mouse.click(bb.x + bb.width * 0.5, bb.y + bb.height * 0.6);
  await p.keyboard.type('A note added here'); await p.keyboard.press('Escape');
  await p.click('[data-pdf="undo"]');
  await p.click('[data-pdf="undo"]');
  await expect(p.locator('.pdf-box')).toHaveCount(0);
  await p.click('[data-pdf="redo"]');
  await expect(p.locator('.pdf-box')).toHaveCount(1);
  await p.click('[data-pdf="redo"]');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  const doc = await reopen(p, dl, 'notes-out.pdf');
  expect(doc.text).toContain('A note added here');
});

test('filling a form', async ({ app: p }) => {
  await p.setInputFiles('#file-open', fixture('form.pdf'));
  await p.waitForSelector('.pdf-field');
  await p.locator('input.pdf-field[type=text]').fill('Jane Q. Public');
  await p.locator('input.pdf-field[type=text]').press('Tab');
  await p.locator('input.pdf-field[type=checkbox]').check();
  await p.locator('select.pdf-field').selectOption('Green');
  await p.locator('input.pdf-field[type=radio]').nth(1).check();
  await p.waitForTimeout(500);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  await reopen(p, dl, 'form-out.pdf');
  await expect(p.locator('input.pdf-field[type=text]')).toHaveValue('Jane Q. Public');
  await expect(p.locator('input.pdf-field[type=checkbox]')).toBeChecked();
  await expect(p.locator('select.pdf-field')).toHaveValue('Green');
  await expect(p.locator('input.pdf-field[type=radio]').nth(1)).toBeChecked();
});

test('pages: rotate, add a blank page', async ({ app: p }) => {
  await openFile(p, 'letter.pdf');
  await p.click('.menu-btn:text("Pages")'); await p.click('[data-action="pdf-rotate"][data-arg="1"]');
  await p.waitForTimeout(800);
  await p.evaluate(() => document.querySelector('[data-action="pdf-blank"]').click());
  await expect(p.locator('.pdf-page')).toHaveCount(3);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  const doc = await reopen(p, dl, 'pages-out.pdf');
  expect(doc.pages).toBe(3);
});

// Some PDFs set a page's size, crop box, turn and fonts once, on the group of
// pages it is in, not on the page itself. Saving puts the pages back in their
// new order: each keeps what it took from its group.
test('pages that take their size, turn and fonts from their group keep them when saved', async ({ app: p }) => {
  // where a page's text sits on it, as a share of its width and height
  const textAt = async (text) => {
    const page = await p.locator('.pdf-page').first().boundingBox();
    await p.click('[data-pdf-tool="edit"]');
    const t = await p.locator(`.pdf-target[aria-label^="Edit: ${text}"]`).first().boundingBox();
    await p.click('[data-pdf-tool="select"]');
    return [(t.x - page.x) / page.width, (t.y - page.y) / page.height];
  };
  // where the page's ink is, as shares of its width and height (its text runs sideways here)
  const inkAt = () => p.evaluate(() => {
    const c = document.querySelector('.pdf-page canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      if (d[(y * c.width + x) * 4] < 128) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    return [x0 / c.width, y0 / c.height, x1 / c.width, y1 / c.height];
  });
  const shape = async () => { const b = await p.locator('.pdf-page').first().boundingBox(); return b.width / b.height; };
  await openFile(p, 'grouped.pdf');
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  // the crop box (280 × 480 points), turned a quarter: wider than tall
  const wide = 480 / 280;
  expect(await shape()).toBeCloseTo(wide, 1);
  await p.waitForTimeout(500);
  const before = await inkAt();

  // saved as it is
  let [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  let doc = await reopen(p, dl, 'grouped-same.pdf');
  expect(doc.pages).toBe(2);
  expect(doc.text).toContain('PageOne');
  expect(doc.text).toContain('PageTwo');
  expect(await shape()).toBeCloseTo(wide, 1);
  await p.waitForTimeout(500);
  const after = await inkAt();
  for (let i = 0; i < 4; i++) expect(after[i]).toBeCloseTo(before[i], 2);

  // the second page moved first, the other deleted, and a note added
  await p.locator('.pdf-thumb').nth(1).locator('[data-icon="up"]').click();
  await p.locator('.pdf-thumb').nth(1).locator('[data-icon="trash"]').click();
  const dlg = p.locator('dialog[open]');
  if (await dlg.count()) await dlg.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(p.locator('.pdf-page')).toHaveCount(1);
  const bb = await p.locator('.pdf-page').first().boundingBox();
  await p.click('[data-pdf-tool="text"]');
  await p.mouse.click(bb.x + bb.width * 0.2, bb.y + bb.height * 0.75);
  await p.keyboard.type('Added note'); await p.keyboard.press('Escape');
  const note = await p.locator('.pdf-textbox', { hasText: 'Added note' }).boundingBox();
  const noteAt = [(note.x - bb.x) / bb.width, (note.y - bb.y) / bb.height];
  [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  doc = await reopen(p, dl, 'grouped-changed.pdf');
  expect(doc.pages).toBe(1);
  expect(doc.text).toContain('PageTwo');
  expect(doc.text).not.toContain('PageOne');
  expect(doc.text).toContain('Added note');
  expect(await shape()).toBeCloseTo(wide, 1);
  const saved = await textAt('Added note');
  expect(saved[0]).toBeCloseTo(noteAt[0], 1);
  expect(saved[1]).toBeCloseTo(noteAt[1], 1);
});
