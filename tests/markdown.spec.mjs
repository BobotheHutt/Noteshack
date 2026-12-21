// Markdown in and out: what is read is what was written, and what is written
// is read back the same, whatever characters the text holds.
import { test, expect } from './helpers.mjs';

const toHtml = (page, md) => page.evaluate((md) => NpMarkdown.toHtml(md), md);

// HTML → Markdown → HTML: the same content (tags and text)
const roundTrip = (page, html) => page.evaluate((html) => {
  const tidy = (h) => { const d = document.createElement('div'); d.innerHTML = h; return d.innerHTML.replace(/>\s+</g, '><').trim(); };
  const a = document.createElement('div');
  a.innerHTML = html;
  const md = NpMarkdown.fromDom(a);
  return { before: tidy(html), after: tidy(NpMarkdown.toHtml(md)), md };
}, html);

test('text that looks like Markdown comes back as the same text', async ({ app: page }) => {
  const cases = [
    '<p># not a heading</p>',
    '<p>&gt; not a quote</p>',
    '<p>- not a list</p>',
    '<p>+ not a list</p>',
    '<p>1. not a list</p>',
    '<p>2) not a list</p>',
    '<p>---</p>',
    '<p>first line<br>===</p>',
    '<p>first line<br>-</p>',
    '<p>a ~~b~~ c and *d* and _e_ and [f](g) and `h`</p>',
    '<p>a &lt;b&gt; tag and 1 &lt; 2</p>',
    '<p>path\\to\\file</p>',
    '<h2>C# and F#</h2>',
    '<h2>Ends with #</h2>',
    '<p>use <code>a\\*b</code> here</p>',
    '<p>ticks <code>a`b``c</code> inside</p>',
    '<p>starts <code>`x</code> with one</p>',
    '<p>x<sup>2</sup> and H<sub>2</sub>O</p>',
    '<p><a href="https://example.com/a_b_c/%28x%29%20y">link</a></p>',
    '<p><a href="https://example.com/x">a *star* link</a></p>',
    '<pre>```\ncode with a fence\n```</pre>',
    '<ul><li># item</li><li>1. item</li></ul>',
  ];
  for (const html of cases) {
    const r = await roundTrip(page, html);
    expect(r.after, r.md).toBe(r.before);
  }
});

test('code is read exactly as written', async ({ app: page }) => {
  expect(await toHtml(page, 'a `x\\*y` b')).toContain('<code>x\\*y</code>');
  expect(await toHtml(page, '``a`b``')).toContain('<code>a`b</code>');
  expect(await toHtml(page, '`` `x ``')).toContain('<code>`x</code>');
  expect(await toHtml(page, '`*not em*`')).toContain('<code>*not em*</code>');
});

test('addresses keep their underscores and stars', async ({ app: page }) => {
  const html = await toHtml(page, 'see [the page](https://example.com/a_b_c_d) and https://example.com/x*y*z and ![p](pic_one_two.png)');
  expect(html).toContain('href="https://example.com/a_b_c_d"');
  expect(html).toContain('href="https://example.com/x*y*z"');
  expect(html).toContain('src="pic_one_two.png"');
  expect(html).not.toContain('<em>');
  // an address with spaces and brackets is written so it reads back whole
  const back = await roundTrip(page, '<p><a href="https://example.com/a (b) c">x</a></p>');
  expect(back.after).toContain('href="https://example.com/a%20%28b%29%20c"');
});

test('headings: closing #s only after a space', async ({ app: page }) => {
  expect(await toHtml(page, '# C#')).toContain('<h1>C#</h1>');
  expect(await toHtml(page, '## Title ##')).toContain('<h2>Title</h2>');
  expect(await toHtml(page, '#hashtag')).not.toContain('<h1>');
  expect(await toHtml(page, '# Sharp \\#')).toContain('<h1>Sharp #</h1>');
});

test('superscript, subscript and escaped characters', async ({ app: page }) => {
  expect(await toHtml(page, 'x<sup>2</sup> H<sub>2</sub>O')).toContain('x<sup>2</sup> H<sub>2</sub>O');
  expect(await toHtml(page, '<b>not read</b>')).toContain('&lt;b&gt;not read&lt;/b&gt;');
  expect(await toHtml(page, '\\<sup>x')).toContain('&lt;sup&gt;x');
  const html = await toHtml(page, 'a\\=b');
  expect(html).toContain('a=b');
});
