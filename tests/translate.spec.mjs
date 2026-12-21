// Translating a document into a copy, on this computer, and checking it.
import { test, expect, openFile, newestDoc } from './helpers.mjs';

// The models come from the tests' stand-in for files.noteshack.org (which
// answers only noteshack.org). In the test tool's WebKit, requests from a
// page the offline cache controls skip the stand-in, so the cache is left out.
test.use({ remote: true, serviceWorkers: 'block' });

const LETTER = '<h1>The meeting</h1>' +
  '<p>The council meeting will be held next <b>Tuesday</b> in the main hall.</p>' +
  '<ul><li>Bring your <a href="https://example.com/">invitation</a> to the door.</li></ul>' +
  '<p>Press the red button to start the machine, then run <code>npm start</code> again.</p>';

async function openHtml(p, name, html) {
  await p.setInputFiles('#file-open', { name, mimeType: 'text/html', buffer: Buffer.from('<!doctype html><title>x</title>' + html) });
  // the file's own words, not the blank document there before it
  await expect(p.locator('#doc-title')).toHaveValue(name.replace(/\.html$/, ''));
  await expect(p.locator('#editor')).toContainText(html.replace(/<[^>]+>/g, '').slice(0, 12));
}

async function translate(p, into, { engine, keep } = {}) {
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  await dlg.getByRole('radio', { name: new RegExp('^' + into) }).check();
  if (engine) await dlg.locator('input[name="tr-engine"][value="' + engine + '"]').check();
  if (keep != null) await dlg.getByLabel('Leave these as they are').fill(keep);
  await dlg.getByRole('button', { name: 'Translate' }).click();
}

test('a document becomes a translated copy, formatting kept, checked paragraph by paragraph', async ({ app: p }) => {
  test.setTimeout(240000);
  await openHtml(p, 'Letter.html', LETTER);
  await translate(p, 'Spanish', { keep: 'red button' });
  // the copy opens, in Spanish, with the original left alone
  await expect(p.locator('#doc-title')).toHaveValue(/\(Spanish\)$/, { timeout: 180000 });
  await expect(p.locator('.doc-item')).toHaveCount(2);
  const ed = p.locator('#editor');
  await expect(ed.locator('h1')).toHaveText(/reunión/i);
  await expect(ed.locator('b')).toHaveText('martes');
  await expect(ed.locator('a[href="https://example.com/"]')).toHaveCount(1);
  await expect(ed.locator('code')).toHaveText('npm start');
  await expect(ed).toContainText('red button'); // left as it is
  await expect(p.locator('#sb-lang')).toHaveText('Spanish');
  // every paragraph is marked until checked
  const review = p.locator('#review');
  await expect(review).toBeVisible();
  await expect(p.locator('#review-count')).toHaveText('4 paragraphs to check');
  await ed.locator('h1').click();
  await expect(p.locator('#review-orig')).toHaveText('The meeting');
  await review.getByRole('button', { name: 'Looks right' }).click();
  await expect(p.locator('#review-count')).toHaveText('3 paragraphs to check');
  await expect(ed.locator('h1[data-np-tr]')).toHaveCount(0);
  // the marks and originals are kept with the document
  await p.waitForTimeout(1200);
  await p.reload(); await p.waitForSelector('body.ready');
  await expect(p.locator('#review-count')).toHaveText('3 paragraphs to check');
  // change the original, translate again
  await ed.locator('li').click();
  await expect(p.locator('#review-orig')).toContainText('Bring your invitation');
  await p.locator('#review-orig').evaluate((o) => { o.querySelector('a').textContent = 'ticket'; o.dispatchEvent(new InputEvent('input', { bubbles: true })); });
  await review.getByRole('button', { name: 'Translate again' }).click();
  await expect(ed.locator('li')).not.toContainText('invitación', { timeout: 60000 });
  await expect(ed.locator('li a[href="https://example.com/"]')).toHaveCount(1);
  // Done: the marks go
  await review.getByRole('button', { name: 'Done' }).click();
  await p.locator('dialog[open]').getByRole('button', { name: 'Done' }).click();
  await expect(review).toBeHidden();
  await expect(ed.locator('[data-np-tr]')).toHaveCount(0);
  // the original is as it was
  await p.locator('.doc-item', { hasText: 'Letter' }).filter({ hasNotText: 'Spanish' }).first().click();
  await expect(ed.locator('h1')).toHaveText('The meeting');
  await expect(review).toBeHidden();
});

test('more languages: Croatian into Japanese, through English, then into Spanish', async ({ app: p }) => {
  test.setTimeout(240000);
  await openHtml(p, 'Pismo.html', '<p>Nova <b>knjižnica</b> otvara se u ponedjeljak.</p>');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  await dlg.getByLabel('Translate from').selectOption('hr');
  await dlg.getByRole('radio', { name: /^Japanese/ }).check();
  // Noteshack's own, which says formatting does not come through into Japanese
  await expect(dlg.locator('input[name="tr-engine"][value="ours"]')).toBeChecked();
  await expect(dlg).toContainText('Into this language, formatting inside a paragraph (bold, links) is not kept.');
  await dlg.getByRole('radio', { name: /^Spanish/ }).check();
  await expect(dlg).toContainText('Keeps bold, links and other formatting.');
  await dlg.getByRole('radio', { name: /^Japanese/ }).check();
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#doc-title')).toHaveValue(/\(Japanese\)$/, { timeout: 180000 });
  await expect(p.locator('#editor p')).toContainText('図書館');
  // another pair afterwards: the engine starts afresh with its models
  await p.locator('.doc-item', { hasText: 'Pismo' }).filter({ hasNotText: 'Japanese' }).first().click();
  await expect(p.locator('#editor p')).toContainText('knjižnica');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  await dlg.getByLabel('Translate from').selectOption('hr');
  await dlg.getByRole('radio', { name: /^Spanish/ }).check();
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#doc-title')).toHaveValue(/\(Spanish\)$/, { timeout: 180000 });
  await expect(p.locator('#editor b')).toHaveText(/biblioteca/i);
});

test('a model is downloaded once and kept', async ({ app: p }) => {
  test.setTimeout(240000);
  let fetched = 0;
  p.on('request', (r) => { if (r.url().startsWith('https://files.noteshack.org/')) fetched++; });
  await openHtml(p, 'Short.html', '<p>The weather is lovely today, so we are going for a long walk.</p>');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  await dlg.getByRole('radio', { name: /^Spanish/ }).check();
  await expect(dlg).toContainText(/Downloads \d+ MB the first time/);
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#doc-title')).toHaveValue(/\(Spanish\)$/, { timeout: 180000 });
  await expect(p.locator('#editor')).toContainText(/paseo|caminata/);
  expect(fetched).toBe(3);
  expect(await p.evaluate(async () => (await (await caches.open('np-translate-v1')).keys()).length)).toBe(3);
  // a second time: nothing to download
  await p.locator('.doc-item').last().click();
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  await p.locator('dialog[open]').getByRole('radio', { name: /^Spanish/ }).check();
  await expect(p.locator('dialog[open]')).not.toContainText('Downloads');
  await p.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
  expect(fetched).toBe(3);
});

test('the browser’s own translator, where there is one, for more languages', async ({ app: p }) => {
  // a stand-in for Chrome's built-in translator
  await p.addInitScript(() => {
    window.Translator = {
      availability: async ({ sourceLanguage, targetLanguage }) => (sourceLanguage === 'en' && targetLanguage === 'cy' ? 'available' : 'unavailable'),
      create: async () => ({ translate: async (t) => '【' + t + '】', destroy() {} })
    };
  });
  await p.reload(); await p.waitForSelector('body.ready');
  await openHtml(p, 'Plain.html', '<p>Good morning to <b>everyone</b> here.</p><p>See you at Noteshack tomorrow.</p>');
  await translate(p, 'Welsh', { keep: 'Noteshack' });
  await expect(p.locator('#doc-title')).toHaveValue(/\(Welsh\)$/, { timeout: 30000 });
  const ed = p.locator('#editor');
  // plain text: the bold inside the paragraph is not kept; the kept name is
  // left out of what the translator sees
  await expect(ed.locator('p').first()).toHaveText('【Good morning to everyone here.】');
  await expect(ed.locator('p').nth(1)).toHaveText('【See you at】 Noteshack 【tomorrow.】');
  await expect(p.locator('#sb-lang')).toHaveText('Welsh');
});

// a downloaded PDF, opened again: what it reads as
async function reopen(p, dl, name) {
  const file = test.info().outputPath(name);
  await dl.saveAs(file);
  await p.setInputFiles('#file-open', file);
  await p.waitForSelector('.pdf-page canvas');
  await p.waitForTimeout(800);
  return newestDoc(p, name.replace(/\.pdf$/, ''));
}

async function translatePdf(p, kind, from) {
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  // a scan not read yet: its language is not known, so it is chosen
  if (from) await dlg.getByLabel('Translate from').selectOption(from);
  await dlg.getByRole('radio', { name: /^English/ }).check();
  await dlg.locator('input[name="tr-kind"][value="' + kind + '"]').check();
  await dlg.getByRole('button', { name: 'Translate' }).click();
}

test('a typed PDF, translated keeping its layout', async ({ app: p }) => {
  test.setTimeout(240000);
  await openFile(p, 'carta.pdf');
  await translatePdf(p, 'layout');
  await expect(p.locator('#doc-title')).toHaveValue(/\(English\)$/, { timeout: 180000 });
  await expect(p.locator('#toast')).toContainText('Translated, keeping the layout', { timeout: 180000 });
  await expect(p.locator('#sb-lang')).toHaveText('English');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  const doc = await reopen(p, dl, 'letter-en.pdf');
  expect(doc.pages).toBe(1);
  expect(doc.text).toMatch(/order/i);
  expect(doc.text).toMatch(/Tuesday/);
  expect(doc.text).not.toMatch(/pedido|martes/);
});

test('a PDF\u2019s words, translated into a document to check', async ({ app: p }) => {
  test.setTimeout(240000);
  await openFile(p, 'carta.pdf');
  await translatePdf(p, 'doc');
  await expect(p.locator('#doc-title')).toHaveValue(/\(English\)$/, { timeout: 180000 });
  await expect(p.locator('#editor')).toContainText(/Tuesday/);
  await expect(p.locator('#review')).toBeVisible();
  await p.locator('#editor p, #editor h1, #editor h2').filter({ hasText: 'Tuesday' }).first().click();
  await expect(p.locator('#review-orig')).toContainText('martes');
});

test('a scanned PDF is read, then translated keeping its layout', async ({ app: p }) => {
  test.setTimeout(300000);
  await openFile(p, 'scan-es.pdf');
  await translatePdf(p, 'layout', 'es');
  await expect(p.locator('#toast')).toContainText('Translated, keeping the layout', { timeout: 280000 });
  await expect(p.locator('.pdf-conv').first()).toBeVisible();
  const words = await p.locator('.pdf-conv').allTextContents();
  expect(words.join(' ')).toMatch(/meeting|Wednesday/i);
  expect(words.join(' ')).not.toMatch(/reunión|miércoles/);
});

test('a paragraph that runs longer in translation stays in its own space', async ({ app: p }) => {
  test.setTimeout(240000);
  await openFile(p, 'memo.pdf');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  await dlg.getByRole('radio', { name: /^Spanish/ }).check();
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#toast')).toContainText('Translated, keeping the layout', { timeout: 180000 });
  await p.waitForTimeout(1200);
  const doc = await newestDoc(p);
  const lines = doc.items.filter((i) => i.text).sort((a, b) => a.base - b.base);
  // the same lines it had: four for the paragraph, then the signature
  expect(lines.map((l) => Math.round(l.base))).toEqual(doc.items.map((i) => Math.round(i.base)).filter((b, k, a) => a.indexOf(b) === k).sort((a, b) => a - b));
  expect(lines).toHaveLength(5);
  // the paragraph is set a little smaller; the signature keeps its size
  for (const l of lines.slice(0, 4)) { expect(l.size).toBeLessThan(11); expect(l.size).toBeGreaterThanOrEqual(6.6); }
  expect(lines[4].size).toBe(11);
  expect(lines[4].text).toMatch(/Firmado|Firma/);
  expect(lines.map((l) => l.text).join(' ')).toMatch(/jueves/);
});

// The online translator: only when chosen, and only the text goes.
test('online, for more languages, only when chosen', async ({ app: p }) => {
  const sent = [];
  await p.route('https://api.noteshack.org/translate', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const q = route.request().postDataJSON();
    sent.push(q);
    return route.fulfill({ status: 200, headers: Object.assign({ 'content-type': 'application/json' }, cors), body: JSON.stringify({ texts: q.texts.map((t) => 'SV ' + t) }) });
  });
  await openHtml(p, 'Note.html', '<p>Good morning to <b>everyone</b>.</p><p>See you at Noteshack.</p>');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  // Welsh: only the online translator has it, and it is not chosen for you
  await dlg.getByRole('radio', { name: /^Welsh/ }).check();
  await expect(dlg.locator('input[name="tr-engine"][value="online"]')).not.toBeChecked();
  await expect(dlg).toContainText('not kept');
  await dlg.getByLabel('Leave these as they are').fill('Noteshack');
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#toast')).toContainText('Choose a translator.');
  expect(sent).toEqual([]);
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  await dlg.getByRole('radio', { name: /^Welsh/ }).check();
  await dlg.locator('input[name="tr-engine"][value="online"]').check();
  await dlg.getByLabel('Leave these as they are').fill('Noteshack');
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#doc-title')).toHaveValue(/\(Welsh\)$/, { timeout: 30000 });
  const ed = p.locator('#editor');
  await expect(ed.locator('p').first()).toHaveText('SV Good morning to everyone.');
  await expect(ed.locator('p').first().locator('b')).toHaveText('everyone');
  await expect(ed.locator('p').nth(1)).toHaveText('SV See you at Noteshack.');
  // the paragraphs went together, in one request, the formatting and the
  // kept name as numbered tags
  expect(sent.length).toBe(1);
  expect(sent[0]).toEqual({ from: 'en', to: 'cy', texts: ['Good morning to <x1>everyone</x1>.', 'See you at <x1/>.'] });
});

test('online: formatting the service muddled comes back as plain text, nothing lost', async ({ app: p }) => {
  await p.route('https://api.noteshack.org/translate', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    // the tags dropped, and a stray one closed out of turn
    const texts = route.request().postDataJSON().texts.map((t) => 'SV ' + t.replace(/<\/?x\d+\/?>/g, '') + '</x9> a &lt; b');
    return route.fulfill({ status: 200, headers: Object.assign({ 'content-type': 'application/json' }, cors), body: JSON.stringify({ texts }) });
  });
  await openHtml(p, 'Note.html', '<p>Hello <i>world</i>, from <a href="https://noteshack.org">Noteshack</a>.</p>');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  await dlg.getByRole('radio', { name: /^Welsh/ }).check();
  await dlg.locator('input[name="tr-engine"][value="online"]').check();
  await dlg.getByLabel('Leave these as they are').fill('Noteshack');
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#doc-title')).toHaveValue(/\(Welsh\)$/, { timeout: 30000 });
  const para = p.locator('#editor p').first();
  // the kept name is put back (at the end, as the service lost its place)
  await expect(para).toContainText('SV Hello world, from . a < b');
  await expect(para).toContainText('Noteshack');
  await expect(para.locator('i')).toHaveCount(0);
});

test('the online translator waits while it is busy, and carries on', async ({ app: p, errors }) => {
  test.setTimeout(60000);
  let asked = 0;
  await p.route('https://api.noteshack.org/translate', (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'content-type': 'application/json' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    asked++;
    if (asked === 1) return route.fulfill({ status: 429, headers: cors, body: '{"error":"busy"}' });
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ texts: route.request().postDataJSON().texts.map((t) => 'SV ' + t) }) });
  });
  await openHtml(p, 'Wait.html', '<p>Good morning to everyone.</p>');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  await dlg.getByRole('radio', { name: /^Welsh/ }).check();
  await dlg.locator('input[name="tr-engine"][value="online"]').check();
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#editor p').first()).toHaveText('SV Good morning to everyone.', { timeout: 30000 });
  expect(asked).toBe(2);
  // the busy answer this test made
  errors.splice(0, errors.length, ...errors.filter((e) => !/429/.test(e)));
});

for (const [error, says] of [['limit', 'reached today’s limit'], ['share', 'used today’s share']]) test(`the online translator says when it has reached its ${error}`, async ({ app: p, errors }) => {
  let asked = 0;
  await p.route('https://api.noteshack.org/translate', (route) => { asked++; return route.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'content-type': 'application/json' }, body: JSON.stringify({ error }) }); });
  await openHtml(p, 'Busy.html', '<p>Good morning to everyone.</p>');
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  // the note says how much there is
  await expect(dlg).toContainText('Up to about 10,000 words a day (fewer in some languages).');
  await dlg.getByRole('radio', { name: /^Welsh/ }).check();
  await dlg.locator('input[name="tr-engine"][value="online"]').check();
  await dlg.getByRole('button', { name: 'Translate' }).click();
  await expect(p.locator('#toast')).toContainText(says);
  await expect(p.locator('.doc-item')).toHaveCount(1);
  // not tried again
  expect(asked).toBe(1);
  // the refusal this test made
  errors.splice(0, errors.length, ...errors.filter((e) => !/429/.test(e)));
});

test('on a small device, a long document is flagged where the translator is chosen', async ({ app: p }) => {
  await p.addInitScript(() => Object.defineProperty(navigator, 'deviceMemory', { get: () => 2 }));
  await p.reload(); await p.waitForSelector('body.ready');
  const para = '<p>' + 'The council will meet next week to talk about the new library and the roads. '.repeat(10) + '</p>';
  await openHtml(p, 'Long.html', para.repeat(15));
  await p.click('.menu-btn:has-text("Tools")');
  await p.click('[data-action="translate"]');
  const dlg = p.locator('dialog[open]');
  const warn = dlg.locator('.slow-warn');
  // into Spanish (direct): about 2,250 words is long
  await dlg.getByRole('radio', { name: /^Spanish/ }).check();
  await expect(warn).toBeVisible();
  await expect(warn).toContainText('may take several minutes');
  // the online translator is not flagged
  await dlg.locator('input[name="tr-engine"][value="online"]').check();
  await expect(warn).toBeHidden();
  await dlg.locator('input[name="tr-engine"][value="ours"]').check();
  await expect(warn).toBeVisible();
  await warn.getByRole('button', { name: 'Don’t warn me again' }).click();
  await expect(warn).toBeHidden();
  expect(await p.evaluate(() => NpDevice.warnSlow)).toBe(false);
});

test('online: a long paragraph goes in pieces and comes back whole, formatting and spacing kept', async ({ app: p }) => {
  const sent = [];
  // the stand-in hands back each piece as it came (as a translation would,
  // tags kept), and remembers what it was sent
  await p.route('https://api.noteshack.org/translate', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const q = route.request().postDataJSON();
    sent.push(...q.texts);
    return route.fulfill({ status: 200, headers: Object.assign({ 'content-type': 'application/json' }, cors), body: JSON.stringify({ texts: q.texts }) });
  });
  const sentence = (i) => 'Sentence number ' + i + ' says a little more about the meeting.';
  const words = (from, to) => Array.from({ length: to - from }, (_, i) => sentence(from + i)).join(' ');
  // bold running across where the first cut falls (about 1,800 characters)
  const long = words(0, 30) + ' <b>' + words(30, 50) + '</b> ' + words(50, 90);
  // no full stops at all: cut only between words
  const run = Array.from({ length: 450 }, (_, i) => 'word' + i).join(' ');
  const plain = (h) => h.replace(/<[^>]+>/g, '');
  const bold = plain(words(30, 50));

  for (const [into, joins] of [['French', ' '], ['Japanese', '']]) {
    await openHtml(p, 'Long.html', '<p>' + long + '</p><p>' + run + '</p>');
    sent.length = 0;
    await translate(p, into, { engine: 'online' });
    await expect(p.locator('#doc-title')).toHaveValue(new RegExp('\\(' + into + '\\)$'), { timeout: 30000 });
    // every piece within what the service takes, none cut inside a word or a tag
    expect(sent.length).toBeGreaterThan(4);
    for (const t of sent) {
      expect(t.length).toBeLessThanOrEqual(2000);
      expect(t).toBe(t.trim());
      expect(plain(t)).toMatch(/^(Sentence|word\d+ )/);
      expect(plain(t)).toMatch(/(\.|word\d+)$/);
    }
    // the pieces put back with what stood between them; in Japanese, with
    // nothing at the cuts (where a stop meets the next sentence)
    const ed = p.locator('#editor');
    const first = ed.locator('p').first();
    const text = await first.textContent();
    expect(text.replace(/\.(?=Sentence)/g, '. ')).toBe(plain(long));
    expect(text.includes('.Sentence')).toBe(!joins);
    await expect(first.locator('b')).toHaveCount(1);
    expect((await first.locator('b').textContent()).replace(/\.(?=Sentence)/g, '. ')).toBe(bold);
    // a run of words with no stops cut only between words
    const second = await ed.locator('p').nth(1).textContent();
    expect(second.replace(/word\d+/g, '').replace(/ /g, '')).toBe('');
    if (joins) expect(second).toBe(run);
  }
});
