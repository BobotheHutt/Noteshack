// Read text: the words in a picture of a text document (a screenshot
// pasted in) go into the document below it, in one step Undo takes back.
import { test, expect, waitToast } from './helpers.mjs';

// a picture drawn in the page, pasted into the editor as the Snipping Tool's would be
async function pastePicture(p, lines, look = {}) {
  await p.click('#editor');
  await p.keyboard.type('Before the picture');
  await p.evaluate(async ([lines, look]) => {
    const c = document.createElement('canvas');
    c.width = 760;
    c.height = 40 + lines.length * 26;
    const g = c.getContext('2d');
    g.fillStyle = look.ground || '#fff';
    g.fillRect(0, 0, c.width, c.height);
    // a title bar, light letters on dark blue
    if (look.bar) { g.fillStyle = '#20374f'; g.fillRect(0, 0, c.width, 30); g.fillStyle = '#fff'; g.font = 'bold 16px sans-serif'; g.fillText(look.bar, 20, 21); }
    g.fillStyle = look.ink || '#222';
    g.font = '17px sans-serif';
    lines.forEach((t, i) => g.fillText(t, 20, (look.bar ? 60 : 34) + i * 26));
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'image.png', { type: 'image/png' }));
    // (Firefox leaves out a made-up paste event's clipboard, so it is set on the event)
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: dt });
    document.querySelector('#editor').dispatchEvent(ev);
  }, [lines, look]);
  await expect(p.locator('#editor img')).toHaveCount(1);
  await p.locator('#editor img').click();
}

test('the text in a pasted picture goes in below it, and Undo takes it back', async ({ app: p }) => {
  await pastePicture(p, ['The quarterly report is due on Friday morning, and the', 'budget review follows next week.', 'Bring the signed forms.']);
  const before = await p.locator('#editor').innerHTML();
  await p.click('#ctxbar button:has-text("Read text")');
  await expect(p.locator('#editor p', { hasText: 'Bring' })).toHaveCount(1, { timeout: 120000 });
  const text = await p.locator('#editor').innerText();
  for (const w of ['quarterly report', 'Friday', 'budget review', 'next week', 'signed forms']) expect(text).toContain(w);
  // the picture and the line it is on are as they were; the text follows, a line apart
  const paras = await p.locator('#editor > p').evaluateAll((ps) => ps.map((n) => n.textContent.trim() + (n.querySelector('img') ? ' [picture]' : '')));
  expect(paras[0]).toBe('Before the picture [picture]');
  expect(paras[1]).toBe('');
  expect(paras.slice(2).join(' ')).toMatch(/quarterly.*Friday.*budget.*week.*signed forms/);
  // wrapped lines are one paragraph; the line that stops short ends it
  expect(paras.find((t) => /quarterly/.test(t))).toMatch(/budget review/);
  await p.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => p.locator('#editor').innerHTML()).toBe(before);
});

test('a screenshot in dark mode, and a dark title bar, read as well', async ({ app: p }) => {
  await pastePicture(p, ['Your order has shipped and arrives on Thursday.', 'Track it from the orders page.'], { ground: '#1f1f1f', ink: '#e8e8e8', bar: 'Order details' });
  await p.click('#ctxbar button:has-text("Read text")');
  await expect(p.locator('#editor p', { hasText: 'Track' })).toHaveCount(1, { timeout: 120000 });
  const paras = await p.locator('#editor > p').evaluateAll((ps) => ps.map((n) => n.textContent.trim()));
  expect(paras).toContain('Order details');
  expect(paras.join(' ')).toMatch(/order has shipped and arrives on Thursday/);
  expect(paras.join(' ')).toContain('Track it from the orders page');
});

test('a picture with no text in it says so', async ({ app: p }) => {
  await pastePicture(p, []);
  await p.click('#ctxbar button:has-text("Read text")');
  await waitToast(p, /No text was found in this picture/, 120000);
  await expect(p.locator('#editor > p')).toHaveCount(1);
});
