// A table of contents (js/toc.js): drawn from the headings, never stored as
// text; with page numbers when printed; Word's own contents field both ways.
import { test, expect, saveAsType } from './helpers.mjs';
import fs from 'node:fs';

const DOC = '<p>intro</p><h1>One</h1><p>a</p><h2>One point one</h2><p>b</p><h3>Deep</h3><h4>Too deep</h4><h1>Two</h1><p>c</p>';

async function start(p, html) {
  await p.click('#editor');
  await p.evaluate((h) => {
    const ed = document.querySelector('#editor');
    ed.innerHTML = h;
    ed.dispatchEvent(new InputEvent('input'));
    const s = getSelection();
    s.selectAllChildren(ed.firstChild);
    s.collapseToEnd();
  }, html);
}
async function insertToc(p) {
  await p.locator('.menu-btn', { hasText: 'Insert' }).click();
  await p.locator('[data-action="toc"]').click();
  await expect(p.locator('#editor div.np-toc')).toHaveCount(1);
}
// what the editor shows: each entry as its level and text
const shown = (p) => p.evaluate(() => {
  const host = document.querySelector('#editor div.np-toc');
  const root = host && host.shadowRoot;
  if (!root) return null;
  const b = Array.from(root.querySelectorAll('button')).map((x) => x.className.slice(1) + ' ' + x.textContent);
  return b.length ? b.join(' | ') : root.textContent.replace(/^.*\}/s, '');
});

test('Insert → Table of contents lists headings 1–3 and follows them as they change', async ({ app: p }) => {
  await start(p, DOC);
  await insertToc(p);
  await expect.poll(() => shown(p)).toBe('1 One | 2 One point one | 3 Deep | 1 Two');
  // stored as an empty marker after its own title
  // (on a line of its own after the caret's: browsers differ only in empty lines)
  expect(await p.evaluate(() => document.querySelector('#editor').innerHTML)).toMatch(/^<p>intro<\/p><p><br><\/p><p><strong>Contents<\/strong><\/p>(<p><\/p>)?<div class="np-toc" contenteditable="false"><\/div>/);
  // a heading renamed, one added, one removed
  await p.locator('#editor h1', { hasText: 'Two' }).click();
  await p.keyboard.press('End');
  await p.keyboard.type(' more');
  await expect.poll(() => shown(p)).toBe('1 One | 2 One point one | 3 Deep | 1 Two more');
  await p.locator('#editor p', { hasText: /^c$/ }).click();
  await p.keyboard.press('End');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Three');
  await p.keyboard.press('ControlOrMeta+Alt+2');
  await expect.poll(() => shown(p)).toBe('1 One | 2 One point one | 3 Deep | 1 Two more | 2 Three');
  await p.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => shown(p)).not.toContain('2 Three');
  // kept, and drawn again
  await expect(p.locator('#save-status')).toHaveText(/Saved/);
  await p.reload(); await p.waitForSelector('body.ready');
  await expect.poll(() => shown(p)).toMatch(/^1 One \| 2 One point one \| 3 Deep \| 1 Two more/);
});

test('an entry jumps to its heading; no headings says where they will show', async ({ app: p }) => {
  await start(p, '<p>x</p>');
  await insertToc(p);
  await expect.poll(() => shown(p)).toBe('Headings you add will be listed here.');
  await p.evaluate(() => { const ed = document.querySelector('#editor'); ed.insertAdjacentHTML('beforeend', '<p>' + 'filler '.repeat(400) + '</p><h2>Far</h2><p>end</p>'); });
  await expect.poll(() => shown(p)).toBe('2 Far');
  await p.locator('#editor div.np-toc').locator('button', { hasText: 'Far' }).click();
  await expect.poll(() => p.evaluate(() => { const n = getSelection().anchorNode; return n && (n.nodeType === 1 ? n : n.parentElement).closest('h2') ? 'in' : 'out'; })).toBe('in');
  await p.keyboard.type('X');
  await expect(p.locator('#editor h2')).toHaveText('XFar');
});

test('Undo takes the contents out in one step, and other steps around it still undo', async ({ app: p }) => {
  await start(p, DOC);
  await p.keyboard.insertText('!');
  await insertToc(p);
  await expect.poll(() => shown(p)).toContain('1 One');
  await p.keyboard.insertText('typed');
  await p.keyboard.press('ControlOrMeta+z');
  await expect(p.locator('#editor')).not.toContainText('typed');
  await p.keyboard.press('ControlOrMeta+z');
  await expect(p.locator('#editor div.np-toc')).toHaveCount(0);
  await expect(p.locator('#editor')).not.toContainText('Contents');
  await p.keyboard.press('ControlOrMeta+z');
  await expect(p.locator('#editor p').first()).toHaveText('intro');
  await expect.poll(() => p.evaluate(() => document.querySelectorAll('#editor p').length)).toBe(4);
});

test('printed, each entry has the page its heading is on, as a link', async ({ app: p }) => {
  const filler = '<p>' + 'words '.repeat(700) + '</p>';
  await start(p, '<p>x</p><div class="np-toc" contenteditable="false"></div><h1>First</h1>' + filler + '<h2>Second</h2>' + filler + filler + '<h1>Third</h1>');
  await p.evaluate(() => { window.print = () => { window.__printed = 1; }; });
  await p.keyboard.press('ControlOrMeta+p');
  await p.waitForFunction(() => window.__printed > 0);
  const out = await p.evaluate(() => {
    const sheets = Array.from(document.querySelectorAll('#print-sheets .np-sheet'));
    const pageOf = (el) => sheets.indexOf(el.closest('.np-sheet')) + 1;
    return {
      lines: Array.from(document.querySelectorAll('#print-sheets .np-toc-line')).map((l) => l.querySelector('.np-toc-t').textContent + ' ' + l.querySelector('.np-toc-n').textContent),
      real: Array.from(document.querySelectorAll('#print-sheets h1, #print-sheets h2')).map((h) => h.textContent + ' ' + pageOf(h)),
      href: document.querySelector('#print-sheets .np-toc-line a').getAttribute('href'),
      target: document.getElementById('np-h-0').textContent,
      dots: getComputedStyle(document.querySelector('#print-sheets .np-toc-dots')).borderBottomStyle
    };
  });
  expect(out.lines).toEqual(out.real);
  expect(new Set(out.real.map((s) => s.split(' ')[1])).size).toBe(3);
  expect(out.href).toBe('#np-h-0');
  expect(out.target).toBe('First');
  expect(out.dots).toBe('dotted');
});

test('Word: a contents field with its entries and pages; Word’s own reads back as the live list', async ({ app: p }, info) => {
  await start(p, DOC);
  await insertToc(p);
  const dl = await saveAsType(p, 'docx');
  const file = info.outputPath('toc.docx');
  await dl.saveAs(file);
  const out = await p.evaluate(async (b64) => {
    const buf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    const xml = await (await NpZip.read(buf)).text('word/document.xml');
    const styles = await (await NpZip.read(buf)).text('word/styles.xml');
    const back = NpSanitize.html((await NpDocx.import(buf)).html);
    return {
      field: /<w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u <\/w:instrText>/.test(xml),
      gallery: xml.includes('<w:docPartGallery w:val="Table of Contents"/>'),
      entries: Array.from(xml.matchAll(/<w:pStyle w:val="TOC(\d)"\/>.*?<w:t[^>]*>([^<]*)<\/w:t>.*?PAGEREF (_Toc_np\d+).*?<w:t>(\d*)<\/w:t>/g)).map((m) => m[1] + ' ' + m[2] + ' ' + m[3] + ' ' + m[4]),
      marks: Array.from(xml.matchAll(/<w:bookmarkStart w:id="\d+" w:name="(_Toc_np\d+)"\/>/g)).map((m) => m[1]),
      styles: ['TOC1', 'TOC2', 'TOC3'].every((s) => styles.includes('w:styleId="' + s + '"')),
      back
    };
  }, fs.readFileSync(file).toString('base64'));
  expect(out.field).toBe(true);
  expect(out.gallery).toBe(true);
  expect(out.entries).toEqual(['1 One _Toc_np0 1', '2 One point one _Toc_np1 1', '3 Deep _Toc_np2 1', '1 Two _Toc_np3 1']);
  expect(out.marks).toEqual(['_Toc_np0', '_Toc_np1', '_Toc_np2', '_Toc_np3']);
  expect(out.styles).toBe(true);
  // read back: the title, the marker in place of the entries, the headings
  expect(out.back).toMatch(/Contents.*?<\/p><div class="np-toc" contenteditable="false"><\/div>(<p><br><\/p>)*<h1[^>]*>.*?One<\/span><\/h1>/);
  expect(out.back.match(/np-toc/g).length).toBe(1);
});

test('a Word file’s own contents (field across paragraphs, no block around it) opens as the list', async ({ app: p }) => {
  const html = await p.evaluate(async () => {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const r = (t) => '<w:r><w:t xml:space="preserve">' + t + '</w:t></w:r>';
    const f = (t) => '<w:r><w:fldChar w:fldCharType="' + t + '"/></w:r>';
    const i = (t) => '<w:r><w:instrText xml:space="preserve">' + t + '</w:instrText></w:r>';
    const entry = (t, n) => r(t) + '<w:r><w:tab/></w:r>' + f('begin') + i(' PAGEREF _Toc1 \\h ') + f('separate') + r(n) + f('end');
    const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '"><w:body>' +
      '<w:p>' + r('Before') + '</w:p>' +
      '<w:p>' + f('begin') + i(' TOC \\o "1-3" \\h ') + f('separate') + entry('Old entry', '7') + '</w:p>' +
      '<w:p>' + entry('Another', '9') + '</w:p>' +
      '<w:p>' + f('end') + '</w:p>' +
      // a table of figures is not a table of contents
      '<w:p>' + f('begin') + i(' TOC \\h \\z \\c "Figure" ') + f('separate') + r('Figure 1') + f('end') + '</w:p>' +
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' + r('Real') + '</w:p></w:body></w:document>';
    const ct = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
    const blob = NpZip.write([{ name: 'word/document.xml', data: doc }, { name: '[Content_Types].xml', data: ct }], 'application/zip');
    return NpSanitize.html((await NpDocx.import(await blob.arrayBuffer())).html);
  });
  expect(html).toContain('<div class="np-toc" contenteditable="false"></div>');
  expect(html).not.toContain('Old entry');
  expect(html).not.toContain('Another');
  expect(html).toContain('Before');
  expect(html).toContain('Figure 1');
});

test('web page and Markdown: the contents as links and as a list; a pasted page’s marker is nothing', async ({ app: p }) => {
  await start(p, DOC);
  await insertToc(p);
  const page = fs.readFileSync(await (await saveAsType(p, 'html')).path(), 'utf8');
  expect(page).toContain('<p class="np-toc-line np-toc-l1"><a href="#np-h-0"><span class="np-toc-t">One</span></a></p>');
  expect(page).toContain('<h1 id="np-h-0">One</h1>');
  expect(page).not.toContain('<h4 id=');
  const md = fs.readFileSync(await (await saveAsType(p, 'md')).path(), 'utf8');
  expect(md).toContain('**Contents**\n\n- One\n  - One point one\n    - Deep\n- Two\n\n# One');
  expect(await p.evaluate(() => NpSanitize.html('<div class="np-toc"><p>x</p></div>', { external: true }))).toBe('');
  expect(await p.evaluate(() => NpSanitize.html('<div class="np-toc evil" contenteditable="true" onclick="x()"><p>x</p></div>'))).toBe('<div class="np-toc" contenteditable="false"></div>');
  expect(await p.evaluate(() => NpSanitize.html('<div class="other" contenteditable="true">x</div>'))).toBe('<div>x</div>');
});
