// Headers, footers and page numbers in Word files: opened as the page
// settings' line of text and number (where they stand, "Page 3 of 5"), a
// different first page left empty as "not on the first page"; saved as
// Word's own header and footer parts with real PAGE and NUMPAGES fields.
import fs from 'node:fs';
import { test, expect, saveAsType } from './helpers.mjs';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// a Word file: a paragraph, the section's references, its parts
// (parts: { 'header1.xml': '<w:hdr …>…', … }, refs: [[tag, type, file]])
async function wordFile(p, name, { refs, parts, titlePg = false, styles = null, pgSz = '<w:pgSz w:w="12240" w:h="15840"/>' }) {
  const bytes = await p.evaluate(async ([refs, parts, titlePg, styles, W, R, pgSz]) => {
    const rel = (i, tag, file) => '<Relationship Id="rIdE' + i + '" Type="' + R + '/' + tag + '" Target="' + file + '"/>';
    const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '" xmlns:r="' + R + '"><w:body>' +
      '<w:p><w:r><w:t>The body of the document.</w:t></w:r></w:p><w:sectPr>' +
      refs.map(([tag, type], i) => '<w:' + tag + 'Reference w:type="' + type + '" r:id="rIdE' + i + '"/>').join('') +
      pgSz + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720"/>' +
      (titlePg ? '<w:titlePg/>' : '') + '</w:sectPr></w:body></w:document>';
    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      (styles ? '<Relationship Id="rIdS" Type="' + R + '/styles" Target="styles.xml"/>' : '') +
      refs.map(([tag, , file], i) => rel(i, tag, file)).join('') + '</Relationships>';
    const files = [{ name: 'word/document.xml', data: doc }, { name: 'word/_rels/document.xml.rels', data: rels },
      ...Object.entries(parts).map(([f, xml]) => ({ name: 'word/' + f, data: xml }))];
    if (styles) files.push({ name: 'word/styles.xml', data: styles });
    const blob = NpZip.write(files, 'application/zip');
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, [refs, parts, titlePg, styles, W, R, pgSz]);
  const file = test.info().outputPath(name);
  fs.writeFileSync(file, Buffer.from(bytes));
  return file;
}

const hdr = (tag, body) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:' + tag + ' xmlns:w="' + W + '" xmlns:r="' + R + '">' + body + '</w:' + tag + '>';
const t = (s) => '<w:r><w:t xml:space="preserve">' + s + '</w:t></w:r>';
const TAB = '<w:r><w:tab/></w:r>';
// a complex field, as Word writes PAGE
const fld = (instr, shown) => '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ' + instr + ' </w:instrText></w:r>' +
  '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' + t(shown) + '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
const simple = (instr, shown) => '<w:fldSimple w:instr=" ' + instr + ' ">' + t(shown) + '</w:fldSimple>';

// the open document's page settings, once stored
const stored = (p) => p.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('notepad-online'); q.onsuccess = () => r(q.result); });
  const all = await new Promise((r) => { const q = db.transaction('docs').objectStore('docs').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  const d = all.sort((a, b) => b.updated - a.updated)[0];
  if (!d || !d.settings) return null;
  const { header, footer, numbers, firstOff } = d.settings;
  return JSON.parse(JSON.stringify({ header, footer, numbers, firstOff }));
});
const edges = (p) => expect.poll(() => stored(p), { timeout: 10000 });

const REPORT = {
  refs: [['header', 'default', 'header1.xml'], ['footer', 'default', 'footer1.xml']],
  parts: {
    // "Acme Ltd" at the left, "Draft" at the right (two tabs)
    'header1.xml': hdr('hdr', '<w:p>' + t('Acme Ltd') + TAB + TAB + t('Draft') + '</w:p>'),
    // "Page 3 of 5", centred
    'footer1.xml': hdr('ftr', '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>' + t('Page ') + fld('PAGE \\* MERGEFORMAT', '3') + t(' of ') + simple('NUMPAGES', '5') + '</w:p>')
  }
};

test('a Word file with a header and a Page 3 of 5 footer opens with them as its page settings', async ({ app: p }) => {
  await p.setInputFiles('#file-open', await wordFile(p, 'report.docx', REPORT));
  await expect(p.locator('#editor')).toContainText('The body of the document.');
  await edges(p).toEqual({ header: { text: 'Acme Ltd  Draft', align: 'left' }, numbers: { at: 'bottom-center', style: 'n-of' } });
});

test('a different first page left empty: not on the first page; one with its own: on every page', async ({ app: p }) => {
  const footer = hdr('ftr', '<w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr>' + TAB + TAB + t('Página ') + fld('PAGE', '2') + '</w:p>');
  // the Footer style's own stops (center, right), as Word's styles have them
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="' + W + '"><w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/>' +
    '<w:pPr><w:tabs><w:tab w:val="center" w:pos="4680"/><w:tab w:val="right" w:pos="9360"/></w:tabs></w:pPr></w:style></w:styles>';
  await p.setInputFiles('#file-open', await wordFile(p, 'first.docx', {
    refs: [['footer', 'default', 'footer1.xml'], ['footer', 'first', 'footer2.xml']], titlePg: true, styles,
    parts: { 'footer1.xml': footer, 'footer2.xml': hdr('ftr', '<w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr></w:p>') }
  }));
  await expect(p.locator('#editor')).toContainText('The body of the document.');
  await edges(p).toEqual({ numbers: { at: 'bottom-right', style: 'page-n' }, firstOff: true });

  await p.setInputFiles('#file-open', await wordFile(p, 'cover.docx', {
    refs: [['header', 'default', 'header1.xml'], ['header', 'first', 'header2.xml']], titlePg: true,
    parts: { 'header1.xml': hdr('hdr', '<w:p><w:pPr><w:jc w:val="right"/></w:pPr>' + t('Chapter one') + '</w:p>'), 'header2.xml': hdr('hdr', '<w:p>' + t('Cover') + '</w:p>') }
  }));
  await edges(p).toEqual({ header: { text: 'Chapter one', align: 'right' } });
});

test('a header in a table or a text box is not taken for its line of text', async ({ app: p }) => {
  await p.setInputFiles('#file-open', await wordFile(p, 'table.docx', {
    refs: [['header', 'default', 'header1.xml'], ['footer', 'default', 'footer1.xml']],
    parts: {
      'header1.xml': hdr('hdr', '<w:tbl><w:tr><w:tc><w:p>' + t('In a table') + '</w:p></w:tc></w:tr></w:tbl>' +
        '<w:p><w:r><w:pict><w:txbxContent><w:p>' + t('In a box') + '</w:p></w:txbxContent></w:pict></w:r></w:p>'),
      'footer1.xml': hdr('ftr', '<w:p>' + t('Line one') + '<w:r><w:br/></w:r>' + t('Line two') + '</w:p><w:p>' + simple('PAGE', '1') + '</w:p>')
    }
  }));
  await expect(p.locator('#editor')).toContainText('The body of the document.');
  await edges(p).toEqual({ footer: { text: 'Line one · Line two', align: 'left' }, numbers: { at: 'bottom-left', style: 'n' } });
});

// the parts of a downloaded Word file
const partsOf = async (p, file) => p.evaluate(async (b) => {
  const zip = await NpZip.read(new Uint8Array(b).buffer);
  const out = {};
  for (const n of ['[Content_Types].xml', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/header1.xml', 'word/footer1.xml', 'word/header1first.xml', 'word/footer1first.xml']) out[n] = await zip.text(n);
  return out;
}, [...fs.readFileSync(file)]);

test('Save as Word writes real header and footer parts, and they open again as they were', async ({ app: p }) => {
  await p.setInputFiles('#file-open', await wordFile(p, 'report.docx', Object.assign({}, REPORT, {
    titlePg: true, refs: [...REPORT.refs, ['header', 'first', 'header2.xml']], parts: Object.assign({ 'header2.xml': hdr('hdr', '<w:p/>') }, REPORT.parts)
  })));
  const want = { header: { text: 'Acme Ltd  Draft', align: 'left' }, numbers: { at: 'bottom-center', style: 'n-of' }, firstOff: true };
  await edges(p).toEqual(want);
  const dl = await saveAsType(p, 'docx');
  const file = test.info().outputPath('saved.docx');
  await dl.saveAs(file);
  const x = await partsOf(p, file);
  const doc = x['word/document.xml'];
  expect(doc).toMatch(/<w:headerReference w:type="default" r:id="(rId\d+)"\/>/);
  expect(doc).toMatch(/<w:footerReference w:type="first" r:id="rId\d+"\/>/);
  expect(doc).toContain('<w:titlePg/>');
  expect(x['word/_rels/document.xml.rels']).toContain('relationships/footer" Target="footer1.xml"');
  expect(x['[Content_Types].xml']).toContain('<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>');
  expect(x['word/header1.xml']).toContain('Acme Ltd  Draft');
  // the number: wording, PAGE, wording, NUMPAGES, in the centre place
  const footer = x['word/footer1.xml'];
  expect(footer).toContain('<w:tab w:val="center" w:pos="4680"/><w:tab w:val="right" w:pos="9360"/>');
  expect(footer.replace(/<w:r>(<w:rPr>(?:(?!<\/w:rPr>).)*<\/w:rPr>)?<w:tab\/><\/w:r>/g, '|').replace(/<w:fldSimple w:instr=" (\w+) ">.*?<\/w:fldSimple>/g, '{$1}').replace(/<w:r>(<w:rPr>(?:(?!<\/w:rPr>).)*<\/w:rPr>)?<w:t[^>]*>([^<]*)<\/w:t><\/w:r>/g, '[$2]'))
    .toContain('|[Page ]{PAGE}[ of ]{NUMPAGES}|');
  expect(x['word/header1first.xml']).toContain('<w:p/>');
  expect(x['word/footer1first.xml']).toContain('<w:p/>');

  // and opened again: the same
  await p.setInputFiles('#file-open', file);
  await expect(p.locator('#editor')).toContainText('The body of the document.');
  await edges(p).toEqual(want);
});

test('a Word file with no header or footer takes none from the defaults for new documents', async ({ app: p }) => {
  await p.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('np.settings') || '{}');
    s.defaults = { font: 'sans', size: 12, lineHeight: 1.5, paper: 'letter', margins: 'normal', header: { text: 'My letterhead', align: 'center' }, numbers: { at: 'bottom-right', style: 'n' } };
    localStorage.setItem('np.settings', JSON.stringify(s));
  });
  await p.reload(); await p.waitForSelector('body.ready');
  await p.setInputFiles('#file-open', await wordFile(p, 'plain.docx', { refs: [], parts: {} }));
  await expect(p.locator('#editor')).toContainText('The body of the document.');
  await edges(p).toEqual({});
});

test('a landscape A4 Word file opens as landscape A4, and saves as it came', async ({ app: p }) => {
  await p.setInputFiles('#file-open', await wordFile(p, 'wide.docx', { refs: [], parts: {}, pgSz: '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>' }));
  await expect(p.locator('#editor')).toContainText('The body of the document.');
  await expect.poll(() => p.evaluate(() => document.getElementById('page-rule').textContent)).toBe('@page { size: A4 landscape; margin: 0; }');
  const dl = await saveAsType(p, 'docx');
  const file = test.info().outputPath('wide-saved.docx');
  await dl.saveAs(file);
  expect((await partsOf(p, file))['word/document.xml']).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>');
  // a landscape Letter file without the orient mark (wider than tall is enough)
  await p.setInputFiles('#file-open', await wordFile(p, 'wide-letter.docx', { refs: [], parts: {}, pgSz: '<w:pgSz w:w="15840" w:h="12240"/>' }));
  await expect.poll(() => p.evaluate(() => document.getElementById('page-rule').textContent)).toBe('@page { size: letter landscape; margin: 0; }');
});
