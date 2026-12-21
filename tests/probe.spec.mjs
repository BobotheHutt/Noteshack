// A one-off probe (removed after): what the offline download does on GitHub's machines. Never fails.
import { test } from './helpers.mjs';
test.use({ fontStandIn: false });
test('probe: the PDF tools kept when installed', async ({ app: p, browserName }) => {
  test.skip(browserName === 'webkit');
  test.setTimeout(150000);
  await p.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q));
    window.__log = [];
    const t0 = performance.now(), f = window.fetch.bind(window);
    window.fetch = (u, o) => {
      const name = String(u).replace(/^.*vendor\//, ''); const s = Math.round(performance.now() - t0);
      window.__log.push(`start ${name} @${s}`);
      return f(u, o).then((r) => { window.__log.push(`got ${name} ${r.status} @${Math.round(performance.now() - t0)}`); return r; },
        (e) => { window.__log.push(`FAILED ${name} ${e.name} ${e.message} @${Math.round(performance.now() - t0)}`); throw e; });
    };
    for (const ev of ['controllerchange']) navigator.serviceWorker.addEventListener(ev, () => window.__log.push(ev + ' @' + Math.round(performance.now() - t0)));
    for (const ev of ['beforeunload', 'pagehide']) window.addEventListener(ev, () => window.__log.push(ev));
  });
  await p.reload(); await p.waitForSelector('body.ready');
  let seen = 0;
  for (let i = 0; i < 30; i++) {
    const s = await p.evaluate(async () => {
      const st = await NpPdf.offline.state(), reg = await navigator.serviceWorker.getRegistration();
      return { have: st.have, wanted: st.wanted, controlled: !!navigator.serviceWorker.controller, sw: reg && [reg.installing && 'installing', reg.waiting && 'waiting', reg.active && reg.active.state].filter(Boolean).join('/'),
        installed: matchMedia('(display-mode: standalone)').matches, caches: await caches.keys(), log: window.__log };
    });
    console.log(`[${browserName} ${i * 3}s] have ${s.have} of 26, controlled ${s.controlled}, sw ${s.sw}, installed ${s.installed}, wanted '${s.wanted}', caches ${s.caches.join(',')}`);
    for (const l of s.log.slice(seen)) console.log(`   ${l}`);
    seen = s.log.length;
    if (s.have === 26) break;
    await p.waitForTimeout(3000);
  }
});
