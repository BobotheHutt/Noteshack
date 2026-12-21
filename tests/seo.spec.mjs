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

// Installing it: the icons phones and computers use, at the sizes they claim
test('the home-screen icons and install screenshots are there, as the manifest says', async ({ app: p }) => {
  const m = JSON.parse(fs.readFileSync('manifest.webmanifest', 'utf8'));
  expect(m.id).toBe('./');
  const pngSize = (f) => { const b = fs.readFileSync(f); return b.readUInt32BE(16) + 'x' + b.readUInt32BE(20); };
  for (const i of [...m.icons, ...m.screenshots].filter((i) => i.type === 'image/png')) expect(pngSize(i.src), i.src).toBe(i.sizes);
  const icon = (size, purpose) => m.icons.find((i) => i.sizes === size && i.type === 'image/png' && i.purpose === purpose);
  expect(icon('192x192', 'any')).toBeTruthy();
  expect(icon('512x512', 'any')).toBeTruthy();
  expect(icon('512x512', 'maskable')).toBeTruthy();
  expect(m.screenshots.map((s) => s.form_factor).sort()).toEqual(['narrow', 'wide']);
  // what the page links for iPhone and iPad
  const apple = await p.evaluate(() => [document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'), document.querySelector('meta[name="apple-mobile-web-app-title"]').content]);
  expect(apple).toEqual(['apple-touch-icon.png', 'Noteshack']);
  expect(pngSize('apple-touch-icon.png')).toBe('180x180');
  // looked at pixel by pixel: the iPhone's has no see-through corners; the
  // maskable one has only its blue outside the middle circle a launcher keeps
  const seen = await p.evaluate(async (files) => {
    const out = {};
    for (const f of files) {
      const img = new Image();
      img.src = f;
      await img.decode();
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      const [r0, g0, b0] = d;
      let clear = 0, outside = 0;
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        const k = (y * img.width + x) * 4;
        if (d[k + 3] < 255) clear++;
        const dist = Math.hypot(x + 0.5 - img.width / 2, y + 0.5 - img.height / 2);
        if (dist > img.width * 0.4 && Math.abs(d[k] - r0) + Math.abs(d[k + 1] - g0) + Math.abs(d[k + 2] - b0) > 12) outside++;
      }
      out[f] = { clear, outside };
    }
    return out;
  }, ['apple-touch-icon.png', 'icon-maskable-512.png']);
  expect(seen['apple-touch-icon.png'].clear).toBe(0);
  expect(seen['icon-maskable-512.png']).toEqual({ clear: 0, outside: 0 });
});
