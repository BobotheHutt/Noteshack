// Accessibility: the page and its dialogs checked with axe-core (a test-only
// tool), the keyboard reaching what scrolls, focus shown, and motion that
// stops when the system asks for less.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect, openFile } from './helpers.mjs';

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

// serious and critical findings, in what is on screen (the open dialog, if one is)
async function findings(p) {
  if (!(await p.evaluate(() => !!window.axe))) await p.evaluate(AXE);
  return p.evaluate(async () => {
    const d = document.querySelector('dialog[open]');
    const r = await window.axe.run(d || document, { resultTypes: ['violations'] });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => v.id + ': ' + v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' ' + (n.any[0] && n.any[0].message)).join(', '));
  });
}
const menu = (p, action) => p.evaluate((a) => document.querySelector('[data-action="' + a + '"]').click(), action);

for (const theme of ['light', 'dark']) test('the page and every kind of dialog have no serious accessibility problems: ' + theme, async ({ app: p }) => {
  await p.emulateMedia({ colorScheme: theme });
  await p.click('#editor');
  await p.keyboard.type('Some words.');
  expect(await findings(p)).toEqual([]);
  for (const a of ['about', 'storage', 'report', 'shortcuts', 'page-setup', 'translate', 'save-as']) {
    await menu(p, a);
    const d = p.locator('dialog[open]');
    await expect(d, a).toBeVisible();
    // named by its heading
    const name = await d.evaluate((d) => document.getElementById(d.getAttribute('aria-labelledby')).textContent);
    expect(name).toBe(await d.locator('h2').textContent());
    expect(await findings(p), a).toEqual([]);
    await p.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
  }
});

test('a PDF open: no serious accessibility problems', async ({ app: p }) => {
  await openFile(p, 'letter.pdf');
  await p.waitForSelector('.pdf-page canvas');
  expect(await findings(p)).toEqual([]);
});

test('a dialog says what it is about, and a long one scrolls from the keyboard', async ({ app: p }) => {
  // described by its text
  await menu(p, 'report');
  const d = p.locator('dialog[open]');
  const described = await d.evaluate((d) => document.getElementById(d.getAttribute('aria-describedby')).textContent);
  expect(described).toContain('Something not working');
  await p.keyboard.press('Escape');
  // too tall for the window: its body takes focus and scrolls with the keys
  await p.setViewportSize({ width: 900, height: 420 });
  await menu(p, 'shortcuts');
  const body = d.locator('.dlg-body');
  await expect(body).toHaveAttribute('tabindex', '0');
  await body.focus();
  await p.keyboard.press('PageDown');
  await expect.poll(() => body.evaluate((b) => b.scrollTop)).toBeGreaterThan(0);
  await p.keyboard.press('Escape');
  // one that fits is not an extra stop on the way
  await p.setViewportSize({ width: 1280, height: 900 });
  await menu(p, 'about');
  await expect(d.locator('.dlg-body')).not.toHaveAttribute('tabindex', /.*/);
});

test('the toolbar’s lists show a clear ring when reached by the keyboard', async ({ app: p }) => {
  await p.locator('#tb-font').focus();
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  const ring = await p.locator('#tb-font').evaluate((e) => { const s = getComputedStyle(e); return [s.outlineStyle, parseFloat(s.outlineWidth)]; });
  expect(ring[0]).toBe('solid');
  expect(ring[1]).toBeGreaterThanOrEqual(2);
});

test('with less motion asked for, nothing slides or fades', async ({ app: p }) => {
  await p.emulateMedia({ reducedMotion: 'reduce' });
  const moving = await p.evaluate(() => [...document.querySelectorAll('*')].filter((e) => {
    const s = getComputedStyle(e);
    return s.transitionDuration.split(',').some((d) => parseFloat(d) > 0) || s.animationDuration.split(',').some((d) => parseFloat(d) > 0);
  }).map((e) => e.className || e.tagName));
  expect(moving).toEqual([]);
  // and without the request, the sidebar still slides
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await p.evaluate(() => getComputedStyle(document.querySelector('.sidebar')).transitionDuration)).not.toBe('0s');
});
