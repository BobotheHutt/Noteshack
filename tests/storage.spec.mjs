import fs from 'node:fs';
import { test, expect, openFile, fixture, saveNow } from './helpers.mjs';

const dbState = (p, id) => p.evaluate(async (id) => {
  const db = await new Promise((r) => { const q = indexedDB.open('notepad-online'); q.onsuccess = () => r(q.result); });
  const get = (s, k) => new Promise((r) => { const q = db.transaction(s).objectStore(s).get(k); q.onsuccess = () => r(q.result); });
  const all = (s) => new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  const rec = id && (await get('docs', id));
  const out = {
    version: db.version, docs: (await all('docs')).length, sources: (await all('sources')).map((s) => s.length),
    recHasSources: !!(rec && rec.sources), items: rec && rec.items.length
  };
  db.close();
  return out;
}, id);

test('a PDF saved the old way (file inside the record) still opens, and moves its file out', async ({ page: p, errors }) => {
  await p.goto('/icon.svg');
  const bytes = [...fs.readFileSync(fixture('letter.pdf'))];
  await p.evaluate(async (bytes) => {
    const db = await new Promise((r) => {
      const q = indexedDB.open('notepad-online', 1);
      q.onupgradeneeded = () => { q.result.createObjectStore('docs', { keyPath: 'id' }); q.result.createObjectStore('versions', { keyPath: 'vid', autoIncrement: true }).createIndex('docId', 'docId'); };
      q.onsuccess = () => r(q.result);
    });
    const tx = db.transaction('docs', 'readwrite');
    tx.objectStore('docs').put({ id: 'legacy1', type: 'pdf', title: 'Legacy', titleAuto: false, created: 1, updated: Date.now(), sources: [new Uint8Array(bytes).buffer], pages: [], items: [], fields: {}, text: '', settings: {} });
    await new Promise((r) => (tx.oncomplete = r));
    db.close();
  }, bytes);
  await p.goto('/'); await p.waitForSelector('body.ready'); await p.waitForSelector('.pdf-page canvas');
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  const bb = await p.locator('.pdf-page').first().boundingBox();
  await p.click('[data-pdf-tool="box"]');
  await p.mouse.move(bb.x + 100, bb.y + 300); await p.mouse.down(); await p.mouse.move(bb.x + 200, bb.y + 360, { steps: 2 }); await p.mouse.up();
  await p.keyboard.press('Escape');
  await saveNow(p);
  expect(await dbState(p, 'legacy1')).toEqual({ version: 2, docs: 1, sources: [1], recHasSources: false, items: 1 });
  await p.reload(); await p.waitForSelector('body.ready'); await p.waitForSelector('.pdf-page canvas');
  await expect(p.locator('.pdf-box')).toHaveCount(1);
  // the backup still carries the PDF itself
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('[data-action="backup"]').click())]);
  const backup = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  const entry = backup.docs.find((d) => d.id === 'legacy1');
  expect(Buffer.from(entry.sources[0], 'base64').equals(fs.readFileSync(fixture('letter.pdf')))).toBe(true);
});

test('adding another PDF, duplicating, deleting', async ({ app: p }) => {
  await openFile(p, 'letter.pdf');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => document.querySelector('[data-action="pdf-add"]').click())]);
  await fc.setFiles(fixture('form.pdf'));
  await expect(p.locator('.pdf-page')).toHaveCount(3);
  await saveNow(p);
  expect((await dbState(p)).sources).toEqual([2]);
  await p.evaluate(() => document.querySelector('[data-action="duplicate"]').click());
  await expect.poll(async () => (await dbState(p)).sources).toEqual([2, 2]);
  await p.reload(); await p.waitForSelector('body.ready'); await p.waitForSelector('.pdf-page canvas');
  await expect(p.locator('.pdf-page')).toHaveCount(3);
  await p.locator('.doc-item.active .doc-del').click({ force: true });
  await p.locator('dialog[open]').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(async () => (await dbState(p)).sources).toEqual([2]);
});

test('Storage shows the downloaded models and fonts, and removes them, keeping documents', async ({ app: p }) => {
  // a model and two fonts, as the app keeps them, and a cache that is not a download
  await p.evaluate(async () => {
    const put = async (cache, url, bytes) => (await caches.open(cache)).put(url, new Response(new Uint8Array(bytes)));
    await put('np-translate-v1', 'https://files.noteshack.org/models/x.gz', 2 * 1048576);
    await put('np-fonts-noto-v1', 'https://files.noteshack.org/fonts/y.gz', 1048576);
    await put('np-fonts-v1', 'https://cdn.jsdelivr.net/z.woff2', 524288);
    await put('np-other', 'https://example.com/keep', 10);
  });
  const docs = await p.locator('.doc-item').count();
  const open = async () => {
    await p.locator('.menu', { has: p.locator('[data-action="storage"]') }).locator('.menu-btn').click();
    await p.click('.menu.open [data-action="storage"]');
  };
  await open();
  const line = p.locator('dialog[open] .downloads');
  await expect(line).toContainText('Downloaded translation models and fonts: 3.5 MB');
  await line.getByRole('button', { name: 'Remove' }).click();
  await expect(line).toHaveText('No translation models or fonts are downloaded.');
  expect(await p.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('np-')))).toEqual(['np-other']);
  await p.keyboard.press('Escape');
  expect(await p.locator('.doc-item').count()).toBe(docs);
  // and About is its own window now
  await p.locator('.menu', { has: p.locator('[data-action="about"]') }).locator('.menu-btn').click();
  await p.click('.menu.open [data-action="about"]');
  await expect(p.locator('dialog[open] h2')).toHaveText('About Noteshack');
});

test('a reminder to back up, once work not backed up is three days old', async ({ app: p }) => {
  const note = p.locator('.backup-note');
  // typing today: noted, but no reminder yet
  await p.locator('#editor').click();
  await p.keyboard.type('Notes for the trip.');
  await expect.poll(() => p.evaluate(() => Number(localStorage.getItem('np.backup.since')))).toBeGreaterThan(Date.now() - 60000);
  await p.reload(); await p.waitForSelector('body.ready');
  await expect(note).toHaveCount(0);
  // five days on: offered
  await p.evaluate(() => localStorage.setItem('np.backup.since', String(Date.now() - 5 * 86400000)));
  await p.reload(); await p.waitForSelector('body.ready');
  await expect(note).toContainText('Your documents are kept only in this browser.');
  // Later: not again for a week
  await note.getByRole('button', { name: 'Later' }).click();
  await expect(note).toHaveCount(0);
  await p.reload(); await p.waitForSelector('body.ready');
  await p.waitForTimeout(500);
  await expect(note).toHaveCount(0);
  await p.evaluate(() => localStorage.setItem('np.backup.later', String(Date.now() - 8 * 86400000)));
  await p.reload(); await p.waitForSelector('body.ready');
  // Back up: the file, and the reminder goes until there is new work
  const [dl] = await Promise.all([p.waitForEvent('download'), note.getByRole('button', { name: 'Back up' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^noteshack-backup-/);
  await expect(note).toHaveCount(0);
  expect(await p.evaluate(() => localStorage.getItem('np.backup.since'))).toBeNull();
  // Later pressed just before a backup does not hold back the next reminder:
  // new work three days old is offered a backup again
  await p.evaluate(() => { localStorage.setItem('np.backup.since', String(Date.now() - 5 * 86400000)); localStorage.setItem('np.backup.laters', '1'); });
  await p.reload(); await p.waitForSelector('body.ready');
  await note.getByRole('button', { name: 'Later' }).click();
  await p.evaluate(() => document.querySelector('[data-action="backup"]').click());
  await expect(p.locator('#toast')).toContainText('Backup downloaded');
  expect(await p.evaluate(() => [localStorage.getItem('np.backup.later'), localStorage.getItem('np.backup.laters')])).toEqual([null, null]);
  await p.evaluate(() => localStorage.setItem('np.backup.since', String(Date.now() - 4 * 86400000)));
  await p.reload(); await p.waitForSelector('body.ready');
  await expect(note).toHaveCount(1);
});

test('backup reminders: Later waits longer each time; they can be turned off, and on again', async ({ app: p }) => {
  const note = p.locator('.backup-note');
  const DAY = 86400000;
  const at = async (since, later, laters) => {
    await p.evaluate(([a, b, c]) => { localStorage.setItem('np.backup.since', String(Date.now() - a)); localStorage.setItem('np.backup.later', String(Date.now() - b)); localStorage.setItem('np.backup.laters', String(c)); }, [since, later, laters]);
    await p.reload(); await p.waitForSelector('body.ready');
    await p.waitForTimeout(300);
  };
  // after one Later: a week; after two: two weeks; after three or more: four
  await at(30 * DAY, 8 * DAY, 1); await expect(note).toHaveCount(1);
  await at(30 * DAY, 8 * DAY, 2); await expect(note).toHaveCount(0);
  await at(30 * DAY, 15 * DAY, 2); await expect(note).toHaveCount(1);
  await at(30 * DAY, 15 * DAY, 5); await expect(note).toHaveCount(0);
  await at(30 * DAY, 29 * DAY, 5); await expect(note).toHaveCount(1);
  // Don't remind me: gone, and the switch in Storage says so
  await note.getByRole('button', { name: 'Don’t remind me' }).click();
  await expect(p.locator('#toast')).toContainText('No more reminders');
  await at(60 * DAY, 60 * DAY, 0); await expect(note).toHaveCount(0);
  await p.evaluate(() => document.querySelector('[data-action="storage"]').click());
  const sw = p.locator('#remind-backup');
  await expect(sw).not.toBeChecked();
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(p.locator('#warn-slow')).toBeChecked();
  await p.keyboard.press('Escape');
  await at(60 * DAY, 60 * DAY, 0); await expect(note).toHaveCount(1);
});

test('a job in progress says how long it has left', async ({ page: p }) => {
  await p.goto('/'); await p.waitForSelector('body.ready');
  const said = await p.evaluate(() => {
    let now = 1e12;
    Date.now = () => now;
    const t = NpDevice.timer();
    const out = [t(0)];
    now += 2000; out.push(t(0.1)); // too soon to tell
    now += 8000; out.push(t(0.2)); // 10 s for a fifth: 40 s to go
    now += 50000; out.push(t(0.5)); // 60 s for half: a minute to go
    out.push(t(0)); // a new stage: timed afresh
    now += 1000; out.push(t(0.01));
    return out;
  });
  expect(said).toEqual(['', '', 'Less than a minute left', 'About 1 minute left', '', '']);
});
