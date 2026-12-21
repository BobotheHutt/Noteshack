// Documents written right to left: a Word file opens that way at once, its
// indents where Word and LibreOffice put them (from where lines start, the
// right), and saved back as they came; the quote bar and checklist boxes
// stand where lines start too. Left to right, nothing changes.
import fs from 'node:fs';
import { test, expect } from './helpers.mjs';

const AR = ['هذا سطر عادي في وثيقة مكتوبة باللغة العربية', 'فقرة بمسافة بادئة من بداية السطر في هذه الوثيقة',
  'فقرة بمسافة بادئة من نهاية السطر في هذه الوثيقة', 'عنصر قائمة أول', 'عنصر قائمة ثان'];
const EN = ['This is an ordinary line in a document written in English', 'A paragraph indented from where its lines start',
  'A paragraph indented from where its lines end', 'The first item of a list', 'The second item of a list'];

// A Word file as Word writes one: a plain paragraph, one indented 1 inch
// from where lines start, one from where they end, and a numbered list
// (its text half an inch in, its numbers a quarter inch out of that).
async function wordFile(p, texts, rtl, name) {
  const bytes = await p.evaluate(async ([texts, rtl]) => {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const para = (t, pPr = '') => '<w:p><w:pPr>' + (rtl ? '<w:bidi/>' : '') + pPr + '</w:pPr><w:r>' + (rtl ? '<w:rPr><w:rtl/></w:rPr>' : '') + '<w:t>' + t + '</w:t></w:r></w:p>';
    const item = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '"><w:body>' +
      para(texts[0]) + para(texts[1], '<w:ind w:left="1440"/>') + para(texts[2], '<w:ind w:right="1440"/>') + para(texts[3], item) + para(texts[4], item) +
      '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>' + (rtl ? '<w:bidi/>' : '') + '</w:sectPr></w:body></w:document>';
    const numbering = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="' + W + '"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/>' +
      '<w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
    const blob = NpZip.write([{ name: 'word/document.xml', data: doc }, { name: 'word/numbering.xml', data: numbering }], 'application/zip');
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, [texts, rtl]);
  const file = test.info().outputPath(name);
  fs.writeFileSync(file, Buffer.from(bytes));
  return file;
}

// how far each block stands in from the page's left and right edges (pt)
const gaps = (p) => p.evaluate(() => {
  const ed = document.querySelector('#editor');
  const cs = getComputedStyle(ed);
  const r = ed.getBoundingClientRect();
  const L = r.left + parseFloat(cs.paddingLeft), R = r.right - parseFloat(cs.paddingRight);
  return [...ed.querySelectorAll('p, li')].map((el) => {
    const b = el.getBoundingClientRect();
    return [Math.round((b.left - L) * 0.75), Math.round((R - b.right) * 0.75)];
  });
});

test('a right-to-left Word file opens that way, its indents from where lines start', async ({ app: p }) => {
  await p.setInputFiles('#file-open', await wordFile(p, AR, true, 'arabic.docx'));
  await expect(p.locator('#editor li')).toHaveCount(2);
  // at once: no edit or save needed first
  expect(await p.evaluate(() => [document.querySelector('#editor').dir, document.querySelector('#editor').lang])).toEqual(['rtl', 'ar']);
  // [left, right]: as LibreOffice lays it out
  expect(await gaps(p)).toEqual([[0, 0], [0, 72], [72, 0], [0, 36], [0, 36]]);
  // the numbers stand in the hanging indent where lines start
  expect(await p.evaluate(() => getComputedStyle(document.querySelector('#editor ol')).paddingRight)).toBe('24px');
});

test('a left-to-right Word file is as before', async ({ app: p }) => {
  await p.setInputFiles('#file-open', await wordFile(p, EN, false, 'english.docx'));
  await expect(p.locator('#editor li')).toHaveCount(2);
  await expect(p.locator('#editor')).toHaveAttribute('dir', 'ltr');
  expect(await gaps(p)).toEqual([[0, 0], [72, 0], [0, 72], [36, 0], [36, 0]]);
});

test('saved to Word again, the indents are as they came', async ({ app: p }) => {
  await p.setInputFiles('#file-open', await wordFile(p, AR, true, 'arabic.docx'));
  await expect(p.locator('#editor')).toHaveAttribute('dir', 'rtl');
  const xml = await p.evaluate(async () => {
    const blob = await NpDocx.export(document.querySelector('#editor'), { title: 'T', fontCss: 'Arial', size: 11, lineHeight: 1.15, page: 'letter', margins: 'normal', lang: 'ar' });
    const zip = await NpZip.read(await blob.arrayBuffer());
    return { doc: await zip.text('word/document.xml'), numbering: await zip.text('word/numbering.xml') };
  });
  const paras = xml.doc.match(/<w:p>.*?<\/w:p>/g);
  expect(paras[1]).toContain('<w:ind w:left="1440"/>');
  expect(paras[2]).toContain('<w:ind w:right="1440"/>');
  expect(paras[3]).toContain('<w:ind w:left="720" w:hanging="360"/>');
  expect(xml.doc).toContain('<w:bidi/>');
});

test('a document stored with its indent written as left shows it where lines start, and is saved the new way', async ({ app: p }) => {
  await p.evaluate(async (text) => {
    const now = Date.now() + 60000;
    await NpStore.putDoc({ id: 'oldrtl1', title: 'قديم', titleAuto: false, html: '<p>' + text[0] + '</p><p style="margin-left: 96px;">' + text[1] + '</p>',
      text: text[0] + '\n' + text[1], words: 20, created: now, updated: now, lastVersion: 0, goal: 0, lang: 'ar', langAuto: false,
      settings: NpRecords.pageSettings({}) });
    const s = JSON.parse(localStorage.getItem('np.settings') || '{}');
    s.lastDoc = 'oldrtl1';
    localStorage.setItem('np.settings', JSON.stringify(s));
  }, AR);
  await p.reload(); await p.waitForSelector('body.ready');
  await expect(p.locator('#doc-title')).toHaveValue('قديم');
  expect(await gaps(p)).toEqual([[0, 0], [0, 72]]);
  await p.click('#editor p >> nth=0');
  await p.keyboard.press('End'); await p.keyboard.type(' x');
  await p.keyboard.press('Control+s');
  await expect.poll(() => p.evaluate(async () => (await NpStore.getDoc('oldrtl1')).html)).toContain('<p style="margin-inline-start: 96px;">');
});

test('right to left, the quote bar and the checklist boxes are where lines start', async ({ app: p }) => {
  await p.click('#editor');
  await p.evaluate((text) => {
    const ed = document.querySelector('#editor');
    ed.innerHTML = '<blockquote><p>' + text[0] + '</p></blockquote><ul class="checklist"><li data-checked="false">' + text[3] + '</li></ul>';
    ed.dispatchEvent(new InputEvent('input'));
  }, AR);
  await expect(p.locator('#editor')).toHaveAttribute('dir', 'rtl', { timeout: 10000 });
  const look = await p.evaluate(() => {
    const q = getComputedStyle(document.querySelector('#editor blockquote'));
    const li = document.querySelector('#editor ul.checklist > li');
    const box = getComputedStyle(li, '::before');
    return { bar: [q.borderRightWidth, q.borderLeftWidth], boxRight: box.right, boxLeft: box.left };
  });
  expect(look.bar).toEqual(['3px', '0px']);
  expect(parseFloat(look.boxRight)).toBeLessThan(2);
  // a click on the box (at the right) ticks it
  const li = p.locator('#editor ul.checklist > li');
  const b = await li.boundingBox();
  await p.mouse.click(b.x + b.width - 8, b.y + 8);
  await expect(li).toHaveAttribute('data-checked', 'true');
  // a click at the left end of the line does not
  await p.mouse.click(b.x + 4, b.y + 8);
  await expect(li).toHaveAttribute('data-checked', 'true');
});
