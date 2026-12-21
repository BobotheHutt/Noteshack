# Audits

## December 2026: security, saving, file formats, offline

Four parts, each checked by running the code in Chromium where it could be:
security, saving and backups, PDF/Word/Markdown, and the PWA and repository.
Items 1–6 are being fixed first; the rest wait.

### Must fix

| # | Finding | Where |
|---|---|---|
| 1 | ~~**Two tabs on one document overwrite each other.** A tab with unsaved edits ignores the other tab's save, and PDFs always do; the last tab to save wins, silently.~~ **Fixed (v73, the owner's smaller design):** back in a tab (or with it in view when another saves), it checks the open document is the latest saved. If not and nothing here is unsaved, it loads the latest (PDFs too); with changes not saved it asks: Load the latest, or Keep editing here (this tab's version then replaces the other). A document deleted in another tab keeps the changes not yet saved here. | `js/app.js` (channel `saved`) |
| 2 | ~~**Opening another document after a failed save loses the failed one.** `openDoc`, New and Back up carry on, and nothing retries it.~~ **Fixed (v71):** `saveNow` says whether it worked, and every way of leaving a document (opening another, New, a file opened, reloading for an update, changing language) goes through `leaveCurrent`: a save that fails asks first (Try again, Download a copy, Leave them unsaved), so a document is never left with changes only in memory. A backup takes the open document as it is; closing the tab warns. Also found: switching away from a PDF while its scan was being read lost up to 15 s of reading even with storage working (flushed first now). | `js/app.js` `leaveCurrent` |
| 3 | ~~**Saving a PDF whose pages inherit MediaBox/Resources from an inner page-tree node** (no edits needed) gives Letter-size pages with no fonts.~~ **Fixed (v69):** before the pages are put back in order, each gets its own copy of the four attributes PDF lets it inherit (fonts, size, crop box, turn), as pdf-lib does for pages copied in; saving was the only place the page tree is rebuilt. Tested with a grouped-page PDF, unchanged and reordered, in the app and with poppler. | `js/pdf.js` `ownInherited` |
| 4 | ~~**Pages added from an encrypted PDF are written still encrypted** (garbage). An owner-password PDF can be edited and only refuses at download.~~ **Fixed (v70):** every PDF comes in through `takeIn` (opened, added as pages, from storage or a backup); qpdf (vendored, in a worker) unlocks it in memory for pdf-lib. A password to open it is asked for, and the copy kept is unlocked. Its author's marks are obeyed page by page (tools greyed, forms, page changes, copy/convert/translate, print), what they forbid is left out of a save, and every saved file carries them again; the owner password lifts them. | `js/protect.js`, `js/pdf.js` `takeIn` |
| 5 | ~~**A backup's document settings are not checked.**~~ **Fixed (v68):** every stored record and setting now comes in through `js/records.js` (restore, open, the browser's storage, each way page settings are written), with the user's defaults for bad values and damaged parts left out and counted; styles, font addresses and selectors are built so a bad value can do nothing. The same gap was closed for PDF items, pages, form fields, scan text and the app's and PDF tools' settings. | `js/records.js` |
| 6 | ~~**One IP can use up the day's online-translation budget in about 2 minutes** (60 requests a minute; ~117 large CJK requests hold $1).~~ **Fixed (v72):** each visitor (an IPv4 address, or an IPv6 /64) gets a cent of the day, held and settled with the day's dollar in `Budget`, so it takes 100 visitors to spend it. Kept only as a hash of the address with a key that changes daily, all deleted at midnight UTC. The app says "Up to about 10,000 words a day (fewer in some languages)" where Online is chosen, and says when a visitor's share is used. | `worker/index.js`, `tools/worker.py` |

### Should fix

| # | Finding |
|---|---|
| 7 | ~~Backups: restore drops scan text (`ocr`) and scan letter shapes (`scanFonts`); a large library makes `JSON.stringify` fail with no message; a quota error mid-restore stops with no summary; restore and version history have no tests.~~ **Fixed:** scan text and letters in v68 (with #5); the rest in v74. A backup is still JSON, laid out a document to a line, written a document at a time (Blob parts, never one string) and read back a line at a time (older one-line backups read whole); a backup that cannot be made says why. Storage filling up stops a restore with how far it got, and restoring the same file again skips what is there. `tests/backup.spec.mjs` covers backup, restore, old backups, a full storage and version history. |
| 8 | ~~Offline, `sw.js` can serve the previous release's code: it precaches unversioned URLs (maybe stale at Cloudflare) and matches with `ignoreSearch`.~~ **Fixed (v75):** files are kept under exactly the address the page loads them by (`file?v=N`, fetched past the browser's cache) and answered only by an exact match (the page itself whatever follows its "?"); a library is fetched with `VENDOR` added to its address, so Cloudflare cannot hand back an old copy. `tests/release.spec.mjs` checks the list against what the page loads; `tests/quality.spec.mjs` checks offline against old copies on the way. |
| 9 | ~~Word export: `rowspan` dropped (cells shift); nested "1.1." lists numbered from the wrong parent; RTL written as LTR (no `w:bidi`/`w:rtl`).~~ **Fixed (v76):** a table is laid out as a grid, a cell spanning rows written as Word's merge (`vMerge`), and Word's merges read back as `rowspan`; a numbered list inside a numbered list is a deeper level of the same Word list (2.1. under 2); a document in a right-to-left language is written right to left (paragraphs, page, tables, its language), right-to-left letters in runs marked `w:rtl` in any document, and Word's left/right read as start/end in right-to-left paragraphs both ways. Checked in LibreOffice. |
| 10 | ~~Word import: Strict OOXML opens empty with no error; EMF/WMF/TIFF shown as broken PNGs; no size cap when inflating (zip bomb).~~ **Fixed (v76):** every part is read through one door that takes Strict's names as the usual ones and sizes with units ("2.5cm"); the document is found where the package says; a damaged or empty file says so. A picture's kind comes from its bytes: TIFF, EMF and WMF are drawn as PNG (EMFJS/WMFJS from rtf.js, MIT, vendored), the same for pictures put into a text document; what cannot be shown is left out and counted. Each part unpacks a piece at a time, stopped at the size it declares, and a file at 512 MB in all. |
| 11 | ~~Markdown: `` `a\*b` `` shows placeholder characters; emphasis applied inside link URLs; export does not escape line-start `#`, `1.`, `>`, `---`, nor `<sup>`/`<sub>`.~~ **Fixed (v77):** reading, code, escaped characters and the addresses of links and pictures are set aside before anything else is read, so code is kept exactly and an address keeps its `_` and `*`; a heading's closing `#`s count only after a space ("C#"); `<sup>`/`<sub>` are read as formatting. Writing escapes whatever would start a heading, quote, list or rule at a line's start, `~` and `<`, and a heading's last `#`; code gets enough backticks round it (and a code block a long enough fence) for the ones inside; addresses have spaces and brackets encoded. `tests/markdown.spec.mjs` writes and reads back each case. |
| 12 | ~~Online translation joins pieces of a paragraph over 2,000 characters with a space (`js/translate.js`, `join(' ')`).~~ **Fixed (v78):** a long paragraph is cut (`cutLong`) at a sentence's end, else between words, else at a character, never inside a tag, a character code or an emoji; each piece goes complete (formatting running across a cut closed there and opened again in the next, then joined back), and the pieces are put back with what stood between them (nothing in Chinese, Japanese, Thai, Lao, Khmer, Burmese; line breaks kept). |
| 13 | ~~Backup reminder can wait 7 days, not 3, after a backup (`np.backup.later` not reset); spell check forgets the person's own words after its worker crashes; a database upgrade in another tab leaves this tab failing to save.~~ **Fixed (v79):** a backup clears Later too (a restore leaves the reminder alone: other work may still not be backed up). Spell check gives a new worker the person's words (stored, and any added this visit the browser could not keep) before its first check, and asks a request the stopped one held again; the stored list comes in through `js/records.js` (`ownWords`), a damaged one repaired. Storage (`js/store.js` `use`) opens the database again when it goes (another tab upgrading it, or the browser dropping it, as Safari can), every call waiting meanwhile and one that finds it gone trying once more; an upgrade elsewhere shows the new-version note. A tab blocked by an old tab's connection waits and says "Close other Noteshack tabs to finish updating." instead of quietly keeping documents only in memory. |

### Improvements

- ~~Accessibility: dialogs have no accessible name and `.dlg-body` is not keyboard-scrollable (axe); `.tb-select` has almost no focus ring; no reduced-motion rule.~~ **Done (v80):** every dialog (all made by `dialog()`) is named by its heading and described by its first text; a body that overflows takes keyboard focus and scrolls. The toolbar lists and menu items show a clear focus ring. With reduced motion set, nothing slides or fades (smooth scrolls too). The scan also found text too faint on highlighted rows and chosen options: those use `--accent-text`, and the light theme's `--ink-3` is a little darker. `tests/a11y.spec.mjs` scans the page, a PDF and each kind of dialog with axe-core (test-only, MPL 2.0) in light and dark.
- ~~iPhone Home Screen: no `apple-touch-icon`; the manifest has only the SVG (no PNG 192/512, maskable, `id`, screenshots).~~ **Done (v81):** `tools/app-icons.mjs` draws, from `icon.svg` and the app itself, PNG icons at 192 and 512, a maskable one (blue to the edges, the page inside the safe circle), the iPhone's 180 on solid blue, and wide and phone screenshots for Chrome's install dialog. The manifest has them and an `id`; the page links the iPhone icon and its short name. The icons are kept offline; the screenshots are not. `tests/seo.spec.mjs` checks sizes, the opaque iPhone icon and the maskable safe zone.
- ~~The PDF tools work offline only after first use online; `pdf.js` and `translate.js` (~335 KB) load on every start.~~ **Done (v82):** the whole PDF toolkit (26 files, about 6 MB: reader, worker, standard fonts, image decoders, editor, language detection, the unlocker, scan letters) is kept offline in the background once Noteshack is installed or a first PDF is opened, never with Save Data on or once removed in Tools → Storage, where it can also be got on request. The offline cache fetches and keeps each file when the page asks, so it works on a page the cache does not control. **Not done, on measurement:** loading `pdf.js`/`translate.js` later would save about 70 ms on a phone six times slower than a computer (51 ms + 9 ms + 9 ms to read them) and about 100 KB on a first visit, against changing some 80 places that use the PDF tools.
- ~~Workflows: no `permissions:` block, no deploy `concurrency:`, no Playwright browser cache.~~ **Done:** both workflows have a read-only token; the online service deploys one at a time, in order; actions are pinned to exact commits; the Tests box accepts only `tests/…spec.mjs` names. A browser cache was tried and left out: it saved about 4 s of a 31 s install, nearly all of which is the system libraries.
- ~~Clickjacking: `frame-ancestors 'none'` needs a Cloudflare header rule (meta CSP cannot carry it).~~ **Done:** a Cloudflare Response Header Transform Rule on noteshack.org sets `frame-ancestors 'self'` (printing frames the app's own page) and `X-Frame-Options: SAMEORIGIN`; the Online service workflow's live check fails without them, and the tests' server sends them too.
- ~~`app.js` (3,850 lines) could split along its sections; the PDF deep copy, the quota message and the localStorage helpers are each written 2–3 times.~~ **Done (v83):** browser storage goes through `NpPrefs` and base64 through `NpBytes` (`js/boot.js`; some 25 storage calls in seven files and six base64 copies before), a full disk is `NpStore.isFull`, a PDF is copied by `copyPdfRecord`, and a test keeps each in its place. Words to keep when translating and the saved signature are now checked in `js/records.js`. `app.js`'s sections hold what they say, and tables, pictures, find & replace and the app's notes and own dialogs are files of their own (`app.js` 4,096 → about 3,400 lines). Translation and files stay: they use 30–40 of its names.

### Checked and fine

The sanitizer (about 30 bypass attempts), the script CSP, how translations
are put back, the report Worker, workflow inputs, release numbering, locales,
`npm audit` (0) and licenses.

## October 2026: Noteshack as released

An audit of the app as it now stands: the word processor, the PDF editor and
the scan reader.

### Checked and fine

- **Privacy.** The only outside site the app contacts is `cdn.jsdelivr.net`,
  for fonts. Documents, PDFs and scans never leave the browser.
- No errors in the console. No sideways scrolling at 320, 390 or 768 px.
  Reloading with the network off works.

### Fixed

| # | Finding | Fixed by |
|---|---|---|
| 1 | **Undo copied the whole document for every step.** For a converted 700-page scan that came to about 12 MB a step, up to 150 steps. | A step now shares everything that did not change with the step before it, so it costs about as much as the edit. |
| 2 | **Each app update deleted the cached libraries** (PDF.js, pdf-lib, Tesseract and its language data), so they were downloaded again after every update. | They have a cache of their own, which updates leave alone. |
| 3 | **Every save of a PDF wrote the original file again**: several MB each time, for an edit of a few bytes. | The original file is stored once, apart from the edits, and written again only when pages from another PDF are added. |
| 4 | Accessibility: the name and date of the open document were too faint on the highlighted row; the page had no main heading; the toolbars were outside any landmark; and the scrolling areas could not be reached with the keyboard. | All four fixed. |
| 5 | The page description for search engines still described only the word processor. | It now covers PDFs and scans. |
| 6 | An unused function in `app.js`. | Removed. |

### Done right after

- **A Content Security Policy**, as a second line of defense behind the
  sanitizer: only the app's own scripts run, and the only outside site
  allowed is the font CDN. A test checks that injected scripts are blocked.
- **PDF.js 6.4.299**, up from 3.11, which no longer received fixes. It is the
  build that runs in more browsers.
- **Automated tests**: `npm test`, run by GitHub on every push.

## The original Notepad Online

This is an audit of the first version (one `index.html`, `app.js` and
`styles.css`, about 300 lines of script), and what the rebuild does about
each finding. They are grouped by how much they could hurt you.

### Could lose or corrupt your writing

| # | Finding | Fixed by |
|---|---|---|
| 1 | **Everything was stored in `localStorage`, which holds about 5 MB.** Images were saved inline as base64, so a few photos filled it. After that, every save threw an error that nothing caught: the status stayed on "Typing…" while nothing was being saved. | Documents now live in IndexedDB (hundreds of MB). Photos are scaled down when inserted. A failed save shows **Not saved** in red and explains why. The app also asks the browser to keep its storage rather than clear it when space runs low. |
| 2 | **Find and Replace edited the raw HTML.** Searching for `td`, `class`, `span` or `b` rewrote the tags themselves and could break tables and formatting. The search text was used as a regular expression, so `?`, `(` or `.` either crashed it or matched the wrong things. | Find and replace now works on the visible text only, never the markup. Special characters are matched literally (regex is an opt-in checkbox). Matches are highlighted, with a count, previous/next, and match-case and whole-word options. **Replace all** can be undone, and saves a restore point first. |
| 3 | **Turning spell check on or off reloaded the whole document** (`innerHTML = innerHTML`). That wiped the undo history and moved the cursor to the top. | Spell check is now a plain on/off setting. |
| 4 | **One document only.** "Clear Session" deleted it for good, and starting something new meant destroying the old one. | Any number of documents, with a searchable sidebar, plus Make a copy and Delete (which asks first). |
| 5 | **No undo past the browser's own, no history.** | Version history: a restore point every 10 minutes while you write, on Ctrl+S, and before any big change. Preview any version and restore it, and undo the restore. |
| 6 | **No backup.** The only copy was in one browser profile. | **Back up all documents** saves one file, and **Restore from backup** loads it on any computer. |

### Security

| # | Finding | Fixed by |
|---|---|---|
| 7 | Pasted HTML went in unfiltered and was saved, then reloaded with `innerHTML`. Content like `<img onerror=…>` copied from a web page ran as script every time the page opened. | Everything entering the document (paste, opened files, saved copies, the old draft) passes through an allow-list sanitizer. Scripts, event handlers, `javascript:` links and unknown tags are removed. |
| 8 | Inline `onclick=` handlers throughout the HTML, calling global functions. | All behavior is attached from the script files, and the app's code no longer leaks into the page's global scope. |

### Broken or misleading features

| # | Finding |
|---|---|
| 9 | **Font and size changed the whole document**, not the selected text, and neither was saved or exported. Now they apply to the selection, like any word processor, and each document also has its own default font, size, line spacing, paper size and margins (Page setup). |
| 10 | "Letter Page A4 Layout" mixed up two paper sizes and did not affect printing. Page layout now shows the real paper size and margins, and Letter or A4 plus the margins carry through to print, PDF and Word. |
| 11 | The Markdown preview's patterns were greedy (`**a** and **b**` bolded everything between), lists broke, and it previewed a rich-text document as if it were Markdown. It is replaced by **Markdown shortcuts** while typing (`#`, `-`, `1.`, `[ ]`, `>`, ```` ``` ````, `---`) plus real Markdown open and export. |
| 12 | Saved `.html` files had no `<meta charset>`, so accented letters and emoji could show as garbage. Exports are now complete pages with styles. |
| 13 | The download link was revoked immediately after the click, which cancels the download in some browsers. |
| 14 | Dark mode was not remembered, and the default text color (#333) became invisible text in dark mode. The theme is remembered (Light, Dark or Match my device), and text with no chosen color follows the theme. |
| 15 | The word goal was saved on every keystroke and shared by all documents. Goals are now per document. |
| 16 | Read aloud had no Stop and always read the whole document. It now reads the selection (or everything, highlighting each word as it goes), can be stopped, and lets you pick the voice and speed. |
| 17 | Menus opened only on mouse hover: unusable on phones and tablets, and invisible to the keyboard. Menus now open on click or tap and work with the arrow keys and Esc. |
| 18 | Tables were stuck at the size you inserted them. You can now add and delete rows and columns, turn the header row on or off, and Tab between cells. Images can be resized, centered or wrapped, and given alt text. |
| 19 | The editor was a fixed 550 px tall box inside the page, with nothing for small screens. It now fills the window and has a proper phone layout. |
| 20 | Browser `confirm()`/`prompt()`/`alert()` dialogs. These are replaced with in-app dialogs. |

### Missing for a word processor

These are now included: headings and paragraph styles; bulleted, numbered and
check lists; alignment and indent; links; superscript and subscript; inline
code and code blocks; quotes; horizontal lines and page breaks; special
characters; today's date; clear formatting; full keyboard shortcuts (Ctrl+/
lists them); **open and save Word `.docx`**; PDF through print; Markdown;
plain text; word-count details and reading time; selection word count; focus
mode; zoom; works offline and installs as an app.

### What it still cannot do

Being honest about the limits of a browser-only editor:

- **No real page-by-page layout.** Page view shows the paper width and
  margins, and the status bar estimates the page count. Exact page breaks are
  only decided when you print, or in Word.
- **Word import covers the everyday parts** (headings, bold, italic,
  underline, colors, highlights, lists, tables, links, images, alignment).
  Text boxes, comments, tracked changes, footnotes, headers and footers are
  skipped. Old `.doc` files are not supported. Save them as `.docx` first.
- **No live collaboration or cloud sync.** Documents stay in the browser they
  were written in. Use Back up to move them.
- The editing engine is the browser's own (`execCommand`). It is deprecated
  in name but supported in every current browser, and is what lets Undo work
  across every action.
