/* Noteshack — offline support.
   The app's own files are fetched fresh whenever there is a connection (so an
   update shows up on the next load, not some loads later) and served from the
   cache only when offline. The large libraries under vendor/ are served from
   a cache of their own, first: an app update leaves them alone, so they are
   not downloaded again each time. Their file names carry no version, so
   VENDOR is bumped whenever a file under vendor/ changes.

   Files are kept under exactly the address the page asks for: the app's
   own as file?v=N (N from CACHE, as index.html and the app load them), and
   answered only by an exact match, so a page never runs with an older
   release's code. A library is fetched with VENDOR added to its address, so
   no cache on the way (Cloudflare's) can hand back an older copy. */
const CACHE = 'noteshack-v81';
const VENDOR = 'noteshack-vendor-11';
// what the page loads, as it asks for it (tests/release.spec.mjs checks the list)
const V = '?v=' + CACHE.slice('noteshack-v'.length);
// (the install screenshots are left out: only the install dialog shows them)
const ASSETS = ['./', './icon.svg', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './manifest.webmanifest'].concat([
  'styles.css', 'js/boot.js', 'js/i18n.js', 'locales/es.js', 'locales/fr.js', 'locales/de.js', 'locales/pt.js', 'locales/it.js',
  'js/icons.js', 'js/sanitize.js', 'js/markdown.js', 'js/zip.js', 'js/docx.js', 'js/store.js', 'js/records.js', 'js/protect.js',
  'js/qpdf-worker.js', 'js/fonts.js', 'js/lang.js', 'js/device.js', 'js/spell.js', 'js/spellworker.js', 'js/remote.js',
  'js/translate.js', 'js/shaping.js', 'js/pdf.js', 'js/images.js', 'js/scanfont.js', 'js/app.js'
].map((f) => './' + f + V));

self.addEventListener('install', (e) => {
  // past the browser's own cache; the ?v= gets past Cloudflare's
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    // only the app's own old copies: the downloaded fonts (np-fonts-…) stay
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== VENDOR &&
      /^(notepad-online|noteshack)-v\d|^noteshack-vendor-/.test(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const vendor = url.pathname.includes('/vendor/');
  const page = req.mode === 'navigate';
  e.respondWith(caches.open(vendor ? VENDOR : CACHE).then(async (cache) => {
    // exactly what was asked for; the page itself whatever follows its "?"
    const cached = await cache.match(req) || (page ? await cache.match('./') : undefined);
    if (cached && vendor) return cached;
    try {
      // no-cache: ask the server even if the browser's own HTTP cache thinks its copy is recent;
      // a library by an address of this VENDOR's own, so Cloudflare cannot answer with an older one
      let res;
      if (vendor) {
        const got = await fetch(url.href + (url.search ? '&' : '?') + VENDOR, { cache: 'no-cache', credentials: req.credentials });
        // answered as the address asked for (a module's imports and a wasm file are found from it)
        res = new Response(got.body, { status: got.status, statusText: got.statusText, headers: got.headers });
      } else res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
  }));
});
