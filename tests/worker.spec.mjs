// Noteshack's online translator (worker/index.js), run here with a stand-in
// for Workers AI: who it answers, what it takes, what it says back.
import { test, expect } from '@playwright/test';
import worker, { Budget, DAY, SHARE, tokens, groups, estimate, visitorOf } from '../worker/index.js';

const ORIGIN = 'https://noteshack.org';
const ask = (body, { origin = ORIGIN, method = 'POST', path = '/translate', ip = '203.0.113.7' } = {}, env) => worker.fetch(new Request('https://api.noteshack.org' + path, {
  method, headers: Object.assign({ 'content-type': 'application/json', 'cf-connecting-ip': ip }, origin ? { origin } : {}), body: method === 'POST' ? JSON.stringify(body) : undefined
}), env);
const ai = (fn) => ({ AI: { run: async (model, q) => fn(model, q) } });
// Gemma answers like OpenAI's chat API, with the JSON asked for; M2M-100
// with the text
const GEMMA = '@cf/google/gemma-4-26b-a4b-it';
const chat = (fn) => (model, q) => {
  if (model !== GEMMA) return { translated_text: q.target_lang + ':' + q.text };
  const to = /into (\w+)\./.exec(q.messages[0].content)[1];
  return { choices: [{ message: { content: fn(JSON.parse(q.messages[1].content), to) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } };
};
const good = ai(chat((list, to) => JSON.stringify({ t: list.map((t) => to + ':' + t) })));

test.skip(({ browserName }) => browserName !== 'chromium', 'no browser needed: once is enough');

test('translates for noteshack.org, and only for it', async () => {
  const r = await ask({ from: 'en', to: 'sv', texts: ['Hello there.', '123'] }, {}, good);
  expect(r.status).toBe(200);
  expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  expect(await r.json()).toEqual({ texts: ['Swedish:Hello there.', '123'] });
  expect((await ask({ from: 'en', to: 'sv', texts: ['Hi'] }, { origin: 'https://example.com' }, good)).status).toBe(403);
  expect((await ask({ from: 'en', to: 'sv', texts: ['Hi'] }, { origin: null }, good)).status).toBe(403);
  const pre = await ask(null, { method: 'OPTIONS' }, good);
  expect(pre.status).toBe(204);
  expect(pre.headers.get('access-control-allow-methods')).toBe('POST');
});

test('turns away what it does not take', async () => {
  for (const body of [{ from: 'en', to: 'xx', texts: ['Hi'] }, { from: 'en', to: 'en', texts: ['Hi'] }, { from: 'en', to: 'sv', texts: [] },
    { from: 'en', to: 'sv', texts: Array(33).fill('Hi') }, { from: 'en', to: 'sv', texts: ['a'.repeat(2001)] },
    { from: 'en', to: 'sv', texts: Array(7).fill('a'.repeat(1900)) }, { from: 'en', to: 'sv', texts: [5] }]) {
    expect((await ask(body, {}, good)).status).toBe(400);
  }
  expect((await ask(null, { path: '/other' }, good)).status).toBe(404);
});

test('says when the day’s allowance or a visitor’s limit is reached', async () => {
  const spent = ai(() => { throw new Error('4006: you have used up your daily free allocation of 10,000 neurons'); });
  const r = await ask({ from: 'en', to: 'sv', texts: ['Hi'] }, {}, spent);
  expect(r.status).toBe(429);
  expect(await r.json()).toEqual({ error: 'limit' });
  // a visitor's limit is "busy" (the app waits and tries again), not the day's
  const limited = Object.assign({ LIMIT: { limit: async () => ({ success: false }) } }, good);
  const busy = await ask({ from: 'en', to: 'sv', texts: ['Hi'] }, {}, limited);
  expect(busy.status).toBe(429);
  expect(await busy.json()).toEqual({ error: 'busy' });
  const broken = ai(() => { throw new Error('model error'); });
  expect((await ask({ from: 'en', to: 'sv', texts: ['Hi'] }, {}, broken)).status).toBe(502);
});

// the real Budget, with its storage kept in memory: what Cloudflare runs
const budget = () => {
  const kept = new Map();
  const alarms = [];
  const storage = {
    get: async (k) => kept.get(k), put: async (k, v) => { kept.set(k, v); },
    delete: async (k) => { for (const x of [].concat(k)) kept.delete(x); },
    list: async ({ prefix }) => new Map([...kept].filter(([k]) => k.startsWith(prefix))),
    setAlarm: async (t) => { alarms.push(t); }
  };
  const b = new Budget({ storage });
  const stub = { fetch: (url, init) => b.fetch(new Request(url, init)) };
  return { kept, alarms, b, BUDGET: { idFromName: (n) => n, get: (id) => { expect(id).toBe('translate'); return stub; } } };
};

test('Gemma translates a few paragraphs at a time, tags kept; M2M-100 stands in, as plain text', async () => {
  // groups of up to 12 texts and 3,000 characters; texts without words are left out
  expect(groups(['a', '1', 'b'])).toEqual([[0, 2]]);
  expect(groups(Array(13).fill('a')).map((g) => g.length)).toEqual([12, 1]);
  expect(groups(['a'.repeat(1900), 'b'.repeat(1900)])).toEqual([[0], [1]]);
  const asked = [];
  const env = ai((model, q) => { asked.push(model); return chat((list, to) => JSON.stringify({ t: list.map((t) => to + ':' + t) }))(model, q); });
  const r = await ask({ from: 'en', to: 'de', texts: ['Hello <x1>there</x1>.', 'See <x2/> &lt; you'] }, {}, env);
  expect(await r.json()).toEqual({ texts: ['German:Hello <x1>there</x1>.', 'German:See <x2/> &lt; you'] });
  expect(asked).toEqual([GEMMA]);
  // the wrong number back, or no JSON: each text by M2M-100, without its tags
  for (const answer of [() => '{"t": ["one"]}', () => 'Sorry, I cannot.', () => { throw new Error('model error'); }]) {
    const env2 = ai(chat(answer));
    const r2 = await ask({ from: 'en', to: 'de', texts: ['Hello <x1>there</x1>.', 'See <x2/> &lt; you'] }, {}, env2);
    expect(await r2.json()).toEqual({ texts: ['de:Hello there.', 'de:See  &lt; you'] });
  }
  // a code fence round the JSON is fine
  const fenced = ai(chat((list) => '```json\n' + JSON.stringify({ t: list.map((t) => 'x' + t) }) + '\n```'));
  expect(await (await ask({ from: 'en', to: 'de', texts: ['Hi'] }, {}, fenced)).json()).toEqual({ texts: ['xHi'] });
});

test('stops translating for the day once a dollar is spent', async () => {
  // counted in millionths of a dollar
  expect(DAY).toBe(1e6);
  // a token for 3 bytes, plus 4: English is counted high, Chinese about right
  expect(tokens('Good morning, how are you?')).toBe(13);
  expect(tokens('早上好')).toBe(7);
  // held first: the text and the instructions in at $0.10, twice the text out at $0.30
  expect(estimate(['Hello there.', '123'])).toBe(Math.ceil((tokens('Hello there.') + 300) * 0.10 + 2 * tokens('Hello there.') * 0.30));

  const { kept, BUDGET } = budget();
  const env = Object.assign({ BUDGET }, good);
  const day = new Date().toISOString().slice(0, 10);
  const r = await ask({ from: 'en', to: 'sv', texts: ['Hello there.', '123'] }, {}, env);
  expect(r.status).toBe(200);
  // then put right to what Gemma says it used: 100 tokens in, 20 out
  expect(kept.get('spent')).toEqual({ day, used: 100 * 0.10 + 20 * 0.30 });

  // nearly spent: what would pass the budget is turned away, and not counted
  kept.set('spent', { day, used: DAY - 10 });
  const over = await ask({ from: 'en', to: 'sv', texts: ['Hello there.'] }, {}, env);
  expect(over.status).toBe(429);
  expect(await over.json()).toEqual({ error: 'limit' });
  expect(kept.get('spent').used).toBe(DAY - 10);
  // a day later it starts again from nothing
  kept.set('spent', { day: '2000-01-01', used: DAY });
  expect((await ask({ from: 'en', to: 'sv', texts: ['Hello there.'] }, {}, env)).status).toBe(200);
  expect(kept.get('spent').day).toBe(day);
  // no budget answering: nothing is translated
  const down = Object.assign({ BUDGET: { idFromName: (n) => n, get: () => ({ fetch: async () => { throw new Error('down'); } }) } }, good);
  expect((await ask({ from: 'en', to: 'sv', texts: ['Hi'] }, {}, down)).status).toBe(502);
});

test('a problem report is filed on GitHub, shown as written; a bot’s is dropped', async () => {
  const filed = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    filed.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ html_url: 'https://github.com/BobotheHutt/Noteshack/issues/7' }), { status: 201 });
  };
  try {
    const env = Object.assign({ GITHUB_TOKEN: 'key' }, good);
    const send = (body) => ask(body, { path: '/report' }, env);
    const r = await send({ what: 'The PDF would not save.\n~~~\n@someone ![x](https://example.com/x.png)', steps: 'Clicked Download.', version: '2026.10.29-48', browser: 'Chrome 141 on Windows', lang: 'es' });
    // the other fields are not shown as written, so only plain characters stay in them
    await send({ what: 'The PDF would not save at all.', version: '1 @someone', browser: '![x](https://example.com/x.png) **Edge**', lang: '<b>es</b>' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ url: 'https://github.com/BobotheHutt/Noteshack/issues/7' });
    expect(filed.length).toBe(2);
    expect(filed[1].body.body).toContain('**Noteshack** 1 someone · **Browser** x(httpsexample.comx.png) Edge · **App language** besb');
    expect(filed[1].body.body).not.toMatch(/@|!\[|<b>/);
    filed.splice(1);
    expect(filed[0].url).toBe('https://api.github.com/repos/BobotheHutt/Noteshack/issues');
    expect(filed[0].auth).toBe('Bearer key');
    expect(filed[0].body.title).toBe('Report: The PDF would not save. ~~~ @someone ![x](https://example.com/x.png)');
    const body = filed[0].body.body;
    // what they wrote sits in a block GitHub shows as it is, which it cannot close
    expect(body).toContain('~~~text\nThe PDF would not save.\n∼∼∼\n@someone');
    expect(body.match(/^~~~/gm).length).toBe(4);
    expect(body).toContain('**Noteshack** 2026.10.29-48 · **Browser** Chrome 141 on Windows · **App language** es');
    // a bot's (the hidden field filled in): thanked, not filed
    expect((await send({ what: 'Buy cheap things here now', website: 'http://spam.example' })).status).toBe(200);
    // too short, too long, not text
    for (const b of [{ what: 'broken' }, { what: 'x'.repeat(4001) }, { what: 'The PDF would not save.', steps: 5 }]) expect((await send(b)).status).toBe(400);
    expect(filed.length).toBe(1);
    // GitHub refusing it
    globalThis.fetch = async () => new Response('{}', { status: 401 });
    expect((await send({ what: 'The PDF would not save at all.' })).status).toBe(502);
    // its own, stricter limit
    const limited = Object.assign({ REPORTS: { limit: async () => ({ success: false }) } }, env);
    expect((await ask({ what: 'The PDF would not save at all.' }, { path: '/report' }, limited)).status).toBe(429);
  } finally {
    globalThis.fetch = real;
  }
});

test('each visitor has a cent of the day, kept under a code that is gone at midnight', async () => {
  expect(SHARE).toBe(10000);
  // a visitor: an IPv4 address, or an IPv6 address's /64
  expect(visitorOf('203.0.113.7')).toBe('203.0.113.7');
  expect(visitorOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(visitorOf('2001:db8:abcd:12:1:2:3:4')).toBe('2001:db8:abcd:12::/64');
  expect(visitorOf('2001:db8:abcd:12::99')).toBe('2001:db8:abcd:12::/64');
  expect(visitorOf('2001:DB8::1')).toBe('2001:db8:0:0::/64');

  const { kept, alarms, b, BUDGET } = budget();
  const env = Object.assign({ BUDGET }, good);
  const body = { from: 'en', to: 'sv', texts: ['Hello there.'] };
  const one = '2001:db8:abcd:12::1';
  // Gemma says 100 tokens in, 20 out: 16 millionths a request
  for (let i = 0; i < 3; i++) expect((await ask(body, { ip: one }, env)).status).toBe(200);
  const codes = () => [...kept.keys()].filter((k) => k.startsWith('v:'));
  expect(codes()).toHaveLength(1);
  const code = codes()[0];
  expect(kept.get(code).used).toBe(3 * 16);
  // no address is kept, only the code
  expect(JSON.stringify([...kept])).not.toContain('2001');
  expect(code).toMatch(/^v:[0-9a-f]{32}$/);
  expect(alarms).toHaveLength(1);
  expect(alarms[0]).toBeGreaterThan(Date.now());
  expect(new Date(alarms[0]).toISOString()).toMatch(/T00:00:00.000Z$/);

  // the share nearly used: this visitor is turned away, and nothing is counted
  kept.set(code, { day: kept.get(code).day, used: SHARE - 10 });
  const spent = kept.get('spent').used;
  const r = await ask(body, { ip: '2001:db8:abcd:12:ffff::2' }, env); // the same /64
  expect(r.status).toBe(429);
  expect(await r.json()).toEqual({ error: 'share' });
  expect(kept.get(code).used).toBe(SHARE - 10);
  expect(kept.get('spent').used).toBe(spent);
  // someone else still translates
  expect((await ask(body, { ip: '198.51.100.4' }, env)).status).toBe(200);
  expect(codes()).toHaveLength(2);
  // the day's limit comes first
  kept.set('spent', { day: kept.get('spent').day, used: DAY });
  expect(await (await ask(body, { ip: one }, env)).json()).toEqual({ error: 'limit' });

  // midnight: every visitor and the key are deleted
  await b.alarm();
  expect(codes()).toHaveLength(0);
  expect(kept.has('salt')).toBe(false);
  kept.set('spent', { day: '2000-01-01', used: 0 });
  expect((await ask(body, { ip: one }, env)).status).toBe(200);
  expect(kept.get(codes()[0]).used).toBe(16);
  expect(codes()[0]).not.toBe(code);
});
