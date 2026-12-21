// What the app stores is checked in one place (js/records.js): a backup
// file, the browser's storage, an older version's records. Whatever comes in,
// the app opens it, saves it, and writes nothing but what it means to.
import fs from 'node:fs';
import { test, expect, fixture, saveAsType } from './helpers.mjs';

const b64 = (buf) => Buffer.from(buf).toString('base64');
const FONT = b64(Buffer.from('a made-up font, standing in for one made from a scan'));

// a backup with something wrong in every place the app reads
function tampered() {
  const bad = '1}</style><script>window.__ran = 1</script><style>';
  return {
    app: 'notepad-online', format: 1, exported: '2026-12-20T00:00:00.000Z',
    docs: [
      {
        id: 'texta1', title: 'Tampered text', titleAuto: false, html: '<p>Hello</p><script>window.__ran = 2</script>', text: 'Hello', words: 1,
        created: 1, updated: 2, goal: 'x', settings: { font: 'constructor', size: bad, lineHeight: 1.5, paper: 'nope', margins: 'normal', marginsIn: [1, bad, 1, 1] },
        sources: ['AAAA'], lang: '<b>'
      },
      {
        id: 'pdfa1', type: 'pdf', title: 'Tampered PDF', titleAuto: false, created: 1, updated: 2, text: '',
        sources: [b64(fs.readFileSync(fixture('letter.pdf')))],
        pages: [
          { uid: 'pg1', src: 0, index: 0, rotate: 450 },
          { uid: 'pg2', src: 0, index: 1, rotate: 45 },
          { uid: 'pg3', src: 0, index: 99, rotate: 0 }, // the file has 2 pages: left out when it opens
          { uid: 'constructor', src: 0, index: 0, rotate: 0 }
        ],
        items: [
          { id: 'it1', type: 'text', page: 'pg1', x: 72, y: 100, size: 14, family: 'constructor', color: 'red;background:url(x)', text: 'Kept', font: { id: '../../evil', weight: 400, style: 'normal' } },
          { id: 'it2', type: 'box', page: 'pg1', x: 72, y: 200, w: 100, h: 40, color: '#00ff00;x', width: '9' },
          { id: 'it3', type: 'ink', page: 'pg1', points: [], color: '#000000', width: 2 },
          { id: 'it4', type: 'highlight', page: 'nowhere', x: 1, y: 1, w: 1, h: 1, color: '#fde047' },
          { id: 'it5', type: 'highlight', page: 'pg2', x: 72, y: 72, w: 50, h: 12, color: '#fde047' }
        ],
        fields: JSON.parse('{"__proto__": "a value", "name": {"not": "text"}, "ok": "yes"}'),
        ocr: { pg1: { rot: 0, skew: 0, lines: [{ text: 'Invoice', x: 72, y: 80, w: 100, h: 20, base: 98, size: 18, words: [{ t: 'Invoice', x: 72, w: 100, y: 80, h: 20, sw: null, c: 96 }] }], rules: [] }, nowhere: { rot: 0, lines: [] } },
        scanFonts: { 'arimo:400:normal': FONT, '../x:400:normal': FONT },
        readAll: false
      },
      { id: 'pdfbad', type: 'pdf', title: 'Not a file', sources: ['@@@'], pages: [] }
    ]
  };
}

test('a tampered backup restores clean: defaults where values were bad, damaged parts left out and counted', async ({ app: p }) => {
  // the user's own defaults: what a bad page setting falls back to
  await p.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('np.settings') || '{}');
    s.defaults = { font: 'georgia', size: 11, lineHeight: 1.15, paper: 'a4', margins: 'wide' };
    localStorage.setItem('np.settings', JSON.stringify(s));
  });
  await p.reload(); await p.waitForSelector('body.ready');
  await p.setInputFiles('#file-backup', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tampered())) });
  await expect(p.locator('#toast')).toContainText('Restored 2 documents');
  // the empty ink line, the item on a page that is not there, the duplicate-named page
  await expect(p.locator('#toast')).toContainText('3 damaged items were left out.');
  await expect(p.locator('#toast')).toContainText('1 document could not be restored.');

  // the text document: each bad setting is the user's default, the rest kept
  await p.locator('.doc-item', { hasText: 'Tampered text' }).click();
  await expect(p.locator('#editor')).toContainText('Hello');
  expect(await p.evaluate(() => document.getElementById('page-rule').textContent)).toBe('@page { size: A4; margin: 0; }');
  expect(await p.evaluate(() => document.getElementById('page').style.getPropertyValue('--paper-pad'))).toBe('1in');
  const html = await (async () => { const dl = await saveAsType(p, 'html'); return fs.readFileSync(await dl.path(), 'utf8'); })();
  expect(html).not.toContain('<script');
  expect(html).toContain('font-size:11pt');
  expect(html).toContain('Georgia');
  expect(await p.evaluate(() => window.__ran)).toBeUndefined();

  // the PDF: opens, with the page that is not in the file left out
  await p.locator('.doc-item', { hasText: 'Tampered PDF' }).click();
  await p.waitForSelector('.pdf-page canvas');
  await expect(p.locator('#toast')).toContainText('1 damaged item was left out.');
  await expect(p.locator('.pdf-page')).toHaveCount(2);
  const text = p.locator('.pdf-textbox', { hasText: 'Kept' });
  await expect(text).toHaveCSS('color', 'rgb(17, 17, 17)');
  await expect(text).toHaveCSS('background-image', 'none');
  await expect(p.locator('.pdf-box')).toHaveCSS('border-top-color', 'rgb(217, 48, 37)');
  await expect(p.locator('.pdf-hl')).toHaveCount(1);
  // and saves
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-download')]);
  expect(fs.readFileSync(await dl.path()).subarray(0, 5).toString()).toBe('%PDF-');

  // what was stored: checked values, the scan's text and letters kept
  await expect.poll(() => p.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('notepad-online'); q.onsuccess = () => r(q.result); });
    const d = await new Promise((r) => { const q = db.transaction('docs').objectStore('docs').get('pdfa1'); q.onsuccess = () => r(q.result); });
    db.close();
    return {
      pages: d.pages.map((pg) => pg.uid + ':' + pg.rotate), items: d.items.map((i) => i.id).sort(), font: d.items.find((i) => i.id === 'it1').font,
      fields: Object.entries(d.fields), ocr: Object.keys(d.ocr), lines: d.ocr.pg1.lines.length,
      fonts: Object.entries(d.scanFonts).map(([k, v]) => k + ':' + v.byteLength)
    };
  })).toEqual({
    pages: ['pg1:90', 'pg2:0'], items: ['it1', 'it2', 'it5'], font: undefined,
    fields: [['__proto__', 'a value'], ['ok', 'yes']], ocr: ['pg1'], lines: 1,
    fonts: ['arimo:400:normal:' + Buffer.from(FONT, 'base64').length]
  });
});

test('a scan’s text and the letters taken from it survive a backup and a restore', async ({ app: p }) => {
  const backup = tampered();
  backup.docs = [backup.docs[1]];
  backup.docs[0].pages = backup.docs[0].pages.slice(0, 2);
  backup.docs[0].items = [backup.docs[0].items[4]];
  await p.setInputFiles('#file-backup', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(p.locator('#toast')).toContainText('Restored 1 document');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.querySelector('[data-action="backup"]').click())]);
  const again = JSON.parse(fs.readFileSync(await dl.path(), 'utf8')).docs.find((d) => d.id === 'pdfa1');
  expect(again.scanFonts).toEqual({ 'arimo:400:normal': FONT });
  expect(again.ocr.pg1.lines[0].words[0].t).toBe('Invoice');
});

test('bad settings kept in the browser are replaced, not used', async ({ app: p }) => {
  await p.evaluate(() => {
    localStorage.setItem('np.settings', JSON.stringify({ theme: '<b>', zoom: 'x', view: 'nope', rate: 99, lastFore: 'red;x', defaults: { paper: 'nope', size: '1}' } }));
    localStorage.setItem('np.pdfStyle', JSON.stringify({ color: 'red;background:url(x)', family: 'constructor', size: -4, inkWidth: '9' }));
  });
  await p.reload(); await p.waitForSelector('body.ready');
  expect(await p.evaluate(() => document.getElementById('page-rule').textContent)).toBe('@page { size: letter; margin: 0; }');
  expect(await p.evaluate(() => document.getElementById('page').style.getPropertyValue('--paper-pad'))).toBe('1in');
  await p.setInputFiles('#file-open', fixture('letter.pdf'));
  await p.waitForSelector('.pdf-page canvas');
  await p.click('[data-pdf-tool="text"]');
  await expect(p.locator('.pdf-color').first()).toHaveValue('#111111');
});

test('words to keep and the saved signature are read through their checks', async ({ app: p }) => {
  const r = await p.evaluate(() => {
    localStorage.setItem('np.translate.keep', JSON.stringify(['Noteshack', 7, '', 'two\nlines', 'x'.repeat(201), 'ACME Ltd']));
    localStorage.setItem('np.signature', 'https://example.com/x.png');
    const out = { keep: NpRecords.storedKeepWords(), badSig: NpRecords.storedSignature() };
    localStorage.setItem('np.translate.keep', '{not json');
    localStorage.setItem('np.signature', 'data:image/png;base64,iVBORw0KGgo=');
    Object.assign(out, { keepBroken: NpRecords.storedKeepWords(), sig: NpRecords.storedSignature() });
    localStorage.removeItem('np.translate.keep'); localStorage.removeItem('np.signature');
    return out;
  });
  expect(r).toEqual({ keep: ['Noteshack', 'ACME Ltd'], badSig: null, keepBroken: [], sig: 'data:image/png;base64,iVBORw0KGgo=' });
});

test('each check accepts what the app writes and repairs everything else', async ({ app: p }) => {
  const r = await p.evaluate(() => {
    const R = NpRecords;
    const buf = new ArrayBuffer(8);
    // a record as the app writes it, with what the test changes
    const pdf = (o) => R.pdfDoc(Object.assign({
      id: 'd1', type: 'pdf', title: 'T', titleAuto: false, html: '', text: '', words: 0, created: 1, updated: 1, lastVersion: 0, goal: 0,
      settings: Object.assign({}, R.DOC_DEFAULTS), sources: [buf], pages: [{ uid: 'a1', src: 0, index: 0, rotate: 0 }], pageCount: 1, items: [], fields: {}
    }, o));
    const text = (it) => pdf({ items: [Object.assign({ id: 'i1', type: 'text', page: 'a1', x: 1, y: 2, size: 12, family: 'sans', color: '#111111', text: 'a' }, it)] });
    return {
      settingsOk: R.pageSettings({ font: 'times', size: 10.5, lineHeight: 1.15, paper: 'a4', margins: 'narrow', marginsIn: [1, 1.25, 1, 1.25],
        header: { text: 'Acme · Report', align: 'left' }, footer: { text: 'Draft', align: 'right' }, numbers: { at: 'bottom-center', style: 'n-of' }, firstOff: true, orientation: 'landscape' }),
      settingsBad: R.pageSettings({ font: '__proto__', size: Infinity, lineHeight: '2', paper: 'constructor', margins: 'x', marginsIn: [1, 1],
        header: { text: 5, align: 'left' }, footer: { text: 'two\nlines', align: 'left' }, numbers: { at: 'middle', style: 'n' }, firstOff: 'yes', orientation: 'sideways' }, { paper: 'a4', size: 9 }),
      // nothing at the edges: "not on the first page" means nothing either
      settingsBlank: R.pageSettings({ header: { text: '   ', align: 'center' }, footer: { text: 'x'.repeat(301), align: 'center' }, numbers: { at: 'top-left', style: 'roman' }, firstOff: true }),
      app: R.appSettings({ zoom: 3, sidebar: 'yes', lastDoc: '__proto__', voice: 7 }),
      style: R.pdfStyle({ hl: '#FDE047', white: 'white', boxWidth: 12 }),
      ids: ['abc123', 'constructor', 'a-b', '', 'x'.repeat(41)].map(R.isId),
      fonts: ['open-sans', 'noto-sans', '../x', 'a b', 'toString', 'Arimo'].map(R.isFontId),
      colors: ['#a0B1c2', '#abc', 'red', '#1234567'].map(R.isColor),
      textOk: text({ font: { id: 'arimo', weight: 700, style: 'italic' }, smallCaps: 0.8 }).fixed,
      textFixed: text({ size: 'x', color: 'blue', font: { id: 'arimo', weight: 450, style: 'normal' }, smallCaps: 'yes' }).doc.items[0],
      anchoredEmpty: text({ anchored: true, words: [] }).doc.items.length,
      convEmpty: text({ conv: true, words: [], tv: [null, { weight: 700, style: 'normal' }, 'x'] }).doc.items[0].tv,
      imageBad: pdf({ items: [{ id: 'i1', type: 'image', page: 'a1', x: 0, y: 0, w: 1, h: 1, src: 'javascript:alert(1)' }] }).dropped,
      handOk: pdf({ items: [{ id: 'i1', type: 'hand', page: 'a1', area: true, words: [{ x0: 1, y0: 1, x1: 2, y1: 2 }], erased: true, parts: [{ x0: 1, y0: 1, x1: 2, y1: 2, keep: false }] }] }).fixed,
      blank: pdf({ pages: [{ uid: 'b1', src: -1, rotate: -90 }] }).doc.pages[0],
      skew: pdf({ pages: [{ uid: 'a1', src: 0, index: 0, rotate: 0, skew: 2.5, paper: 'url(x)' }] }).doc.pages[0],
      textDoc: R.textDoc({ id: 'd1', html: '<p>x</p>', title: 7, type: 'pdf', items: [], settings: {} }).doc,
      noSource: R.pdfDoc({ sources: ['x'], pages: [] }),
      // the checks know the same fonts as the font menu
      menuFonts: [...document.querySelectorAll('#tb-font option')].map((o) => o.value).filter(Boolean), knownFonts: R.FONTS
    };
  });
  expect(r.settingsOk).toEqual({ font: 'times', size: 10.5, lineHeight: 1.15, paper: 'a4', margins: 'narrow', marginsIn: [1, 1.25, 1, 1.25],
    header: { text: 'Acme · Report', align: 'left' }, footer: { text: 'Draft', align: 'right' }, numbers: { at: 'bottom-center', style: 'n-of' }, firstOff: true, orientation: 'landscape' });
  expect(r.settingsBlank).toEqual({ font: 'sans', size: 12, lineHeight: 1.5, paper: 'letter', margins: 'normal' });
  expect(r.settingsBad).toEqual({ font: 'sans', size: 9, lineHeight: 1.5, paper: 'a4', margins: 'normal' });
  expect(r.app).toMatchObject({ zoom: 1, sidebar: true, lastDoc: null, voice: '' });
  expect(r.style).toMatchObject({ hl: '#FDE047', white: '#ffffff', boxWidth: 12 });
  expect(r.ids).toEqual([true, false, false, false, false]);
  expect(r.fonts).toEqual([true, true, false, false, false, false]);
  expect(r.colors).toEqual([true, false, false, false]);
  expect(r.textOk).toBe(0);
  expect(r.textFixed).toMatchObject({ size: 12, color: '#111111' });
  expect(r.textFixed.font).toBeUndefined();
  expect(r.textFixed.smallCaps).toBeUndefined();
  expect(r.anchoredEmpty).toBe(0);
  expect(r.convEmpty).toEqual([null, { weight: 700, style: 'normal' }, null]);
  expect(r.imageBad).toBe(1);
  expect(r.handOk).toBe(0);
  expect(r.blank).toEqual({ uid: 'b1', src: -1, rotate: 270, w: 612, h: 792 });
  expect(r.skew).toEqual({ uid: 'a1', src: 0, index: 0, rotate: 0 });
  expect(r.textDoc).toMatchObject({ id: 'd1', html: '<p>x</p>', title: '' });
  expect(r.textDoc.type).toBeUndefined();
  expect(r.textDoc.items).toBeUndefined();
  expect(r.noSource).toBeNull();
  expect(r.menuFonts).toEqual(r.knownFonts);
});
