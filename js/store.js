/* Noteshack — document storage.
   IndexedDB holds documents and their version history. It has room for
   images (localStorage tops out around 5 MB). If IndexedDB is unavailable
   (some private windows), everything lives in memory for the session and
   NpStore.persistent is false so the app can warn.
   A PDF's original file (its sources) is kept in a store of its own and
   written only when it changes, not on every save of the edits; records
   come back without it, and getSources fetches it when the PDF is opened.
*/
(function () {
  'use strict';

  const DB_NAME = 'notepad-online';
  const KEEP_VERSIONS = 40;

  let db = null; // the open database; null in memory mode
  let reopening = null; // while the connection is opened again (see lost)
  const mem = { docs: new Map(), versions: [], seq: 1 };

  function req(r) {
    return new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted'));
    });
  }

  // the stores this code needs; every upgrade only ever adds
  const STORES = ['docs', 'sources', 'versions'];
  function makeStores(d) {
    if (!d.objectStoreNames.contains('sources')) d.createObjectStore('sources');
    if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('versions')) {
      const v = d.createObjectStore('versions', { keyPath: 'vid', autoIncrement: true });
      v.createIndex('docId', 'docId');
    }
  }

  // Opens the database: at this code's version the first time, at whatever
  // version it now has when opened again (a newer Noteshack in another tab
  // may have upgraded it). While other tabs hold an older connection open,
  // it waits for them (never falling back to memory), and says so.
  function connect(version) {
    return new Promise((resolve, reject) => {
      const r = version ? indexedDB.open(DB_NAME, version) : indexedDB.open(DB_NAME);
      r.onupgradeneeded = () => makeStores(r.result);
      r.onsuccess = () => {
        window.dispatchEvent(new CustomEvent('np-store', { detail: 'open' }));
        const d = r.result;
        if (!STORES.every((s) => d.objectStoreNames.contains(s))) { d.close(); reject(new Error('Storage is missing a part')); return; }
        // a newer Noteshack upgrading it (in another tab): let go, then open again
        d.onversionchange = () => { d.close(); lost(d, 'newer'); };
        // the browser closed it (Safari can lose its storage connection)
        d.onclose = () => lost(d, 'closed');
        resolve(d);
      };
      r.onerror = () => reject(r.error);
      r.onblocked = () => window.dispatchEvent(new CustomEvent('np-store', { detail: 'blocked' }));
    });
  }

  async function open() {
    if (!('indexedDB' in window)) return false;
    try {
      db = await connect(2);
      return true;
    } catch (e) {
      db = null;
      return false;
    }
  }

  // The connection went: open it again, and have everything that asks for
  // storage meanwhile wait for it.
  function lost(d, why) {
    if (db !== d || reopening) return;
    if (why === 'newer') window.dispatchEvent(new CustomEvent('np-store', { detail: 'newer' }));
    reopening = connect().then((n) => { db = n; }, () => { /* each use fails, and says so */ })
      .finally(() => { reopening = null; });
  }

  // A storage call: run against the database, waiting while it is opened
  // again; one that finds its connection gone opens it again and tries once more.
  const isGone = (e) => e && (e.name === 'InvalidStateError' || (e.name === 'UnknownError' && /connection|lost|closed/i.test(e.message || '')));
  async function use(work) {
    if (reopening) await reopening;
    const d = db;
    try {
      return await work(d);
    } catch (e) {
      if (!isGone(e)) throw e;
      lost(d, 'closed');
      if (reopening) await reopening;
      if (db === d) throw e;
      return work(db);
    }
  }

  // the sources last written for each document, and how many there were
  // (pages inserted from another PDF add to the same list)
  const written = new Map();

  async function allDocs() {
    if (!db) return Array.from(mem.docs.values()).map((d) => Object.assign({}, d));
    return use((db) => req(db.transaction('docs').objectStore('docs').getAll()));
  }

  async function getDoc(id) {
    if (!db) return mem.docs.has(id) ? Object.assign({}, mem.docs.get(id)) : null;
    return (await use((db) => req(db.transaction('docs').objectStore('docs').get(id)))) || null;
  }

  // A PDF's original file. A record saved before sources had a store of
  // their own still carries them, and moves them there on its next save.
  async function getSources(doc) {
    if (doc.sources) return doc.sources;
    if (!db) return null;
    const src = (await use((db) => req(db.transaction('sources').objectStore('sources').get(doc.id)))) || null;
    if (src) written.set(doc.id, { src, n: src.length });
    return src;
  }

  async function putDoc(doc) {
    if (!db) { mem.docs.set(doc.id, Object.assign({}, doc)); return; }
    const src = doc.sources;
    const w = written.get(doc.id);
    const fresh = src && !(w && w.src === src && w.n === src.length);
    await use((db) => {
      const tx = db.transaction(fresh ? ['docs', 'sources'] : 'docs', 'readwrite');
      if (src) {
        const rec = Object.assign({}, doc);
        delete rec.sources;
        tx.objectStore('docs').put(rec);
        if (fresh) tx.objectStore('sources').put(src, doc.id);
      } else tx.objectStore('docs').put(doc);
      return done(tx);
    });
    if (fresh) written.set(doc.id, { src, n: src.length });
  }

  async function deleteDoc(id) {
    if (!db) {
      mem.docs.delete(id);
      mem.versions = mem.versions.filter((v) => v.docId !== id);
      return;
    }
    await use((db) => {
      const tx = db.transaction(['docs', 'versions', 'sources'], 'readwrite');
      tx.objectStore('docs').delete(id);
      tx.objectStore('sources').delete(id);
      const idx = tx.objectStore('versions').index('docId');
      idx.openKeyCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
        const c = e.target.result;
        if (c) { tx.objectStore('versions').delete(c.primaryKey); c.continue(); }
      };
      return done(tx);
    });
    written.delete(id);
  }

  async function addVersion(docId, html, title, reason) {
    const v = { docId, html, title, reason: reason || '', time: Date.now() };
    if (!db) {
      v.vid = mem.seq++;
      mem.versions.push(v);
      const mine = mem.versions.filter((x) => x.docId === docId);
      if (mine.length > KEEP_VERSIONS) {
        const drop = new Set(mine.slice(0, mine.length - KEEP_VERSIONS).map((x) => x.vid));
        mem.versions = mem.versions.filter((x) => !drop.has(x.vid));
      }
      return;
    }
    await use(async (db) => {
      const tx = db.transaction('versions', 'readwrite');
      const store = tx.objectStore('versions');
      store.add(Object.assign({}, v));
      const keys = await req(store.index('docId').getAllKeys(IDBKeyRange.only(docId)));
      keys.sort((a, b) => a - b);
      for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_VERSIONS))) store.delete(k);
      await done(tx);
    });
  }

  // Newest first, without the HTML (that can be large); fetch one with getVersion.
  async function listVersions(docId) {
    let list;
    if (!db) list = mem.versions.filter((v) => v.docId === docId);
    else list = await use((db) => req(db.transaction('versions').objectStore('versions').index('docId').getAll(IDBKeyRange.only(docId))));
    return list.map((v) => ({ vid: v.vid, time: v.time, title: v.title, reason: v.reason, size: v.html.length })).sort((a, b) => b.time - a.time);
  }

  async function getVersion(vid) {
    if (!db) return mem.versions.find((v) => v.vid === vid) || null;
    return (await use((db) => req(db.transaction('versions').objectStore('versions').get(vid)))) || null;
  }

  // the browser's storage is full (a write failed for want of space)
  const isFull = (e) => /quota/i.test(String(e && e.name) + e);

  window.NpStore = {
    open, isFull,
    get persistent() { return !!db; },
    allDocs, getDoc, getSources, putDoc, deleteDoc,
    addVersion, listVersions, getVersion
  };
})();
