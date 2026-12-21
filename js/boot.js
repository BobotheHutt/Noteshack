// The first of the app's scripts. (A file of its own, not inline: the
// security policy allows only the app's own scripts.)
// The release (index.html loads each of the app's files as file.js?v=N, so
// a release is a new address that no cache on the way can serve an old copy
// of): the app's later loads carry it too.
window.NP_V = (document.currentScript && document.currentScript.src.split('?')[1]) || '';

// The browser's small storage (localStorage), for every file: it throws in
// some private windows and when a site's data is blocked, and then a
// setting lasts for this visit only. What a value may be is checked where
// it is read (js/records.js for the app's records).
window.NpPrefs = {
  get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: function (k, v) { try { localStorage.setItem(k, String(v)); return true; } catch (e) { return false; } },
  remove: function (k) { try { localStorage.removeItem(k); } catch (e) { /* this visit only */ } },
  // the stored JSON, or fallback when there is none or it does not parse
  json: function (k, fallback) {
    var s = NpPrefs.get(k);
    if (s == null) return fallback;
    try { return JSON.parse(s); } catch (e) { return fallback; }
  },
  setJson: function (k, v) { return NpPrefs.set(k, JSON.stringify(v)); }
};

// Bytes as base64 and back (backups, data: addresses). fromB64 ignores
// white space and throws on what is not base64.
window.NpBytes = {
  toB64: function (bytes) {
    var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var bin = '';
    for (var i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(bin);
  },
  fromB64: function (s) {
    var bin = atob(String(s).replace(/\s/g, ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
};

// The saved theme, before first paint so there is no flash.
(function () {
  var s = NpPrefs.json('np.settings', {});
  if (s && typeof s.theme === 'string') document.documentElement.dataset.theme = s.theme;
}());
