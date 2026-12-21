// Back up all documents, and restore: a document to a line, written and read
// a document at a time, so a large library is never one piece of text;
// older one-line backups still restore; storage filling up stops a restore
// cleanly, and restoring the same file again picks up where it stopped. And
// version history, which a backup does not carry.
import fs from 'node:fs';
import { test, expect, openFile } from './helpers.mjs';

const dialog = (p) => p.locator('dialog[open]');
const saved = (p) => expect(p.locator('#save-status')).toHaveText('Saved in Noteshack');

async function backup(p) {
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('[data-action="backup"]').click())]);
  return fs.readFileSync(await dl.path(), 'utf8');
}
const restore = (p, text) => p.setInputFiles('#file-backup', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });

// every document gone, as in a new browser
async function emptyBrowser(p) {
  await p.evaluate(async () => { for (const d of await NpStore.allDocs()) await NpStore.deleteDoc(d.id); });
  await p.reload();
  await p.waitForSelector('body.ready');
}

const all = (p) => p.evaluate(async () => {
  const docs = await NpStore.allDocs();
  return Promise.all(docs.map(async (d) => ({ title: d.title, type: d.type, html: d.html, text: d.text, rotate: d.pages && d.pages[0].rotate, sources: d.type === 'pdf' ? ((await NpStore.getSources(d)) || []).map((s) => s.byteLength) : null })));
});

test('a backup is a document to a line, and restores them all; again, they are already here', async ({ app: p }) => {
  await p.click('#editor');
  await p.keyboard.type('Plain and ');
  await p.keyboard.press('Control+b');
  await p.keyboard.type('bold');
  await saved(p);
  await openFile(p, 'letter.pdf');
  await p.click('.menu-btn:text("Pages")');
  await p.click('[data-action="pdf-rotate"][data-arg="1"]');
  await expect.poll(async () => (await all(p)).find((d) => d.type === 'pdf').rotate).toBe(90);
  const before = await all(p);

  const text = await backup(p);
  await expect(p.locator('#toast')).toContainText('Backup downloaded (2 documents)');
  // still JSON, as before
  const data = JSON.parse(text);
  expect(data.app).toBe('notepad-online');
  expect(data.docs).toHaveLength(2);
  // laid out a document to a line
  const lines = text.trimEnd().split('\n');
  expect(lines).toHaveLength(4);
  expect(lines[0]).toMatch(/^\{"app":"notepad-online".*"docs":\[$/);
  expect(lines[3]).toBe(']}');
  expect(JSON.parse(lines[1].replace(/,$/, '')).id).toBe(data.docs[0].id);

  await emptyBrowser(p);
  await restore(p, text);
  await expect(p.locator('#toast')).toContainText('Restored 2 documents');
  const after = await all(p);
  for (const d of before) {
    const r = after.find((x) => x.type === d.type && x.text === d.text);
    expect(r, d.type).toBeTruthy();
    expect(r.html).toBe(d.html);
    expect(r.rotate).toBe(d.rotate);
    expect(r.sources).toEqual(d.sources);
  }
  expect(after.find((d) => d.type !== 'pdf' && d.text).html).toMatch(/<(strong|b)>bold<\/(strong|b)>|font-weight: ?(bold|700)/);
  // the PDF opens from what was restored
  await p.locator('.doc-item', { hasText: 'PDF' }).locator('.doc-open').click();
  await p.waitForSelector('.pdf-page canvas');

  await restore(p, text);
  await expect(p.locator('#toast')).toContainText('Restored 0 documents (2 already here)');
});

test('an older backup, all on one line, still restores; a line that cannot be read is counted', async ({ app: p }) => {
  await p.click('#editor');
  await p.keyboard.type('Kept in an old backup');
  await saved(p);
  const text = await backup(p);
  await emptyBrowser(p);
  // as older versions wrote it
  await restore(p, JSON.stringify(JSON.parse(text)));
  await expect(p.locator('#toast')).toContainText('Restored 1 document');
  expect((await all(p)).map((d) => d.text)).toContain('Kept in an old backup');

  await emptyBrowser(p);
  const lines = text.trimEnd().split('\n');
  await restore(p, [lines[0], '{"id": broken,', lines[1], lines[2]].join('\n'));
  await expect(p.locator('#toast')).toContainText('Restored 1 document');
  await expect(p.locator('#toast')).toContainText('1 document could not be restored.');

  await restore(p, 'not a backup at all');
  await expect(p.locator('#toast')).toContainText('That is not a Noteshack backup file.');
});

test('storage filling up stops a restore, says so, and the same file picks up where it stopped', async ({ app: p }) => {
  for (const words of ['First note', 'Second note', 'Third note']) {
    if (words !== 'First note') {
      await p.evaluate(() => document.querySelector('[data-action="new"]').click());
      await expect(p.locator('#editor')).toHaveText('');
    }
    await p.click('#editor');
    await p.keyboard.type(words);
    await saved(p);
  }
  const text = await backup(p);
  await emptyBrowser(p);
  // room for one more document
  await p.evaluate(() => {
    const put = NpStore.putDoc;
    let room = 1;
    window.__put = put;
    NpStore.putDoc = (d) => (room-- > 0 ? put(d) : Promise.reject(new DOMException('The quota has been exceeded.', 'QuotaExceededError')));
  });
  await restore(p, text);
  await expect(p.locator('#toast')).toContainText('Storage is full, so restoring stopped after 1 document.');
  await expect(p.locator('#toast')).toContainText('restore the same file again');
  expect((await all(p)).filter((d) => d.text)).toHaveLength(1);
  await p.evaluate(() => { NpStore.putDoc = window.__put; });
  await restore(p, text);
  await expect(p.locator('#toast')).toContainText('Restored 2 documents (1 already here)');
  expect((await all(p)).map((d) => d.text).filter(Boolean).sort()).toEqual(['First note', 'Second note', 'Third note']);
});

test('version history: a save is a restore point, restoring one brings it back, and Undo puts back what was there', async ({ app: p }) => {
  const save = () => Promise.all([p.waitForEvent('download'), p.keyboard.press('Control+s')]);
  await p.click('#editor');
  await p.keyboard.type('First draft');
  await save();
  await p.keyboard.press('Control+a');
  await p.keyboard.type('Second draft');
  await save();
  await p.evaluate(() => document.querySelector('[data-action="history"]').click());
  const items = dialog(p).locator('.hist-item');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Saved by you');
  await items.nth(1).click();
  await expect(dialog(p).locator('.hist-preview')).toHaveText('First draft');
  await dialog(p).getByRole('button', { name: 'Restore this version' }).click();
  await expect(p.locator('#editor')).toHaveText('First draft');
  await expect(p.locator('#toast')).toContainText('Version restored');
  await saved(p);
  expect((await all(p))[0].text).toBe('First draft');
  // what was there before is a restore point too
  await p.evaluate(() => document.querySelector('[data-action="history"]').click());
  await expect(dialog(p).locator('.hist-item')).toHaveCount(3);
  await expect(dialog(p).locator('.hist-item').first()).toContainText('Before restoring');
  await p.keyboard.press('Escape');
  await expect(dialog(p)).toHaveCount(0);
  await p.click('#editor');
  await p.keyboard.press('Control+z');
  await expect(p.locator('#editor')).toHaveText('Second draft');
});
