/* Noteshack's online service: api.noteshack.org, a Cloudflare Worker.
   Answers only noteshack.org, with a limit for each visitor and a daily
   spending cap on translating. Nothing is logged, and no text is kept; the
   cap keeps only today's spending, in the Durable Object Budget: for the
   whole service, and for each visitor under a code made from their address
   with a key that changes every day, all deleted at midnight UTC.

   POST /translate  { from, to, texts: [string] }  →  { texts: [string] }
     Used only when someone picks "Online" in Tools → Translate. The text is
     translated by Workers AI and sent back: by Google's Gemma 4 (Apache
     2.0), a few paragraphs at a time so each is translated with those around
     it, keeping the numbered tags (<x1>…</x1>, <x2/>) that stand for the
     formatting (js/translate.js); where that fails, by Meta's M2M-100 (MIT
     License), as plain text.
   POST /report  { what, steps, version, browser, lang, website }  →  { url }
     Tools → Report a problem: filed as an issue on Noteshack's GitHub
     (public), with the GitHub key (GITHUB_TOKEN) kept here. `website` is a
     field people never see; a report with it filled in came from a bot, and
     is thanked and dropped.

   Errors: { error: 'busy' } (429: too many requests from this visitor this
   minute; try again shortly), { error: 'share' } (429: this visitor's share
   of today's budget is spent, until midnight UTC), { error: 'limit' } (429:
   today's budget is spent, until midnight UTC), { error: 'bad' } (400), { error: 'failed' }
   (502).

   Deployed by tools/worker.py, with the AI binding (AI), rate limits
   (LIMIT; REPORTS, stricter), the budget (BUDGET) and the GitHub key. */

const MODEL = '@cf/google/gemma-4-26b-a4b-it';
const FALLBACK = '@cf/meta/m2m100-1.2b';
const ORIGINS = ['https://noteshack.org', 'https://www.noteshack.org'];
// the languages the model translates, as the app names them; Basque and
// Chinese written the traditional way are not among them
export const LANGS = ['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'pl', 'sv', 'da', 'no', 'fi', 'cs', 'sk', 'hu', 'ro', 'hr', 'sl', 'et', 'lv', 'lt',
  'el', 'ru', 'uk', 'bg', 'sr', 'tr', 'ar', 'he', 'fa', 'ur', 'hi', 'bn', 'ta', 'te', 'mr', 'gu', 'pa', 'zh', 'ja', 'ko', 'th', 'vi', 'id',
  'ms', 'tl', 'sw', 'ca', 'gl', 'ga', 'cy', 'is', 'af'];
const MAX_TEXTS = 32;
const MAX_TEXT = 2000;
const MAX_TOTAL = 12000;
const REPO = 'BobotheHutt/Noteshack';

// The daily cap. The account is on Workers Paid, so Workers AI past its free
// daily allowance is billed, not stopped. The cap counts from $0 (the free
// allowance is shared with another project), in millionths of a dollar.
// Prices are dollars a million tokens: Gemma 4 $0.10 in and $0.30 out,
// M2M-100 $0.342 either way.
const BUDGET_USD = 1;
export const DAY = BUDGET_USD * 1e6;
// Each visitor's share of it: a cent, about 10,000 words of English (fewer
// in languages written with more bytes, as Chinese). The app says "about
// 10,000 words a day".
export const SHARE = 0.01 * 1e6;
const PRICE = { in: 0.10, out: 0.30, fallback: 0.342 };
// Tokens, before a model says how many it used, are estimated on the high
// side: one for every 3 bytes of UTF-8 (about 4 letters of a European
// language make one; a Chinese or Hindi letter is 3 bytes, about a token),
// and 4 more for each text's start and end.
export const tokens = (text) => Math.ceil(new TextEncoder().encode(text).length / 3) + 4;
const PROMPT_TOKENS = 300; // the instructions sent with each group

// A visitor: an IPv4 address, or an IPv6 address's network (its first 64
// bits: one home or phone has a whole network of them).
export function visitorOf(ip) {
  ip = String(ip || '').trim().toLowerCase();
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (v4 && (!ip.includes(':') || ip.startsWith('::ffff:'))) return v4[1];
  if (!ip.includes(':')) return ip || 'unknown';
  const [a, b] = ip.split('::');
  const head = a ? a.split(':') : [];
  const tail = b ? b.split(':') : [];
  const all = head.concat(Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), tail);
  return all.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}

const nextMidnight = () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.getTime(); };

/* Today's spending, in millionths of a dollar: one for the whole service
   (BUDGET, named 'translate'), and each visitor's. POST { spent, force,
   visitor } adds it to both and answers { ok: true }, or, unless forced,
   { ok: false, why: 'limit' | 'share' } when it would pass the day's budget
   or the visitor's share, and adds nothing. A visitor is kept as a code
   made from it with a key that changes every day (never as an address),
   and every visitor and the key are deleted at midnight UTC. A Durable
   Object takes one request at a time, so the counts are exact. */
export class Budget {
  constructor(ctx) { this.storage = ctx.storage; }
  async fetch(req) {
    const { spent: n, force, visitor } = await req.json();
    const day = new Date().toISOString().slice(0, 10);
    const today = await this.storage.get('spent');
    const used = today && today.day === day ? today.used : 0;
    let key = null;
    let mine = 0;
    if (visitor) {
      key = 'v:' + (await this.code(day, String(visitor)));
      const v = await this.storage.get(key);
      mine = v && v.day === day ? v.used : 0;
    }
    if (!force && used + n > DAY) return Response.json({ ok: false, why: 'limit' });
    if (!force && key && mine + n > SHARE) return Response.json({ ok: false, why: 'share' });
    await this.storage.put('spent', { day, used: used + n });
    if (key) await this.storage.put(key, { day, used: Math.max(0, mine + n) });
    return Response.json({ ok: true });
  }
  // the visitor as a code: SHA-256 of today's key and the visitor
  async code(day, visitor) {
    let salt = await this.storage.get('salt');
    if (!salt || salt.day !== day) {
      // a new day: yesterday's visitors and key go
      await this.forget();
      const k = new Uint8Array(32);
      crypto.getRandomValues(k);
      salt = { day, key: Array.from(k, (b) => b.toString(16).padStart(2, '0')).join('') };
      await this.storage.put('salt', salt);
      await this.storage.setAlarm(nextMidnight());
    }
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt.key + '|' + visitor));
    return Array.from(new Uint8Array(h).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  async forget() {
    const keys = [...(await this.storage.list({ prefix: 'v:' })).keys()];
    if (keys.length) await this.storage.delete(keys);
    await this.storage.delete('salt');
  }
  // midnight UTC: every visitor's count and the key deleted
  async alarm() { await this.forget(); }
}

/* ----- translating ----- */

const hasWords = (t) => /\p{L}/u.test(t);
const TAG = /<\/?x\d+\/?>/g;
const names = new Intl.DisplayNames(['en'], { type: 'language' });
const nameOf = (code) => { try { return names.of(code) || code; } catch (e) { return code; } };

// The texts in groups of up to 12 and 3,000 characters, translated at once.
export function groups(texts) {
  const out = [];
  let cur = [], size = 0;
  texts.forEach((t, i) => {
    if (!hasWords(t)) return;
    if (cur.length && (cur.length >= 12 || size + t.length > 3000)) { out.push(cur); cur = []; size = 0; }
    cur.push(i);
    size += t.length;
  });
  if (cur.length) out.push(cur);
  return out;
}

// what translating them may cost, at most (output up to twice the input)
export const estimate = (texts) => {
  const n = texts.filter(hasWords).reduce((a, t) => a + tokens(t), 0);
  return n ? Math.ceil((n + PROMPT_TOKENS * groups(texts).length) * PRICE.in + 2 * n * PRICE.out) : 0;
};

export const instructions = (from, to) => `You translate from ${nameOf(from)} into ${nameOf(to)}. You are given a JSON array of texts, \
paragraphs of one document in order. Answer with a JSON object {"t": [...]} holding exactly one translation for each text, in the same order. \
Translate naturally, as a native writer would, keeping the meaning, tone, names and numbers, and using the paragraphs around each for context. \
Each text may hold tags like <x1>, </x1> and <x2/>: keep every one exactly as written, each once, around the words they mark in the translation \
(they stand for formatting, links and pictures). Keep &lt; &gt; and &amp; as they are. Add nothing else: no notes, no explanations.`;

// One group by Gemma: its translations, or null if it did not give one for
// each text.
async function byModel(ai, from, to, list) {
  const r = await ai.run(MODEL, {
    messages: [{ role: 'system', content: instructions(from, to) }, { role: 'user', content: JSON.stringify(list) }],
    response_format: { type: 'json_schema', json_schema: { name: 'translations', strict: true,
      schema: { type: 'object', properties: { t: { type: 'array', items: { type: 'string' } } }, required: ['t'], additionalProperties: false } } },
    chat_template_kwargs: { enable_thinking: false },
    temperature: 0.2,
    max_completion_tokens: Math.min(16000, 300 + 3 * list.reduce((a, t) => a + tokens(t), 0))
  });
  const u = (r && r.usage) || {};
  const cost = (u.prompt_tokens || 0) * PRICE.in + (u.completion_tokens || 0) * PRICE.out;
  let t = null;
  try {
    const c = r.choices[0].message.content;
    t = (typeof c === 'string' ? JSON.parse(c.replace(/^\s*```(?:json)?|```\s*$/g, '')) : c).t;
  } catch (e) { /* none */ }
  const ok = Array.isArray(t) && t.length === list.length && t.every((x, i) => typeof x === 'string' && (x.trim() || !list[i].trim()));
  return { out: ok ? t : null, cost };
}

// One text by M2M-100, as plain text.
async function byFallback(ai, from, to, text) {
  const plain = text.replace(TAG, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  if (!hasWords(plain)) return { out: plain, cost: 0 };
  const r = await ai.run(FALLBACK, { text: plain, source_lang: from, target_lang: to });
  const out = String((r && r.translated_text) || '');
  return { out: out.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), cost: (tokens(plain) + tokens(out)) * PRICE.fallback };
}

// → { out: [string], cost (millionths of a dollar), by: ['model' | 'fallback' | 'none'] }
export async function translate(ai, from, to, texts) {
  const out = texts.slice();
  const by = texts.map(() => 'none');
  let cost = 0;
  await Promise.all(groups(texts).map(async (g) => {
    let r = null;
    try { r = await byModel(ai, from, to, g.map((i) => texts[i])); cost += r.cost; } catch (e) { r = null; }
    if (r && r.out) { g.forEach((i, k) => { out[i] = r.out[k]; by[i] = 'model'; }); return; }
    await Promise.all(g.map(async (i) => {
      const f = await byFallback(ai, from, to, texts[i]);
      out[i] = f.out;
      by[i] = 'fallback';
      cost += f.cost;
    }));
  }));
  return { out, cost: Math.ceil(cost), by };
}

// → null when held, or why not: 'limit' (the day's budget) or 'share' (the visitor's)
const spend = async (env, n, visitor, force = false) => {
  if (!env.BUDGET) return null;
  const r = await env.BUDGET.get(env.BUDGET.idFromName('translate')).fetch('https://budget/', { method: 'POST', body: JSON.stringify({ spent: n, force, visitor }) });
  const a = await r.json();
  return a.ok ? null : a.why || 'limit';
};

function answer(body, status, origin) {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'Origin' };
  if (origin) Object.assign(headers, { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' });
  return new Response(body == null ? null : JSON.stringify(body), { status, headers });
}

// one line, short, for a title
const line = (s, n) => String(s).replace(/\s+/g, ' ').trim().slice(0, n);
// the version, browser and language: letters, digits and a little
// punctuation, so they cannot become links, pictures or mentions
const plain = (s, n) => line(String(s).replace(/[^\p{L}\p{N} .,()\-]/gu, ''), n);
// what people wrote, shown as written: in a block GitHub does not format,
// so it cannot make links, pictures or mentions
const block = (s) => '~~~text\n' + String(s).replace(/~{3,}/g, (m) => m.replace(/~/g, '∼')).trim() + '\n~~~';

async function report(q, env, origin) {
  const { what, steps = '', version = '', browser = '', lang = '', website = '' } = q || {};
  if (website) return answer({ url: null }, 200, origin);
  if (typeof what !== 'string' || what.trim().length < 10 || what.length > 4000 || typeof steps !== 'string' || steps.length > 4000 ||
    [version, browser, lang].some((v) => typeof v !== 'string' || v.length > 200)) return answer({ error: 'bad' }, 400, origin);
  const body = [
    '**What happened**', block(what),
    steps.trim() ? '**What they were doing**\n' + block(steps) : '',
    '**Noteshack** ' + plain(version, 40) + ' · **Browser** ' + plain(browser, 120) + ' · **App language** ' + plain(lang, 10),
    '_Sent from the app (Tools → Report a problem)._'
  ].filter(Boolean).join('\n\n');
  const res = await fetch('https://api.github.com/repos/' + REPO + '/issues', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.GITHUB_TOKEN, accept: 'application/vnd.github+json', 'user-agent': 'noteshack-api', 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Report: ' + line(what, 70), body })
  });
  if (!res.ok) return answer({ error: 'failed' }, 502, origin);
  const issue = await res.json();
  return answer({ url: issue.html_url }, 200, origin);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = ORIGINS.includes(req.headers.get('origin')) ? req.headers.get('origin') : null;
    if (url.pathname !== '/translate' && url.pathname !== '/report') return answer({ error: 'bad' }, 404, origin);
    if (!origin) return answer({ error: 'bad' }, 403, null);
    if (req.method === 'OPTIONS') return answer(null, 204, origin);
    if (req.method !== 'POST') return answer({ error: 'bad' }, 405, origin);

    const who = req.headers.get('cf-connecting-ip') || 'unknown';
    const limiter = url.pathname === '/report' ? env.REPORTS : env.LIMIT;
    if (limiter) {
      const { success } = await limiter.limit({ key: who });
      if (!success) return answer({ error: 'busy' }, 429, origin);
    }

    let q;
    try { q = await req.json(); } catch (e) { return answer({ error: 'bad' }, 400, origin); }
    if (url.pathname === '/report') {
      try { return await report(q, env, origin); } catch (e) { return answer({ error: 'failed' }, 502, origin); }
    }
    const { from, to, texts } = q || {};
    if (!LANGS.includes(from) || !LANGS.includes(to) || from === to || !Array.isArray(texts) || !texts.length || texts.length > MAX_TEXTS ||
      texts.some((t) => typeof t !== 'string' || t.length > MAX_TEXT) || texts.reduce((n, t) => n + t.length, 0) > MAX_TOTAL) {
      return answer({ error: 'bad' }, 400, origin);
    }

    // what it may cost is held against the day's budget first; the cost
    // as the models count it is put right after
    const held = estimate(texts);
    const visitor = visitorOf(who);
    try {
      const refused = held ? await spend(env, held, visitor) : null;
      if (refused) return answer({ error: refused }, 429, origin);
    } catch (e) { return answer({ error: 'failed' }, 502, origin); }

    try {
      const { out, cost } = await translate(env.AI, from, to, texts);
      if (cost !== held) await spend(env, cost - held, visitor, true).catch(() => {});
      return answer({ texts: out }, 200, origin);
    } catch (e) {
      // Workers AI turning it away for its own limits
      const limit = /neuron|allocation|quota|capacity|429|4006/i.test(String((e && e.message) || e));
      return answer({ error: limit ? 'limit' : 'failed' }, limit ? 429 : 502, origin);
    }
  }
};
