// One document open in two tabs: a tab never goes on from an old copy. Back
// in a tab (or with it in view when the other saves), the latest is loaded;
// with changes there not yet saved, it asks first.
import { test, expect, openFile } from './helpers.mjs';

const ed = (p) => p.locator('#editor');
const dialog = (p) => p.locator('dialog[open]');
const saved = (p) => expect(p.locator('#save-status')).toHaveText('Saved in Noteshack');

// storage writes fail, as when it is full, until put back: changes stay unsaved
const breakStorage = (p) => p.evaluate(() => {
  window.__put = window.__put || NpStore.putDoc;
  NpStore.putDoc = () => Promise.reject(new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
});
const fixStorage = (p) => p.evaluate(() => { NpStore.putDoc = window.__put; });

// the stored record of a document, straight from IndexedDB
const stored = (p, id) => p.evaluate(async (id) => {
  const db = await new Promise((r) => { const q = indexedDB.open('notepad-online'); q.onsuccess = () => r(q.result); });
  const d = await new Promise((r) => { const q = db.transaction('docs').objectStore('docs').get(id); q.onsuccess = () => r(q.result); });
  db.close();
  return d ? { text: d.text, rotate: d.pages && d.pages[0].rotate } : null;
}, id);
const openId = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('np.settings')).lastDoc);

// a second tab on the same document, as when Noteshack is opened again
async function secondTab(context, pdf) {
  const b = await context.newPage();
  const errors = [];
  b.on('pageerror', (e) => errors.push(e.message));
  await b.addInitScript(() => { window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined; });
  await b.goto('/');
  await b.waitForSelector('body.ready');
  if (pdf) await b.waitForSelector('.pdf-page canvas');
  return { b, errors };
}

async function typedDoc(a, context) {
  await a.click('#editor');
  await a.keyboard.type('Alpha');
  await saved(a);
  const { b, errors } = await secondTab(context);
  await expect(ed(b)).toHaveText('Alpha');
  return { b, errors, id: await openId(a) };
}

test('a tab with nothing unsaved goes on from the latest, with no question', async ({ app: a, context }) => {
  const { b, errors, id } = await typedDoc(a, context);
  await a.click('#editor');
  await a.keyboard.press('End');
  await a.keyboard.type(' more');
  await saved(a);
  await expect(ed(b)).toHaveText('Alpha more');
  await expect(b.locator('#toast')).toContainText('Updated from another tab');
  await expect(dialog(b)).toHaveCount(0);
  // its own typing goes on from there: nothing of the other tab's is lost
  await b.click('#editor');
  await b.keyboard.press('Control+End');
  await b.keyboard.type(' from B');
  await saved(b);
  expect((await stored(a, id)).text).toBe('Alpha more from B');
  await expect(ed(a)).toHaveText('Alpha more from B');
  // and back in a tab that is already the latest, nothing happens
  await a.evaluate(() => window.dispatchEvent(new Event('focus')));
  await a.waitForTimeout(300);
  await expect(dialog(a)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a tab with changes not saved asks: Keep editing here replaces the other tab’s', async ({ app: a, context }) => {
  const { b, errors, id } = await typedDoc(a, context);
  await breakStorage(b);
  await b.click('#editor');
  await b.keyboard.press('Control+End');
  await b.keyboard.type(' B');
  await expect(b.locator('#save-status')).toHaveText('Not saved');
  await a.click('#editor');
  await a.keyboard.press('End');
  await a.keyboard.type(' A');
  await saved(a);
  await expect(dialog(b)).toContainText('A newer version was saved in another tab');
  await expect(dialog(b)).toContainText('replaces the other one');
  await dialog(b).getByRole('button', { name: 'Keep editing here' }).click();
  await expect(ed(b)).toHaveText('Alpha B');
  // not asked again for the same save
  await b.evaluate(() => window.dispatchEvent(new Event('focus')));
  await b.waitForTimeout(300);
  await expect(dialog(b)).toHaveCount(0);
  await fixStorage(b);
  await b.click('#editor');
  await b.keyboard.press('Control+End');
  await b.keyboard.type('!');
  await saved(b);
  expect((await stored(a, id)).text).toBe('Alpha B!');
  // the other tab, with nothing unsaved, follows
  await expect(ed(a)).toHaveText('Alpha B!');
  expect(errors.filter((e) => !/quota/i.test(e))).toEqual([]);
});

test('a tab with changes not saved asks: Load the latest drops them', async ({ app: a, context }) => {
  const { b, errors, id } = await typedDoc(a, context);
  await breakStorage(b);
  await b.click('#editor');
  await b.keyboard.press('Control+End');
  await b.keyboard.type(' B');
  await expect(b.locator('#save-status')).toHaveText('Not saved');
  await a.click('#editor');
  await a.keyboard.press('End');
  await a.keyboard.type(' A');
  await saved(a);
  await expect(dialog(b)).toContainText('loses the changes made here');
  await dialog(b).getByRole('button', { name: 'Load the latest' }).click();
  await expect(ed(b)).toHaveText('Alpha A');
  await fixStorage(b);
  await expect(b.locator('#save-status')).toHaveText('Saved in Noteshack');
  expect((await stored(a, id)).text).toBe('Alpha A');
  expect(errors.filter((e) => !/quota/i.test(e))).toEqual([]);
});

test('a document deleted in another tab keeps the changes not yet saved here', async ({ app: a, context }) => {
  await a.click('#editor');
  await a.keyboard.type('Other');
  await saved(a);
  await a.evaluate(() => document.querySelector('[data-action="new"]').click());
  await expect(a.locator('.doc-item')).toHaveCount(2);
  const { b, errors, id } = await typedDoc(a, context);
  await breakStorage(b);
  await b.click('#editor');
  await b.keyboard.press('Control+End');
  await b.keyboard.type(' kept');
  await expect(b.locator('#save-status')).toHaveText('Not saved');
  await a.locator('.doc-item.active .doc-del').click();
  await dialog(a).getByRole('button', { name: 'Delete' }).click();
  await expect(a.locator('.doc-item')).toHaveCount(1);
  await expect(b.locator('#toast')).toContainText('Your changes here are kept');
  await expect(ed(b)).toHaveText('Alpha kept');
  await fixStorage(b);
  await b.keyboard.type('!');
  await saved(b);
  expect((await stored(a, id)).text).toBe('Alpha kept!');
  // the first tab lists it again
  await expect(a.locator('.doc-item')).toHaveCount(2);
  expect(errors.filter((e) => !/quota/i.test(e))).toEqual([]);
});

test('a PDF in a tab with nothing unsaved goes on from the latest', async ({ app: a, context }) => {
  await openFile(a, 'letter.pdf');
  await saved(a);
  const id = await openId(a);
  const { b, errors } = await secondTab(context, true);
  await a.click('.menu-btn:text("Pages")');
  await a.click('[data-action="pdf-rotate"][data-arg="1"]');
  await expect.poll(async () => (await stored(a, id)).rotate).toBe(90);
  await expect(b.locator('#toast')).toContainText('Updated from another tab');
  await b.waitForSelector('.pdf-page canvas');
  // turned again here: from the latest, so both turns are kept
  await b.click('.menu-btn:text("Pages")');
  await b.click('[data-action="pdf-rotate"][data-arg="1"]');
  await expect.poll(async () => (await stored(a, id)).rotate).toBe(180);
  expect(errors).toEqual([]);
});

// Storage itself between tabs: a newer Noteshack upgrading the database, a
// connection the browser drops, and an old tab holding on to it.

test('a newer Noteshack upgrading storage in another tab: this one keeps saving, and offers the new version', async ({ app: a }) => {
  await a.click('#editor');
  await a.keyboard.type('Before');
  await saved(a);
  const id = await openId(a);
  // as a newer release would: a higher version, a store added
  await a.evaluate(() => new Promise((resolve, reject) => {
    const q = indexedDB.open('notepad-online', 3);
    q.onupgradeneeded = () => q.result.createObjectStore('extra');
    q.onsuccess = () => { q.result.close(); resolve(); };
    q.onerror = () => reject(q.error);
  }));
  await expect(a.locator('.update-note')).toContainText('A new version of Noteshack is ready.');
  await a.click('#editor');
  await a.keyboard.press('Control+End');
  await a.keyboard.type(' and after');
  await saved(a);
  expect((await stored(a, id)).text).toBe('Before and after');
  await expect(dialog(a)).toHaveCount(0);
});

test('storage the browser lets go of is opened again, and the save goes through', async ({ page: a }) => {
  // the page's own connections, to close one as the browser would
  await a.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    window.__dbs = [];
    IDBFactory.prototype.open = function (...args) {
      const q = open.apply(this, args);
      q.addEventListener('success', () => window.__dbs.push(q.result));
      return q;
    };
    window.showSaveFilePicker = undefined;
  });
  await a.goto('/');
  await a.waitForSelector('body.ready');
  await a.click('#editor');
  await a.keyboard.type('Kept');
  await saved(a);
  const id = await openId(a);
  // closed under it (Safari's "connection lost"), with and without being told
  for (const told of [false, true]) {
    await a.evaluate((told) => { const d = window.__dbs[window.__dbs.length - 1]; d.close(); if (told) d.dispatchEvent(new Event('close')); }, told);
    await a.click('#editor');
    await a.keyboard.press('Control+End');
    await a.keyboard.type(told ? ' twice' : ' once');
    await saved(a);
  }
  expect((await stored(a, id)).text).toBe('Kept once twice');
  await expect(dialog(a)).toHaveCount(0);
});

test('an old tab holding storage: the new one waits, says so, and never falls back to memory', async ({ app: a, context }) => {
  // a connection that does not let go when asked, as a frozen tab's
  await a.evaluate(() => new Promise((r) => { const q = indexedDB.open('notepad-online'); q.onsuccess = () => { window.__held = q.result; r(); }; }));
  const b = await context.newPage();
  // the new tab is a newer release: it asks for a higher version
  await b.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, v) { return v === 2 ? open.call(this, name, 3) : open.apply(this, arguments); };
  });
  await b.goto('/');
  await expect(b.locator('.store-note')).toContainText('Close other Noteshack tabs to finish updating.');
  await expect(b.locator('body.ready')).toHaveCount(0);
  await a.evaluate(() => window.__held.close());
  await b.waitForSelector('body.ready');
  await expect(b.locator('.store-note')).toHaveCount(0);
  expect(await b.evaluate(() => NpStore.persistent)).toBe(true);
  await expect(b.locator('#save-status')).toHaveText('Saved in Noteshack');
});
