// What search engines and shared links see: the page's title, description,
// one address, link card and schema.org data; the about page; the sitemap
// and robots file.
import fs from 'node:fs';
import { test, expect } from './helpers.mjs';

test.skip(({ browserName }) => browserName !== 'chromium', 'files and tags: once is enough');

test('the page tells search engines and shared links what it is', async ({ app: p }) => {
  // a blank, unnamed document keeps the page's own title; a named one shows its name
  await expect(p).toHaveTitle('Noteshack: free PDF editor and word processor, private and offline');
  await p.click('#editor');
  await p.keyboard.type('Garden plan');
  await expect(p).toHaveTitle('Garden plan — Noteshack');
  const head = await p.evaluate(() => {
    const meta = (k) => (document.querySelector(`meta[name="${k}"], meta[property="${k}"]`) || {}).content;
    return {
      canonical: document.querySelector('link[rel=canonical]').href,
      description: meta('description'), image: meta('og:image'), card: meta('twitter:card'),
      ld: JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)
    };
  });
  expect(head.canonical).toBe('https://noteshack.org/');
  expect(head.description.length).toBeLessThanOrEqual(160);
  expect(head.image).toBe('https://noteshack.org/share.png');
  expect(head.card).toBe('summary_large_image');
  // the site's name, also written "Note Shack" (what Google shows and matches)
  const [site, app] = head.ld['@graph'];
  expect(site).toEqual({ '@type': 'WebSite', name: 'Noteshack', alternateName: ['Note Shack'], url: 'https://noteshack.org/' });
  expect(app).toMatchObject({ '@type': 'WebApplication', url: 'https://noteshack.org/', offers: { price: '0' } });
  // the card's picture is a 1200 × 630 PNG
  const png = fs.readFileSync('share.png');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
});

test('the about page opens on its own, cleanly, and leads to the app', async ({ page: p, errors }) => {
  await p.goto('/about.html');
  await expect(p.locator('h1')).toContainText('free PDF editor and word processor');
  await expect(p.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://noteshack.org/about.html');
  await expect(p.locator('a.open').first()).toHaveAttribute('href', './');
  expect(errors).toEqual([]);
});

test('the sitemap lists the pages, and robots.txt points to it', async () => {
  const urls = [...fs.readFileSync('sitemap.xml', 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  expect(urls).toEqual(['https://noteshack.org/', 'https://noteshack.org/about.html']);
  for (const u of urls) expect(fs.existsSync(u.replace('https://noteshack.org/', '') || 'index.html')).toBe(true);
  expect(fs.readFileSync('robots.txt', 'utf8')).toContain('Sitemap: https://noteshack.org/sitemap.xml');
});
