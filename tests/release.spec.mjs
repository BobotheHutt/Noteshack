// A release: each of the app's own files is loaded as file?v=N, N being the
// release in sw.js, so no cache on the way (Cloudflare's, the browser's) can
// serve new pages with old code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
test.skip(({ browserName }) => browserName !== 'chromium', 'no browser needed: once is enough');

test('every file the page loads carries the release number', () => {
  const release = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const CACHE = 'noteshack-v(\d+)'/)[1];
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const own = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u));
  expect(own.length).toBeGreaterThan(15);
  expect(own.filter((u) => !u.endsWith('?v=' + release)), 'files without ?v=' + release).toEqual([]);
});

test('the version shown ends with the release, which the update check compares', () => {
  const release = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const CACHE = 'noteshack-v(\d+)'/)[1];
  const version = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8').match(/const APP_VERSION = '([^']+)'/)[1];
  expect(version.split('-').pop()).toBe(release);
});

// The offline cache keeps what the page loads under the very address it
// loads it by: a file left out, or kept without its ?v=, would be missing
// offline or answered by an older release's copy.
test('the offline cache holds every file the page loads, as it loads it', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const { ASSETS, CACHE } = new Function('self', 'caches', 'location', sw + ';return { ASSETS, CACHE };')({ addEventListener() {} }, {}, {});
  const v = '?v=' + CACHE.match(/(\d+)$/)[1];
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const wanted = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u));
  // translations, workers and code loaded later, each with the page's ?v=
  for (const f of fs.readdirSync(path.join(ROOT, 'locales'))) wanted.push('locales/' + f + v);
  for (const f of fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    for (const m of src.matchAll(/'(js\/[\w-]+\.js)\?' \+ \(?window\.NP_V/g)) wanted.push(m[1] + v);
  }
  expect(wanted.length).toBeGreaterThan(25);
  expect(wanted.filter((u) => !ASSETS.includes('./' + u)), 'not in the offline cache').toEqual([]);
  // nothing kept that is not loaded so
  const own = ASSETS.filter((u) => u.includes('?v='));
  expect(own.filter((u) => !wanted.includes(u.slice(2)) || !fs.existsSync(path.join(ROOT, u.slice(2).split('?')[0]))), 'kept but not loaded').toEqual([]);
});
