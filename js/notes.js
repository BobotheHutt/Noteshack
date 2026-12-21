/* Noteshack — what the app says about itself: the welcome, Safari's note,
   the reminder to back up and the new-version note (stacked at the bottom),
   Report a problem, Storage, About.
   NpNotes.init(app) once, from js/app.js. */
(() => {
  'use strict';

  const _ = NpI18n.t;
  const _n = NpI18n.n;
  const LOC = NpI18n.locale;

  // the app's own parts this one uses (js/app.js), given by init
  let app = null;
  let el, dialog, toast, backupAll, leaveCurrent, APP_VERSION;

  // What Noteshack does, shown when the site opens until someone ticks
  // "Don't show this again".
  const WELCOME_KEY = 'np.welcome';
  async function welcomeDialog() {
    if (NpPrefs.get(WELCOME_KEY) === 'hidden') return;
    const feature = (title, text) => el('li', {}, el('strong', {}, title), el('span', {}, text));
    const check = el('input', { type: 'checkbox', id: 'welcome-hide' });
    const body = el('div', { class: 'welcome' },
      el('p', { class: 'dlg-text' }, _('A word processor and PDF editor that runs right in your browser. Free, no account, nothing to install.')),
      el('ul', { class: 'welcome-list' },
        feature(_('Write anything'), _('Letters, notes, reports. It opens and saves Word files too.')),
        feature(_('Fix any PDF'), _('Click on the text and change it, and it stays in the original font. Fill in forms, sign, and add text, drawings or pages.')),
        feature(_('Edit scans'), _('Open a scanned page or a photo of one, and its words become text you can change, in letters that match the page.')),
        feature(_('Translate'), _('Turn a document or PDF into another language, layout and all.')),
        feature(_('Keep it to yourself'), _('Your documents stay on your computer, and it works offline.'))),
      el('label', { class: 'welcome-hide' }, check, el('span', {}, _('Don’t show this again'))));
    await dialog({ title: _('Welcome to Noteshack'), body, actions: [{ label: _('Get started'), value: 'ok', primary: true }] });
    if (check.checked) NpPrefs.set(WELCOME_KEY, 'hidden');
  }

  // Safari may delete what a site keeps in the browser after 7 days without
  // a visit, unless the site is installed as an app. Said once, with the
  // ways to keep documents safe; whether that matters is theirs to judge.
  const SAFARI_KEY = 'np.safari-note';
  async function safariNote() {
    const safari = /Apple/.test(navigator.vendor || '') && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    // said once: not where the browser cannot keep that it was
    if (!safari || installed || NpPrefs.get(SAFARI_KEY) || !NpPrefs.set(SAFARI_KEY, 'shown')) return;
    await dialog({
      title: _('Keeping your documents in Safari'),
      body: el('div', { class: 'stack' },
        el('p', { class: 'dlg-text' }, _('Noteshack keeps your documents in this browser. Safari may clear what a website keeps if you don\u2019t visit it for 7 days. Ways to keep them safe:')),
        el('ul', { class: 'welcome-list' },
          el('li', {}, el('strong', {}, _('Add Noteshack to your Dock or Home Screen')), el('span', {}, _('Installed, it is kept like any app. On a Mac: File \u2192 Add to Dock. On an iPhone or iPad: Share \u2192 Add to Home Screen.'))),
          el('li', {}, el('strong', {}, _('Save your documents as files')), el('span', {}, _('File \u2192 Save puts a copy in your Downloads.'))),
          el('li', {}, el('strong', {}, _('Back up now and then')), el('span', {}, _('File \u2192 Back up all documents saves everything in one file you can restore anywhere.'))))),
      actions: [{ label: _('Got it'), value: 'ok', primary: true }]
    });
  }

  // Documents live only in this browser. Once work not yet backed up is
  // three days old, a note offers a backup; after Later it waits a week, then
  // two, then four; "Don't remind me" (or the switch in Storage) stops it.
  // (Only the times are kept, in this browser.)
  const BACKUP_SINCE = 'np.backup.since'; // when the first change since the last backup was saved
  const BACKUP_LATER = 'np.backup.later'; // when Later was last pressed
  const BACKUP_LATERS = 'np.backup.laters'; // how many times, since the last backup
  const BACKUP_OFF = 'np.backup.off';
  const DAY_MS = 86400000;
  const getNum = (k) => Number(NpPrefs.get(k)) || 0;
  const setNum = (k, v) => (v ? NpPrefs.set(k, v) : NpPrefs.remove(k));
  function noteStack() {
    let box = document.querySelector('.notes');
    if (!box) { box = el('div', { class: 'notes' }); document.body.append(box); }
    return box;
  }
  // a document saved: work not backed up starts from its first change
  function changedSinceBackup(time) {
    if (!getNum(BACKUP_SINCE)) setNum(BACKUP_SINCE, time);
  }
  // everything backed up: the reminder starts again from nothing
  function backedUp() {
    setNum(BACKUP_SINCE, 0);
    setNum(BACKUP_LATER, 0);
    setNum(BACKUP_LATERS, 0);
  }
  function backupReminder() {
    const since = getNum(BACKUP_SINCE), now = Date.now();
    const wait = 7 * DAY_MS * Math.min(4, 2 ** Math.max(0, getNum(BACKUP_LATERS) - 1));
    if (getNum(BACKUP_OFF) || !since || now - since < 3 * DAY_MS || now - getNum(BACKUP_LATER) < wait || document.querySelector('.backup-note')) return;
    const later = () => { setNum(BACKUP_LATER, Date.now()); setNum(BACKUP_LATERS, getNum(BACKUP_LATERS) + 1); note.remove(); };
    const never = () => { setNum(BACKUP_OFF, 1); note.remove(); toast(_('No more reminders. You can turn them back on in Tools → Storage.'), 5000); };
    const note = el('div', { class: 'update-note backup-note', role: 'status' },
      el('span', {}, _('Your documents are kept only in this browser. Back them up to a file?')),
      el('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => backupAll() }, _('Back up')),
      el('button', { class: 'link-btn note-later', type: 'button', onclick: later }, _('Later')),
      el('button', { class: 'link-btn note-later', type: 'button', onclick: never }, _('Don’t remind me')));
    noteStack().append(note);
  }

  // Tools → Report a problem: sent through Noteshack's service
  // (worker/index.js), which files it on Noteshack's GitHub, where it is
  // public. Only what is written here, the version, the browser and the
  // app's language go; nothing from any document.
  function browserName() {
    const ua = navigator.userAgent;
    // most particular first: Edge and Opera also say Chrome, Chrome also says Safari
    const b = ['Edg', 'OPR', 'FxiOS', 'Firefox', 'CriOS', 'Chrome', 'Version'].map((n) => ua.match(new RegExp('(' + n + ')/(\\d+)'))).find(Boolean) || [];
    const name = { Edg: 'Edge', OPR: 'Opera', FxiOS: 'Firefox', CriOS: 'Chrome', Version: 'Safari' }[b[1]] || b[1] || 'Unknown';
    const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
    return (name + ' ' + (b[2] || '')).trim() + (os ? ' on ' + os : '');
  }

  async function reportDialog(draft = {}) {
    const what = el('textarea', { class: 'input', rows: 5, maxlength: 4000, 'aria-label': _('What went wrong?') });
    const steps = el('textarea', { class: 'input', rows: 3, maxlength: 4000, 'aria-label': _('What were you doing when it happened? (optional)') });
    what.value = draft.what || '';
    steps.value = draft.steps || '';
    // a field people never see: only a bot fills it in
    const trap = el('input', { type: 'text', name: 'website', tabindex: -1, autocomplete: 'off', 'aria-hidden': 'true', class: 'trap' });
    const sent = { version: APP_VERSION, browser: browserName(), lang: NpI18n.lang };
    const v = await dialog({
      title: _('Report a problem'),
      body: el('div', { class: 'stack' },
        draft.error ? el('p', { class: 'dlg-text', role: 'alert' }, draft.error) : null,
        el('p', { class: 'dlg-text' }, _('Something not working, or a translation that reads wrong? Tell us here. Reports are posted publicly on Noteshack’s GitHub page, so leave out anything personal and anything from your documents.')),
        el('label', { class: 'field' }, el('span', {}, _('What went wrong?')), what),
        el('label', { class: 'field' }, el('span', {}, _('What were you doing when it happened? (optional)')), steps),
        el('p', { class: 'dlg-text muted' }, _('Also sent: Noteshack {version}, {browser}, app language {lang}.', sent)),
        trap),
      actions: [{ label: _('Cancel'), value: '' }, { label: _('Send'), value: 'send', primary: true }],
      initial: 'textarea'
    });
    if (v !== 'send') return;
    const again = (error) => reportDialog({ what: what.value, steps: steps.value, error });
    if (what.value.trim().length < 10) return again(_('Say a little more about what went wrong.'));
    toast(_('Sending…'), 20000);
    let res = null, body = null;
    try {
      res = await fetch('https://api.noteshack.org/report', {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer',
        body: JSON.stringify(Object.assign({ what: what.value, steps: steps.value, website: trap.value }, sent))
      });
      body = await res.json();
    } catch (e) { /* below */ }
    toast('', 1);
    if (!res || !res.ok || !body) {
      return again(res && res.status === 429 ? _('Too many reports at once. Wait a minute and send it again.')
        : res ? _('The report could not be sent ({status}). Try again in a moment.', { status: res.status })
          : _('The report could not be sent. Check your connection and try again.'));
    }
    await dialog({
      title: _('Thank you'),
      body: el('div', { class: 'stack' },
        el('p', { class: 'dlg-text' }, _('Your report was sent.')),
        body.url ? el('p', { class: 'dlg-text' }, el('a', { href: body.url, target: '_blank', rel: 'noopener noreferrer' }, _('See it on GitHub'))) : null)
    });
  }

  // the downloaded files kept in the browser (Cache Storage): translation
  // models, the Noto fonts for other scripts, and fonts PDFs name; each is
  // downloaded again when it is next needed
  const DOWNLOADS = ['np-translate-v1', 'np-fonts-noto-v1', 'np-fonts-v1'];
  async function downloadsSize() {
    let n = 0;
    if (typeof caches === 'undefined') return n;
    for (const name of DOWNLOADS) {
      if (!(await caches.has(name))) continue;
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        const res = await cache.match(req);
        if (res) n += (await res.blob()).size;
      }
    }
    return n;
  }
  const mbOf = (bytes) => (bytes / 1048576).toLocaleString(LOC, { maximumFractionDigits: 1, minimumFractionDigits: 1 });

  async function storageDialog() {
    const usedLine = el('li', {});
    const showUsage = async () => {
      let usage = '';
      try {
        if (navigator.storage && navigator.storage.estimate) usage = _('{size} MB used', { size: mbOf((await navigator.storage.estimate()).usage) });
      } catch (e) { /* not available */ }
      usedLine.textContent = _n(app.docs().length, '{n} document', '{n} documents') + (usage ? ' · ' + usage : '');
    };
    await showUsage();
    let persisted = false;
    try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) { /* not available */ }
    let downloaded = 0;
    try { downloaded = await downloadsSize(); } catch (e) { /* not available */ }
    const downloadsLine = el('li', { class: 'downloads' });
    const showDownloads = () => {
      downloadsLine.replaceChildren(downloaded ? _('Downloaded translation models and fonts: {size} MB', { size: mbOf(downloaded) }) : _('No translation models or fonts are downloaded.'));
      if (downloaded) {
        downloadsLine.append(' ', el('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
          for (const name of DOWNLOADS) { try { await caches.delete(name); } catch (e) { /* already gone */ } }
          downloaded = 0;
          showDownloads();
          await showUsage();
          toast(_('Removed. They download again when needed.'));
        } }, _('Remove')));
      }
    };
    showDownloads();
    // the PDF tools for offline use: kept, or not (and why not get them now)
    const kitLine = el('li', { class: 'pdf-kit' });
    const showKit = async () => {
      const k = await NpPdf.offline.state();
      const size = mbOf(k.bytes);
      if (k.kept) {
        kitLine.replaceChildren(_('PDF tools kept for offline use: {size} MB', { size }), ' ', el('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
          await NpPdf.offline.drop();
          await showKit();
          await showUsage();
          toast(_('Removed. The PDF tools download again when needed.'));
        } }, _('Remove')));
      } else {
        const get = el('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
          get.disabled = true;
          get.textContent = _('Getting them…');
          const ok = await NpPdf.offline.keep();
          await showKit();
          await showUsage();
          toast(ok ? _('The PDF tools now work offline.') : _('Could not get the PDF tools. Check your connection and try again.'));
        } }, _('Keep them'));
        kitLine.replaceChildren(_('PDF tools not kept for offline use ({size} MB).', { size }), ' ', get);
      }
    };
    await showKit();
    const body = el('div', { class: 'stack about' },
      el('ul', { class: 'facts' },
        usedLine,
        el('li', {}, NpStore.persistent ? (persisted ? _('Storage is marked persistent: the browser will not clear it to free space.') : _('Storage is “best effort”: a browser short on disk space may clear it. Back up anything important.')) : _('This browser is not allowing storage (private window?). Work is kept only until you close the tab.')),
        downloadsLine, kitLine),
      el('p', { class: 'muted' }, _('Your documents are kept. Translation models and fonts download again the first time they are needed.')),
      el('label', { class: 'toggle-row' }, el('span', {}, _('Remind me to back up')),
        el('input', { type: 'checkbox', class: 'switch', id: 'remind-backup', checked: !getNum(BACKUP_OFF), onchange: (e) => setNum(BACKUP_OFF, e.target.checked ? 0 : 1) })),
      el('label', { class: 'toggle-row' }, el('span', {}, _('Warn me before slow jobs')),
        el('input', { type: 'checkbox', class: 'switch', id: 'warn-slow', checked: NpDevice.warnSlow, onchange: (e) => { NpDevice.warnSlow = e.target.checked; } })),
      el('p', { class: 'muted' }, _('Tip: File → Back up all documents saves everything to one file you can restore on another computer.')));
    dialog({ title: _('Storage'), body });
  }

  // Updates. Opening the page always gets the newest release (sw.js fetches
  // the app's files fresh when online), so nothing is checked then; a tab
  // left open asks every hour, or when "Check for updates" is pressed. The
  // release is the number in sw.js's CACHE, which APP_VERSION ends with.
  let RELEASE = 0;
  async function newestRelease() {
    const res = await fetch('sw.js', { cache: 'no-store' });
    const m = res.ok && (await res.text()).match(/const CACHE = 'noteshack-v(\d+)'/);
    if (!m) throw new Error('no release');
    return Number(m[1]);
  }
  async function reloadForUpdate() {
    if (!(await leaveCurrent())) return;
    location.reload();
  }
  let updateShown = false;
  async function checkForUpdate() {
    if (updateShown || !navigator.onLine) return;
    let newest;
    try { newest = await newestRelease(); } catch (e) { return; }
    if (newest <= RELEASE) return;
    showUpdate();
  }
  function showUpdate() {
    if (updateShown) return;
    updateShown = true;
    const note = el('div', { class: 'update-note', role: 'status' },
      el('span', {}, _('A new version of Noteshack is ready.')),
      el('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: reloadForUpdate }, _('Reload')),
      el('button', { class: 'icon-btn sm', type: 'button', 'data-icon': 'close', 'aria-label': _('Close'), onclick: () => note.remove() }));
    noteStack().append(note);
    NpIcons.inject(note);
  }

  // About's "Check for updates": says what it found, in its place
  function updateButton() {
    const out = el('span', { class: 'update-result' });
    const btn = el('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
      btn.disabled = true;
      out.replaceChildren(_('Checking…'));
      let newest;
      try { newest = await newestRelease(); } catch (e) { newest = null; }
      btn.disabled = false;
      if (newest == null) out.replaceChildren(_('Could not check. Are you online?'));
      else if (newest <= RELEASE) out.replaceChildren(_('You have the newest version.'));
      else out.replaceChildren(_('A new version of Noteshack is ready.'), ' ', el('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: reloadForUpdate }, _('Reload')));
    } }, _('Check for updates'));
    return el('span', {}, btn, ' ', out);
  }

  async function aboutDialog() {
    const body = el('div', { class: 'stack about' },
      el('p', {}, _('Noteshack is a word processor and PDF editor that runs entirely in your browser. Your documents are stored on this device, in this browser, and are never uploaded.')),
      el('ul', { class: 'facts' },
        el('li', {}, _('Works offline once loaded, and can be installed as an app from your browser’s menu.')),
        el('li', { class: 'update-line' }, _('Version {version}', { version: APP_VERSION }), ' ', updateButton())),
      el('details', { class: 'about-more' }, el('summary', {}, _('Privacy')),
        el('p', {}, _('There is no account, no ads and no cookies. Your documents and PDFs never leave this device, unless you choose to translate one online.')),
        el('p', {}, _('Three things are fetched from the internet. When a PDF names an uncommon font (the common ones come from Noteshack itself), the font file is downloaded from the free Fontsource library through jsDelivr (cdn.jsdelivr.net), which, like any website, sees your IP address but nothing from your document. Pictures in your documents that link to a web address are loaded from that address. And from Noteshack’s own file storage (files.noteshack.org), kept in this browser once downloaded: the model for two languages the first time you translate between them, and the font for a script (Arabic, Chinese, Hindi and others) the first time a PDF needs it. Your text is translated, and written into PDFs, on this device. The online translator, only when you choose it in Translate, sends the text to Noteshack’s translation service on Cloudflare (api.noteshack.org), which translates it with Workers AI and sends it back, keeping nothing but how much each visitor has used that day (under a code made from your connection’s address, deleted at midnight UTC). A problem report, when you send one (Tools → Report a problem), goes the same way to Noteshack’s GitHub page, where it is public: only what you write, the app’s version, your browser and the app’s language.'))),
      el('details', { class: 'about-more' }, el('summary', {}, _('Disclaimer')),
        el('p', {}, _('Noteshack is provided as is, without warranty of any kind. Text recognition, translation and font matching can be wrong: check a document before you send, submit or sign it. Keep backups of anything important.')),
        el('p', {}, _('You are responsible for the documents you change. Do not alter a document in a way that misleads anyone, such as a form or record someone else filled in or signed.'))),
      el('details', { class: 'about-more' }, el('summary', {}, _('Credits and licenses')),
        el('ul', { class: 'facts' },
          el('li', {}, _('PDF.js (Mozilla), Apache License 2.0: shows PDF pages')),
          el('li', {}, _('pdf-lib and @pdf-lib/fontkit, MIT License: write PDFs')),
          el('li', {}, _('Tesseract.js, Tesseract OCR and its language data, Apache License 2.0: read text on scans')),
          el('li', {}, _('opentype.js, MIT License: builds fonts from a scan’s letters')),
          el('li', {}, _('UTIF.js and pako, MIT License: read TIFF images')),
          el('li', {}, _('Hunspell (MPL 1.1) with Hunspell dictionaries, each under its own license: spell checking')),
          el('li', {}, _('franc, MIT License: tells which language a text is in')),
          el('li', {}, _('Bergamot, Firefox’s translation engine, and Mozilla’s translation models, Mozilla Public License 2.0: translation')),
          el('li', {}, _('HarfBuzz (Old MIT) as harfbuzzjs (MIT License): shapes text in any script for saved PDFs, and cuts fonts down to the letters used')),
          el('li', {}, _('bidi-js, MIT License: puts right-to-left and left-to-right text in order')),
          el('li', {}, _('Noto fonts (Google), SIL Open Font License 1.1: text in scripts other fonts lack')),
          el('li', {}, _('Fonts from Fontsource, each under its own free license (SIL Open Font License or Apache License 2.0); fonts made from a scan are changed copies, renamed as the Open Font License asks'))),
        el('p', {}, _('Noteshack’s own code is released under the MIT License. The full license texts are in the app’s source: LICENSE, and the vendor folder for each library.'))),
      el('details', { class: 'about-more' }, el('summary', {}, _('Trademarks')),
        el('p', {}, _('Adobe, Acrobat and ClearScan are trademarks of Adobe. Microsoft, Word and Calibri are trademarks of Microsoft. Arial and Times New Roman are trademarks of The Monotype Corporation. They are named only to describe compatibility; Noteshack is not affiliated with or endorsed by them.'))));
    dialog({ title: _('About Noteshack'), body });
  }

  function init(a) {
    app = a;
    ({ el, dialog, toast, backupAll, leaveCurrent, APP_VERSION } = a);
    RELEASE = Number(APP_VERSION.split('-').pop());
  }

  window.NpNotes = { init, welcomeDialog, safariNote, backupReminder, noteStack, showUpdate, checkForUpdate, reportDialog, storageDialog, aboutDialog, changedSinceBackup, backedUp };
})();
