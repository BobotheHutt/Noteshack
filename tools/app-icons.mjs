// The app's icons and install screenshots, drawn from icon.svg and the app
// itself by the browser, so they always match. Run it again when the logo or
// the app's look changes, and commit what it writes:
//
//   node tests/server.mjs 8123 &      (for the screenshots)
//   NOTESHACK_FONTS=tests/.fixtures/fontsource node tools/app-icons.mjs
//
// icon-192.png, icon-512.png       the logo as it is (Android, desktop installs)
// icon-maskable-512.png            the blue to every edge, the page inside the
//                                  safe middle (launchers crop it to a circle or squircle)
// apple-touch-icon.png (180)       on solid blue: iOS turns see-through corners black
// screenshot-wide.png, screenshot-phone.png   Chrome's richer install dialog
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = process.env.NOTESHACK_SERVER || 'http://localhost:8123/';
const BLUE = '#2563eb';

const logo = fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8');
// the logo's insides (all but its blue card), scaled about the middle, on a full blue square
const inner = logo.replace(/^[\s\S]*?<rect[^>]*fill="#2563eb"\/>/, '').replace(/<\/svg>\s*$/, '');
const onBlue = (scale) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="' + BLUE + '"/>' +
  '<g transform="translate(32 33) scale(' + scale + ') translate(-32 -33)">' + inner + '</g></svg>';

const browser = await chromium.launch();
const page = await browser.newPage();
async function draw(svg, size, name) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent('<style>html,body{margin:0;background:transparent}img{display:block;width:' + size + 'px;height:' + size + 'px}</style>' +
    '<img src="data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + '">');
  await page.locator('img').evaluate((i) => i.decode());
  await page.screenshot({ path: path.join(ROOT, name), omitBackground: true });
  console.log(name);
}
await draw(logo, 192, 'icon-192.png');
await draw(logo, 512, 'icon-512.png');
// the safe zone is a circle 80% across: the page (and pen) kept well inside it
await draw(onBlue(0.76), 512, 'icon-maskable-512.png');
await draw(onBlue(0.84), 180, 'apple-touch-icon.png');

// screenshots: a short letter in the app, wide and on a phone
const LETTER = '<h1>Garden club: spring plans</h1><p>Thank you all for a wonderful year. Here is what we agreed for the spring:</p>' +
  '<ul><li>Seed swap on the <b>first Saturday</b> in March</li><li>New raised beds by the east fence</li><li>A rota for watering in the summer</li></ul>' +
  '<p>Bring gloves, a trowel and anything you would like to share. Tea and cake as always.</p><p><i>— Maria</i></p>';
async function shot(viewport, name) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const fonts = process.env.NOTESHACK_FONTS;
  if (fonts) {
    await context.route(/cdn\.jsdelivr\.net\/npm\/@fontsource\//, (route) => {
      const m = route.request().url().match(/@fontsource\/([^/]+)\/(.+)$/);
      const file = m && path.join(fonts, m[1], m[2]);
      return fs.existsSync(file) ? route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { 'access-control-allow-origin': '*', 'content-type': /json$/.test(file) ? 'application/json' : 'font/woff2' } }) : route.fulfill({ status: 404, body: '' });
    });
  }
  await context.addInitScript(() => { localStorage.setItem('np.welcome', 'hidden'); localStorage.setItem('np.safari-note', 'shown'); });
  const p = await context.newPage();
  await p.goto(SERVER);
  await p.waitForSelector('body.ready');
  await p.evaluate((html) => {
    const ed = document.getElementById('editor');
    ed.focus();
    document.execCommand('selectAll');
    document.execCommand('insertHTML', false, html);
  }, LETTER);
  // the cursor at the start, so the toolbar shows plain text
  await p.keyboard.press('Control+Home');
  await p.waitForTimeout(1500);
  await p.evaluate(() => document.activeElement.blur());
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(ROOT, name) });
  console.log(name);
  await context.close();
}
await shot({ width: 1280, height: 800 }, 'screenshot-wide.png');
await shot({ width: 390, height: 844 }, 'screenshot-phone.png');
await browser.close();
