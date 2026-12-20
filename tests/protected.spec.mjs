// Protected PDFs (js/protect.js): a password to open one is asked for, and
// what its author's marks forbid stays forbidden, page by page, in the file
// Noteshack keeps and in every file it saves. The test files are made by
// tests/global-setup.mjs with qpdf: "secret" opens the locked ones, "ownerpw"
// is every owner password.
import fs from 'node:fs';
import { test, expect, openFile, fixture } from './helpers.mjs';

// the stored document with this title: whether each of its files is encrypted
const stored = (p, title) => p.evaluate(async (title) => {
  const db = await new Promise((r) => { const q = indexedDB.open('notepad-online'); q.onsuccess = () => r(q.result); });
  const all = await new Promise((r) => { const q = db.transaction('docs').objectStore('docs').getAll(); q.onsuccess = () => r(q.result); });
  const d = all.find((x) => x.title === title);
  const sources = d && (d.sources || await new Promise((r) => { const q = db.transaction('sources').objectStore('sources').get(d.id); q.onsuccess = () => r(q.result); }));
  db.close();
  return d && { pages: d.pages.length, items: d.items.length, encrypted: sources.map((b) => /\/Encrypt\b/.test(new TextDecoder('latin1').decode(new Uint8Array(b)))) };
}, title);

// a downloaded file: whether it is encrypted, and what it allows (PDF.js reads it)
async function downloaded(p, dl) {
  const bytes = [...(await fs.promises.readFile(await dl.path()))];
  return p.evaluate(async (b) => {
    await NpPdf.libs();
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(b) }).promise;
    const got = await doc.getPermissions();
    const perms = got && Array.from(got);
    const F = pdfjsLib.PermissionFlag;
    const out = { pages: doc.numPages, marked: !!perms, copy: !perms || perms.includes(F.COPY), print: !perms || perms.includes(F.PRINT), modify: !perms || perms.includes(F.MODIFY_CONTENTS) };
    let text = '';
    for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' ') + '\n';
    out.text = text;
    await doc.loadingTask.destroy();
    return out;
  }, bytes);
}

const dialog = (p) => p.locator('dialog[open]');
const closeDialog = (p) => dialog(p).getByRole('button', { name: 'Close', exact: true }).last().click();
const download = (p) => Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]).then(([dl]) => dl);

test('a PDF whose author allows nothing: it opens to read, nothing changes it, and its marks go with it', async ({ app: p }) => {
  await openFile(p, 'marked.pdf');
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  const prot = p.locator('#pdf-toolbar [data-pdf="marks"]');
  await expect(prot).toBeVisible();
  for (const t of ['edit', 'text', 'highlight', 'whiteout', 'draw', 'box']) await expect(p.locator(`[data-pdf-tool="${t}"]`)).toHaveClass(/marked-off/);
  // a tool says why, and stays off (greyed, but it can still be clicked)
  await p.click('[data-pdf-tool="edit"]', { force: true });
  await expect(dialog(p)).toContainText('doesn’t allow changes');
  await expect(dialog(p)).toContainText('Not allowed');
  await closeDialog(p);
  await expect(p.locator('[data-pdf-tool="select"]')).toHaveClass(/\bon\b/);
  // printing, copying, turning a page: each says why
  for (const [act, says] of [['print', 'doesn’t allow printing'], ['pdf-copy-text', 'copied'], ['pdf-delete-page', 'pages to be moved']]) {
    await p.evaluate((a) => document.querySelector(`[data-action="${a}"]`).click(), act);
    await expect(dialog(p)).toContainText(says);
    await closeDialog(p);
  }
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  // kept as it came, protected
  expect((await stored(p, 'marked')).encrypted).toEqual([true]);
  // and saved with the same marks
  const out = await downloaded(p, await download(p));
  expect(out).toMatchObject({ pages: 2, marked: true, copy: false, print: false, modify: false });
  expect(out.text).toContain('Invoice 1042');
});

test('a protected form whose author allows only filling it in', async ({ app: p }) => {
  await p.setInputFiles('#file-open', fixture('marked-form.pdf'));
  await p.waitForSelector('.pdf-field');
  await expect(p.locator('#pdf-toolbar [data-pdf="marks"]')).toBeVisible();
  await expect(p.locator('[data-pdf-tool="box"]')).toHaveClass(/marked-off/);
  const name = p.locator('input.pdf-field[type=text]');
  await expect(name).toBeEnabled();
  await name.fill('Jane Q. Public');
  await name.press('Tab');
  await p.locator('input.pdf-field[type=checkbox]').check();
  await p.waitForTimeout(500);
  const dl = await download(p);
  const out = await downloaded(p, dl);
  expect(out).toMatchObject({ marked: true, copy: false, modify: false });
  // opened again: the form is filled in, and still protected
  const file = test.info().outputPath('form-filled.pdf');
  await dl.saveAs(file);
  await p.setInputFiles('#file-open', file);
  await p.waitForSelector('.pdf-field');
  await expect(p.locator('input.pdf-field[type=text]')).toHaveValue('Jane Q. Public');
  await expect(p.locator('input.pdf-field[type=checkbox]')).toBeChecked();
  await expect(p.locator('#pdf-toolbar [data-pdf="marks"]')).toBeVisible();
});

test('a PDF locked with a password: a wrong one is said, the right one opens it, and the copy kept is unlocked', async ({ app: p }) => {
  await p.setInputFiles('#file-open', fixture('locked-letter.pdf'));
  await expect(dialog(p)).toContainText('“locked-letter” is locked with a password', { timeout: 30000 });
  await expect(dialog(p)).toContainText('keeps an unlocked copy on this device');
  await dialog(p).locator('input[type=password]').fill('nope');
  await dialog(p).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(dialog(p)).toContainText('That password is not right');
  await dialog(p).locator('input[type=password]').fill('secret');
  await dialog(p).getByRole('button', { name: 'Open', exact: true }).click();
  await p.waitForSelector('.pdf-page canvas');
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  await expect(p.locator('#pdf-toolbar [data-pdf="marks"]')).toBeHidden();
  expect((await stored(p, 'locked-letter')).encrypted).toEqual([false]);
  // it edits and saves like any other
  const bb = await p.locator('.pdf-page').first().boundingBox();
  await p.click('[data-pdf-tool="text"]');
  await p.mouse.click(bb.x + bb.width * 0.5, bb.y + bb.height * 0.6);
  await p.keyboard.type('Unlocked note'); await p.keyboard.press('Escape');
  const out = await downloaded(p, await download(p));
  expect(out.marked).toBe(false);
  expect(out.text).toContain('Unlocked note');
});

test('Cancel on the password leaves everything as it was', async ({ app: p }) => {
  const before = await p.locator('.doc-item').count();
  await p.setInputFiles('#file-open', fixture('locked.pdf'));
  await expect(dialog(p)).toContainText('is locked with a password', { timeout: 30000 });
  await dialog(p).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog(p)).toHaveCount(0);
  await expect(p.locator('#save-status')).toHaveText('Saved in Noteshack');
  await expect(p.locator('.doc-item')).toHaveCount(before);
});

test('a locked PDF with marks keeps them without its password; its owner password lifts them', async ({ app: p }) => {
  await p.setInputFiles('#file-open', fixture('locked-marked.pdf'));
  await dialog(p).locator('input[type=password]').fill('secret');
  await dialog(p).getByRole('button', { name: 'Open', exact: true }).click();
  await p.waitForSelector('.pdf-page canvas');
  const prot = p.locator('#pdf-toolbar [data-pdf="marks"]');
  await expect(prot).toBeVisible();
  // changing it is allowed here; printing is not
  await expect(p.locator('[data-pdf-tool="edit"]')).not.toHaveClass(/marked-off/);
  expect((await stored(p, 'locked-marked')).encrypted).toEqual([true]);
  // opened again from storage: no password asked, the marks still there
  await p.reload();
  await p.waitForSelector('.pdf-page canvas');
  await expect(dialog(p)).toHaveCount(0);
  await expect(prot).toBeVisible();
  // the copy kept has no owner password anyone knows: the original file's works
  await prot.click();
  await expect(dialog(p)).toContainText('Printing');
  await dialog(p).locator('input[type=password]').fill('ownerpw');
  await dialog(p).getByRole('button', { name: 'Lift limits' }).click();
  await expect(dialog(p)).toContainText('open the original file again');
  await closeDialog(p);
  await expect(prot).toBeVisible();
  // the original, opened with its owner password: nothing restricted
  await p.setInputFiles('#file-open', { name: 'owners-copy.pdf', mimeType: 'application/pdf', buffer: fs.readFileSync(fixture('locked-marked.pdf')) });
  await dialog(p).locator('input[type=password]').fill('ownerpw');
  await dialog(p).getByRole('button', { name: 'Open', exact: true }).click();
  await expect.poll(() => stored(p, 'owners-copy')).toMatchObject({ encrypted: [false] });
  await expect(prot).toBeHidden();
});

test('the owner password lifts the marks of a PDF that opens freely', async ({ app: p }) => {
  await openFile(p, 'marked.pdf');
  const prot = p.locator('#pdf-toolbar [data-pdf="marks"]');
  await prot.click();
  await dialog(p).locator('input[type=password]').fill('wrong');
  await dialog(p).getByRole('button', { name: 'Lift limits' }).click();
  await expect(dialog(p)).toContainText('not this PDF’s owner password');
  await dialog(p).locator('input[type=password]').fill('ownerpw');
  await dialog(p).getByRole('button', { name: 'Lift limits' }).click();
  await expect(p.locator('#toast')).toContainText('The limits are lifted');
  await expect(prot).toBeHidden();
  await expect(p.locator('[data-pdf-tool="edit"]')).not.toHaveClass(/marked-off/);
  expect((await stored(p, 'marked')).encrypted).toEqual([false]);
});

test('pages added from protected files: allowed ones come in, their marks stay on their own pages', async ({ app: p }) => {
  await openFile(p, 'letter.pdf');
  // encrypted, restricting nothing: added as a plain file
  await p.setInputFiles('#pdf-add-input', fixture('open-encrypted.pdf'));
  await expect(p.locator('.pdf-page')).toHaveCount(4);
  // its author forbids taking its pages: refused
  await p.setInputFiles('#pdf-add-input', fixture('marked.pdf'));
  await expect(p.locator('#toast')).toContainText('doesn’t allow its pages to be added');
  await expect(p.locator('.pdf-page')).toHaveCount(4);
  // no copying or changing its content (a memo, signed by the Office of Facilities):
  // added, and those pages obey it
  await p.setInputFiles('#pdf-add-input', fixture('marked-copy.pdf'));
  await expect(p.locator('.pdf-page')).toHaveCount(5);
  await expect(p.locator('#pdf-toolbar [data-pdf="marks"]')).toBeVisible();
  // the tool works on the letter's own pages, not on the marked ones
  await expect(p.locator('[data-pdf-tool="edit"]')).not.toHaveClass(/marked-off/);
  await p.click('[data-pdf-tool="edit"]');
  await p.locator('.pdf-target[aria-label^="Edit: Signed: Office"]').click();
  await expect(dialog(p)).toContainText('doesn’t allow changes');
  await expect(dialog(p)).toContainText('Some pages of this PDF');
  await closeDialog(p);
  await p.locator('.pdf-page').first().locator('.pdf-target[aria-label^="Edit: Total due"]').click();
  await expect(p.locator('.pdf-textbox.editing')).toBeVisible();
  await p.keyboard.press('Escape');
  // copying the whole document's text: not allowed
  await p.evaluate(() => document.querySelector('[data-action="translate"]').click());
  await expect(dialog(p)).toContainText('copied');
  await closeDialog(p);
  // the saved file carries the marks of the pages it holds
  const out = await downloaded(p, await download(p));
  expect(out).toMatchObject({ pages: 5, marked: true, copy: false, modify: false, print: true });
});

test('a protected PDF kept by an older version is opened, and one that restricts nothing is kept unlocked', async ({ app: p }) => {
  // stored as older versions kept it: encrypted, with no password to open it
  await p.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    const now = Date.now();
    await NpStore.putDoc({ id: 'olderprotected', title: 'older', titleAuto: false, created: now, updated: now, lastVersion: 0, words: 0, goal: 0, settings: NpRecords.pageSettings({}), type: 'pdf', sources: [bytes],
      pages: [{ uid: 'pa', src: 0, index: 0, rotate: 0 }, { uid: 'pb', src: 0, index: 1, rotate: 0 }], pageCount: 2, items: [], fields: {}, text: '' });
  }, fs.readFileSync(fixture('open-encrypted.pdf')).toString('base64'));
  await p.reload();
  await p.locator('.doc-item', { hasText: 'older' }).click();
  await p.waitForSelector('.pdf-page canvas');
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  await expect(p.locator('#pdf-toolbar [data-pdf="marks"]')).toBeHidden();
  await expect.poll(async () => (await stored(p, 'older')).encrypted, { timeout: 20000 }).toEqual([false]);
});
