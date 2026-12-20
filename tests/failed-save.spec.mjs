// A save that fails (storage full, or blocked) never leaves a document with
// its changes only in memory: leaving it asks first, a backup takes it as it
// is, and a PDF's pages read in the background are saved before it is left.
import fs from 'node:fs';
import { test, expect, openFile } from './helpers.mjs';

// storage writes fail as when it is full, until put back
const breakStorage = (p) => p.evaluate(() => {
  window.__put = window.__put || NpStore.putDoc;
  NpStore.putDoc = () => Promise.reject(new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
});
const fixStorage = (p) => p.evaluate(() => { NpStore.putDoc = window.__put; });

const ed = (p) => p.locator('#editor');
const dialog = (p) => p.locator('dialog[open]');

// two documents: "Alpha" (open, typed in) and "Beta" (in the list)
async function twoDocs(p) {
  await p.click('#editor');
  await p.keyboard.type('Beta text');
  await expect(p.locator('#save-status')).toHaveText('Saved in Noteshack');
  await p.evaluate(() => document.querySelector('[data-action="new"]').click());
  await expect(p.locator('.doc-item')).toHaveCount(2);
  await p.click('#editor');
  await p.keyboard.type('Alpha text');
  await expect(p.locator('#save-status')).toHaveText('Saved in Noteshack');
}

test('a document whose save failed is not left: switching asks, and Try again saves it once storage works', async ({ app: p }) => {
  await twoDocs(p);
  await breakStorage(p);
  await p.keyboard.type(' and words not saved');
  await expect(p.locator('#save-status')).toHaveText('Not saved');
  await p.locator('.doc-item', { hasText: 'Beta' }).locator('.doc-open, button').first().click();
  await expect(dialog(p)).toContainText('could not be saved in this browser');
  await expect(dialog(p)).toContainText('Storage is full');
  // still trying: it stays where it is
  await dialog(p).getByRole('button', { name: 'Try again' }).click();
  await expect(dialog(p)).toContainText('could not be saved');
  await dialog(p).getByRole('button', { name: 'Close' }).click();
  await expect(ed(p)).toContainText('and words not saved');
  // New asks too
  await p.evaluate(() => document.querySelector('[data-action="new"]').click());
  await expect(dialog(p)).toContainText('could not be saved');
  // storage works again: Try again saves it, then New goes on
  await fixStorage(p);
  await dialog(p).getByRole('button', { name: 'Try again' }).click();
  await expect(p.locator('.doc-item')).toHaveCount(3);
  await p.reload(); await p.waitForSelector('body.ready');
  await p.locator('.doc-item', { hasText: 'Alpha' }).locator('.doc-open, button').first().click();
  await expect(ed(p)).toContainText('Alpha text and words not saved');
});

test('Download a copy keeps the changes in a file; Leave them unsaved goes back to what was stored', async ({ app: p }) => {
  await twoDocs(p);
  await breakStorage(p);
  await p.keyboard.type(' and more');
  await expect(p.locator('#save-status')).toHaveText('Not saved');
  await p.locator('.doc-item', { hasText: 'Beta' }).locator('.doc-open, button').first().click();
  const [dl] = await Promise.all([p.waitForEvent('download'), dialog(p).getByRole('button', { name: 'Download a copy' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/\.docx$/);
  expect(fs.statSync(await dl.path()).size).toBeGreaterThan(1000);
  // asked again, now that a copy is safe
  await expect(dialog(p)).toContainText('could not be saved');
  await dialog(p).getByRole('button', { name: 'Leave them unsaved' }).click();
  await expect(ed(p)).toContainText('Beta text');
  await fixStorage(p);
  await p.locator('.doc-item', { hasText: 'Alpha' }).locator('.doc-open, button').first().click();
  await expect(ed(p)).toHaveText('Alpha text');
});

test('a backup takes the open document as it is, even when storing it failed', async ({ app: p }) => {
  await twoDocs(p);
  await breakStorage(p);
  await p.keyboard.type(' only in memory');
  await expect(p.locator('#save-status')).toHaveText('Not saved');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('[data-action="backup"]').click())]);
  const backup = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  expect(backup.docs.map((d) => d.text).join('\n')).toContain('Alpha text only in memory');
  expect(backup.docs).toHaveLength(2);
});

test('pages of a scan read in the background are kept when another document is opened', async ({ app: p }) => {
  await openFile(p, 'scan10.pdf');
  await p.click('label[for="pdf-readall"]');
  // more pages read than the first batch (those are saved anyway, with the
  // language found on the first):
  // switch at once, before the background save is due
  const readPages = () => p.evaluate(() => [...document.querySelectorAll('.pdf-page')].filter((pg) => pg.querySelector('.pdf-conv')).length);
  await expect.poll(readPages, { timeout: 240000 }).toBeGreaterThan(3);
  const n = await p.evaluate(() => {
    const k = [...document.querySelectorAll('.pdf-page')].filter((pg) => pg.querySelector('.pdf-conv')).length;
    document.querySelector('[data-action="new"]').click();
    return k;
  });
  await expect(p.locator('#editor')).toBeVisible();
  await expect(p.locator('#save-status')).toHaveText('Saved in Noteshack');
  const read = await p.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('notepad-online'); q.onsuccess = () => r(q.result); });
    const all = await new Promise((r) => { const q = db.transaction('docs').objectStore('docs').getAll(); q.onsuccess = () => r(q.result); });
    db.close();
    const d = all.find((x) => x.type === 'pdf');
    return Object.keys(d.ocr || {}).length;
  });
  expect(read).toBeGreaterThanOrEqual(n);
});
