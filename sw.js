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
const CACHE = 'noteshack-v92';
const VENDOR = 'noteshack-vendor-11';
// what the page loads, as it asks for it (tests/release.spec.mjs checks the list)
const V = '?v=' + CACHE.slice('noteshack-v'.length);
// (the install screenshots are left out: only the install dialog shows them)
const ASSETS = ['./', './icon.svg', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './manifest.webmanifest'].concat([
  'styles.css', 'js/boot.js', 'js/i18n.js', 'locales/es.js', 'locales/fr.js', 'locales/de.js', 'locales/pt.js', 'locales/it.js',
  'js/icons.js', 'js/sanitize.js', 'js/markdown.js', 'js/zip.js', 'js/docx.js', 'js/store.js', 'js/records.js', 'js/protect.js',
  'js/qpdf-worker.js', 'js/fonts.js', 'js/lang.js', 'js/device.js', 'js/spell.js', 'js/spellworker.js', 'js/remote.js',
  'js/translate.js', 'js/shaping.js', 'js/pdf.js', 'js/images.js', 'js/scanfont.js', 'js/tables.js', 'js/toc.js', 'js/picture.js',
  'js/find.js', 'js/notes.js', 'js/pages.js', 'js/app.js'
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

// a library from the network, by an address of this VENDOR's own, so
// Cloudflare cannot answer with an older one; answered as the address asked
// for (a module's imports and a wasm file are found from it)
async function vendorFetch(url, credentials) {
  const got = await fetch(url.href + (url.search ? '&' : '?') + VENDOR, { cache: 'no-cache', credentials });
  return new Response(got.body, { status: got.status, statusText: got.statusText, headers: got.headers });
}

// The page asks for a library file to be kept for offline use (js/pdf.js,
// the PDF tools): fetched and kept here, so it does not depend on the page
// being under this worker's control, nor end if the page goes away.
self.addEventListener('message', (e) => {
  const port = e.ports && e.ports[0];
  if (!port || !e.data || e.data.type !== 'keep' || typeof e.data.path !== 'string') return;
  const url = new URL('vendor/' + e.data.path, self.registration.scope);
  if (url.origin !== location.origin || !url.pathname.startsWith(new URL('vendor/', self.registration.scope).pathname) || url.search || url.hash) {
    port.postMessage(false);
    return;
  }
  e.waitUntil((async () => {
    const cache = await caches.open(VENDOR);
    if (!(await cache.match(url.href))) {
      const res = await vendorFetch(url, 'same-origin');
      if (!res.ok) throw new Error(res.status);
      await cache.put(url.href, res);
    }
    port.postMessage(true);
  })().catch(() => port.postMessage(false)));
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
      // no-cache: ask the server even if the browser's own HTTP cache thinks its copy is recent
      const res = vendor ? await vendorFetch(url, req.credentials) : await fetch(req, { cache: 'no-cache' });
      // kept to the end, even once the page has its answer
      if (res.ok) e.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      return res;
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
  }));
});
