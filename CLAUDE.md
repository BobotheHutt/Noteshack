# Noteshack

A word processor and PDF editor that runs in the browser: vanilla JS PWA, no
build step. Live at https://noteshack.org. The README has the features, the
privacy promises, the file list and the credits; read the part you need.

## Where things are

| What | Where |
|---|---|
| The site | GitHub Pages from `main` (repo BobotheHutt/Noteshack), behind Cloudflare. **A push to `main` is live.** |
| Translation models, Noto fonts | Cloudflare R2 bucket `noteshack-files`, served at `files.noteshack.org`. Uploaded by `tools/translation-models.py`, `tools/noto-fonts.py`. |
| Online translator, problem reports | Cloudflare Worker `noteshack-api` at `api.noteshack.org` (`worker/index.js`). Deployed by `.github/workflows/worker.yml` on a push to `main` that touches `worker/`, then checked live. Translates with Google's Gemma 4 (`@cf/google/gemma-4-26b-a4b-it`, Apache 2.0), M2M-100 standing in as plain text when it fails. Translating stops for the day (until midnight UTC) at **$1** of Workers AI, counted in millionths of a dollar from the models' own token counts in the Durable Object `Budget`, and for each visitor (IPv4 address or IPv6 /64) at **1 cent** (v72: kept as a hash with a daily key, deleted at midnight UTC; the app calls it "about 10,000 words a day (fewer in some languages)", not money, on purpose): the account is on Workers Paid, so past the free allowance it is billed, not stopped. |
| Cloudflare account | `c047d9e1fea222a9db788c3e9a79cc37`, on **Workers Paid** (shared with another project). |
| Analytics | Cloudflare Web Analytics, added to the page by Cloudflare; allowed in the CSP. |
| Framing | A Cloudflare Response Header Transform Rule ("Noteshack: no framing by other sites", hostname noteshack.org) sets `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN` (a page cannot set frame-ancestors itself; `'self'` as printing frames the app's own page). The Online service workflow's live check fails without them. |

## Secrets (none in the repo, none in chat)

- **GitHub repository secrets:** `CLOUDFLARE_API_TOKEN` (deploys the Worker:
  Workers Scripts Edit, Workers Routes Edit and Zone Read on noteshack.org) and
  `NOTESHACK_ISSUES_TOKEN` (fine-grained, Noteshack only, Issues read and write;
  the Worker files reports with it). Both are set to never expire, so no
  expiry check is needed.
- **This cloud environment:** a Bearer secret for `api.cloudflare.com`, path
  `/client/v4/accounts/c047d9e1fea222a9db788c3e9a79cc37/r2/` only. It reaches
  R2 and nothing else in Cloudflare.
- The session's network cannot reach `files.noteshack.org` or
  `api.noteshack.org`. Check the live Worker through its GitHub workflow (it
  translates a sentence and checks other sites are refused; run it by hand
  with `test_report: true` to also file a test report, then close that issue).

## Releasing

**Grouped work (the owner's way, December 2026).** Plans are agreed one at
a time; building is per fix (its own commit on the work branch, its
Chromium tests here). Agreed fixes that touch the same area (PDF saving,
storage) then collect on the work branch and go out together: one Tests
run for Firefox and WebKit with every affected file, one release number,
one push to `main`. A fix that protects people's documents may go out on
its own. While one fix is built, a helper researches the next, so its plan
is ready.

1. Make the change. Run **only the tests it affects**, here, in Chromium.
2. Bump the release: `CACHE` in `sw.js`, the `?v=` number on every file in
   `index.html` (same number; `tests/release.spec.mjs` checks), and
   `APP_VERSION` in `js/app.js` (it ends with the same number: a tab left
   open compares it with `sw.js` every hour to offer Reload). `VENDOR` in `sw.js` too if `vendor/` changed.
   A new file the app loads goes into `sw.js`'s list (the release test
   fails otherwise); the offline cache keeps each as `file?v=N` and answers
   only exact matches.
3. Commit and push straight to `main`. When the change could behave
   differently in Firefox or Safari (editing, undo, selection, layout), push
   it to the work branch first and run Tests there (step 5, with the branch
   as the ref), after running the affected tests here in Firefox and WebKit
   too (every failed run on GitHub emails the owner). `main` gets it once
   that run is green.
4. Check it is live: `https://noteshack.org/sw.js` shows the new `CACHE`.
   The workflows' actions are pinned to exact commits (version in a comment):
   update them by hand, taking the commit from a run's "Download action
   repository" log line; check a workflow change with `actionlint`
   (`go install github.com/rhysd/actionlint/cmd/actionlint@latest`).
5. GitHub runs no tests on a push. When the change touches the browser
   side (not only `worker/` or `tools/`), start Actions → Tests by hand with
   the affected files, for Firefox and WebKit:
   `tests: tests/<affected>.spec.mjs …` (empty runs all; only when asked).
   If it fails, fix it at once. Re-run a failure once only when it is
   plainly unrelated to the change; two known flaky ones are below.

### Tests on this machine

This session's environment ("Noteshack", personal) installs Playwright's
Firefox and WebKit in its setup script, so all three browsers run here: run
the affected tests in all three before a Tests run on GitHub, which then
only confirms.

```
npm install
python3 tools/test-setup.py           # fonts and models into tests/.fixtures/ (not committed)
NOTESHACK_FONTS=tests/.fixtures/fontsource npx playwright test tests/<affected>.spec.mjs --project=chromium
```

Run with `--project=firefox --project=webkit` for the other two. Tests that use the online service (the
translator, reports) stand it in with `page.route`, and need
`serviceWorkers: 'block'` for WebKit.

## Search engines and shared links

`index.html`'s head has the title, description, canonical address, link-card
tags (`share.png`, 1200 × 630) and schema.org data (the site's name, also
written "Note Shack", and the app); a blank unnamed document
keeps that title in the tab. The home-screen icons and install screenshots are drawn by
`tools/app-icons.mjs` (re-run it when the logo or the app's look changes). `about.html` is a plain page saying what the app
does, for people and search engines (update it, and `sitemap.xml`'s dates,
when features change). `robots.txt` points to the sitemap; Cloudflare adds
its own content signals in front of it. `tests/seo.spec.mjs` checks them.
The site is registered in Google Search Console (a Domain property, verified
by a TXT record in Cloudflare's DNS) and Bing Webmaster Tools (imported from
Google), with the sitemap submitted to both. Their Performance pages show
what people search to find it.

## Word files (`js/docx.js`)

The import follows the Word format (ECMA-376): each paragraph's and run's
formatting is worked out from the document's defaults, its style and the
styles that style is based on, its list level, its character style and its
own settings, in that order. Lists are numbered as Word numbers them (per
list, through empty lines and text between; "(a)", "a)", "1.1.", "Article
I."), and a document keeps Word's base font, size, line spacing, paper and
exact margins as its page settings. The export writes the same back:
a numbered list inside a numbered list is a deeper level of the same Word
list, a cell spanning rows is Word's merge (and read back as one), and a
document in a right-to-left language is written right to left (in such a
paragraph Word's "left" means where lines start, both ways).
**Indents are kept as start and end** (v85): `margin-inline-start`,
`margin-inline-end`, `padding-inline-start`, never left and right, so they
follow the way the text runs (Word's left and right indents mean where lines
start and end). `js/sanitize.js` reads an old `margin-left` as start; the
quote bar and checklist boxes stand where lines start too. An opened file's
language is worked out before it shows (`foundLang` in `makeDoc`), so a
right-to-left one opens that way. Text alignment stays physical (Align
Right is right); one document has one direction (`tests/rtl.spec.mjs`).
Every part of a Word file is read through `part()` in `importDocx`: Strict
files (Word's "Strict Open XML") are read as the usual names, sizes may
carry units, and the document is found from the package's relationships.
Pictures go through `NpImages.forWeb` (by their bytes; TIFF, EMF and WMF
drawn as PNG), as do pictures put into a text document. `js/zip.js` stops
a part past its declared size and a file at 512 MB unpacked.
**Check a change against LibreOffice**: `node tools/docx-compare.mjs
file.docx` (with `node tests/server.mjs 8123` running) lists each paragraph's
number and text position in both; LibreOffice and poppler are on this
machine. Known: LibreOffice ignores a level's "never restart" (Word follows
it, and so does Noteshack).

## The app's files

`js/app.js` holds the documents, the editor, menus, dialogs, files and
boot; the header lists its sections in order. Parts with few ties are files
of their own, each a classic script loaded before `app.js` and set up by
`init(app)` with the functions it uses (and getters for what changes):
`tables.js`, `picture.js` (a picture in a document; `images.js` is image
formats), `find.js`, `notes.js` (welcome, notes at the bottom, Report a
problem, Storage, About), and `pdf.js` the same way. Translation and files
stay in `app.js`: they use 30–40 of its names. A table is read by its
grid, `NpTables.grid(table)` (v84): the table tools, the Word export and
the Markdown export all use it, never a cell's place in its row, so cells
spanning rows and columns stay in line (`tests/tables.spec.mjs`). **Read text** on a picture (v86, `readText`
in `picture.js`) reads it with the scans' readers (`NpPdf.readPicture`:
drawn up to 3× for small letters, dark areas turned dark on light first,
lines joined into paragraphs unless the next line's first word would have
fitted) and puts the text below the picture's line after an empty
paragraph (without it Chrome and Safari join the first paragraph onto
that line), in one Undo step (`tests/picture-text.spec.mjs`).
**Pages** (v87, `js/pages.js`): a text document prints (and Export → PDF
prints) as pages the app lays out, since only Chrome can number pages by
itself: blocks fill a page; one that does not fit is split (a paragraph
between lines, found from its characters' boxes; a list between items,
numbering on, the rest of an item with no bullet; a table between rows,
its header row again; a quote between paragraphs) or moves on, and a
heading goes with what follows. The header, footer and page numbers
(page settings `header`, `footer`, `numbers`, `firstOff`, checked in
`records.js`; plain text, one line each) go in the margins, and show
faintly on the editor's page. `@page` margins are 0: the pages carry
them. Word files read and write them as Word's own headers, footers and
PAGE / NUMPAGES fields (`tests/pages.spec.mjs`, `tests/docx-edges.spec.mjs`).
**Landscape and spacing** (v88): page setting `orientation` (`landscape`
or left out) turns the page through `paperOf`, the one place that says a
page's size; Word's `pgSz` is read by its shorter side for the paper and
wider-than-tall for landscape (a landscape A4 file once opened as Letter).
Page setting `spaceAfter` (points) is the space after each paragraph
(`--doc-after`; Word: each `p` without its own). The toolbar's **Line and
paragraph spacing** sets `margin-top`, `margin-bottom` and `line-height`
on the selected paragraphs. That change is **a step of the app's own on
the Undo list** (`ownStep`/`ownUndo` in `app.js`): the browser's way of
putting back changed blocks (`insertHTML`) merges or nests them in Chrome
and Safari in every form tried (December 2026), so the app keeps the
step, and Undo or Redo (keys, the browser's `historyUndo`, the menu and
toolbar) take it while the document is exactly as the step left it, the
browser's own steps first otherwise (`tests/spacing.spec.mjs`).
Deleting
a row or column takes all the cell covers, as Word does. **Merge cells**
(v89) takes the cells the selection's ends are in as corners (as Word
does; Firefox's separate cell ranges combine), rounded out to a rectangle,
each one's text a paragraph in the top-left; rows and columns no cell
starts in any more go (`tidy`). **Split cell…** asks columns and rows as
Word does: within the cell's own when they are enough, else new ones after
it with the cells beside it growing across them; the cell is passed in,
not taken from the selection (WebKit moves it as the dialog closes).
**Column widths** (v90): a `colgroup` first in the table, one `col` per
grid column, each a percentage (so a table keeps its shape when the page
turns or the margins change); none means even columns. `setWidths` in
`tables.js` is the one way they are written (as many as the grid's
columns, each at least 3%, adding up to 100; even ones left out), and
`js/sanitize.js` checks every stored table through it (`fitCols`); a page
from the web loses its widths. Every table tool keeps them in step (a new
column copies its neighbour's, a deleted one is shared out, a merge or
split keeps the look). Dragging the line between columns changes the two
beside it (the table always fills the width), shown live and put in as
one Undo step on release; Column width… sets the caret cell's columns in
inches or cm (A4). Word reads and writes them as `tblGrid` and `tcW`.
**Shading and lines** (v91): a cell's colour is its `background-color`
(Shading on the table bar: the selected cells, the caret's otherwise; new
rows, columns and split cells take the colour beside them). A table's
lines are one of four, a checked class: none (all lines), `np-b-outside`,
`np-b-inside` (the table's edge `hidden`), `np-b-none` (dashed guides on
screen, nothing on paper). Cells' lines are `border-style: none`, never a
transparent colour, which would win over the table's edge. Word: `shd`
both ways (a header cell's own grey F2F3F5 is not read as a colour), and
the lines from the table's `tblBorders`, its style's, else the default
table style's (Word's plain table has none; lines only on cells count as
all).
**Table of contents** (v92, `js/toc.js`): the document stores only an
empty `<div class="np-toc" contenteditable="false">` (checked in
`sanitize.js`; from a web page it is dropped). The list of headings 1–3
is drawn in the marker's shadow root, redrawn by a MutationObserver, so
nothing the app writes enters the document or the browser's Undo
history; an entry jumps to its heading. Insert puts the marker in
without `contenteditable` and the drawing adds it (WebKit's insertHTML
drops it, and its Undo then leaves the block behind). Printing
(`NpToc.expand` in `pages.js`) turns it into lines with dotted leaders
and the page each heading fell on, linked; Word gets its own TOC field
in a contents block, headings bookmarked `_Toc_npN`, page numbers from
the app's layout (Word's Update Table works them out again); a Word TOC
field (not a table of figures) opens as the marker. HTML export: links;
Markdown: an indented list (`tests/toc.spec.mjs`). A new file goes into
`index.html`, `sw.js`'s list and its release number like the rest.

## Translation (`js/translate.js`, `worker/index.js`)

- **Noteshack's own** (Bergamot 0.4.9, vendored, with Mozilla's models): 48
  languages, every one in `js/lang.js` that Mozilla releases (not Punjabi,
  Swahili, Irish, Welsh). `tools/translation-models.py` takes the released
  model from Mozilla's registry (base-memory before tiny before base),
  uploads it and prints the `MODELS` table; Croatian and Serbian go into
  English by one model (`hbs-en`). In December 2026 the first ten pairs were
  still byte-for-byte Mozilla's current release. The engine keeps every
  model it loads and ran out of memory after three large ones, so a new
  pair starts it afresh. **Into Chinese, Japanese and Thai it loses inline
  formatting** (empty tags; the dialog says so there): a newer engine
  (Firefox's) might fix it.
- **Online**: the app sends each paragraph with its formatting as numbered
  tags (`<x1>…</x1>`, `<x2/>`); Gemma translates up to 12 paragraphs at a
  time, in JSON mode with thinking off, and the app puts the elements back
  (or the plain text, if the tags came back muddled). A paragraph over
    2,000 characters (the Worker's limit) goes in pieces cut by `cutLong`
    and joined back with what stood between them. Compared with M2M-100
  on ten pairs before the switch: better in each, tags kept, 1–2 s a group,
  about $0.001 per 1,000 words.

## Keeping documents safe

**Stored data comes in through `js/records.js`**, the one place that says
what a document, its page settings, the app's settings (`np.settings`) and
the PDF tools' style (`np.pdfStyle`) may hold. Restore, opening a document
(a PDF once its page counts are known, in `NpPdf.open`), reading the
browser's storage and every way page settings are written go through it. A
bad value gets the user's own default; what cannot be repaired is left out
and counted ("2 damaged items were left out."); a repaired record is saved
again. Fields nothing reads are kept. A new field the app stores gets its
check there in the same change: every test ends by checking that the app's
own records pass unrepaired (`tests/helpers.mjs`), and `tests/records.spec.mjs`
restores a backup with something wrong in every place. Output is built so a
bad value can do nothing anyway: colours only as `#rrggbb`, numbers as
numbers, font ids checked before they become addresses, ids escaped in
selectors, lookups by own key. Backups carry PDFs' scan text and the fonts
made from a scan's letters (base64). A backup is JSON with one document to a line,
written and read a document at a time (`backupAll`, `readBackup`): a
browser cannot hold a large library as one string. Keep that layout.

**Protected PDFs (`js/protect.js`, `takeIn` in `js/pdf.js`).** Every PDF
comes in through `takeIn`. qpdf (vendored, `js/qpdf-worker.js`, loaded on
the first protected one) unlocks it in memory for pdf-lib. A password to
open it is asked for; the copy kept is unlocked, and Save does not write
over that file on disk. **Its author's marks are obeyed** (the owner's
decision, December 2026, for legal safety): a marked PDF is stored as it
came, the marks hold page by page (a page follows the file it came from;
print, copy, convert and translate follow the strictest page), what they
forbid is left out of a save, and every saved file is marked again (the
strictest of its pages). The owner password lifts them; a file that needed
a password to open is kept marked with an owner password nobody has, so
its limits lift only by opening the original again with its owner
password. Store a PDF's sources as a new list when one changes: storage
writes them only then (`js/store.js`).

**A failed save never leaves a document behind** (`leaveCurrent` in
`js/app.js`, v71; the owner chose the smaller design: one unsaved document
at most, no background retries). `saveNow` returns whether it worked; every
way of leaving the open document goes through `leaveCurrent`, which flushes
the PDF editor's background reading, saves, and on failure asks (Try again,
Download a copy, Leave them unsaved). A new way of leaving a document must
go through it too.

**Two tabs on one document** (`checkLatest` in `js/app.js`, v73; the
owner's design: no syncing, no locks). Back in a tab, or with it in view
when another saves, it checks the open document is the latest stored: if
not, it loads the latest when nothing here is unsaved (no question), and
otherwise asks (Load the latest, Keep editing here). Edits in two tabs at
once are otherwise last-save-wins, on purpose.

**Storage's connection** (`use` in `js/store.js`, v79): every storage call
goes through `use`, which waits while the database is opened again (another
tab's newer release upgrading it, or the browser dropping it) and retries
once a call that found it gone. An upgrade blocked by another tab waits with
a note, never falling back to memory. A new storage call goes through `use`.
The person's own spelling words (`np.dict.<lang>`) come in through
`NpRecords.storedOwnWords`.

**One place each** (v83; `tests/quality.spec.mjs` checks): the browser's
small storage only through `NpPrefs` and base64 only through `NpBytes`
(both `js/boot.js`, the first script); a full disk is `NpStore.isFull(e)`;
a PDF document is copied by `copyPdfRecord` in `js/app.js`. Values read
from `NpPrefs` that the app stores get their check in `js/records.js`
(words to keep when translating, the saved signature too).

Documents live only in the browser (IndexedDB). Safari users get a one-time
note on adding Noteshack to the Dock or Home Screen (Safari may clear a
site's data after 7 days without a visit). Everyone gets a note at the
bottom once work not yet backed up is three days old (`np.backup.since`,
set at the first save after a backup, cleared by a backup), offering File →
Back up all documents; Later waits a week, then two, then four
(`np.backup.later`, `np.backup.laters`); "Don't remind me" or the switch in
Tools → Storage turns it off (`np.backup.off`). Notes at the bottom stack in
`.notes` (the new-version note goes there too).

**The PDF tools offline** (`OFFLINE_KIT` in `js/pdf.js`, v82): the files
the PDF tools may ask for, with their sizes (`tests/quality.spec.mjs` checks
them against `vendor/`: update the list when `vendor/` changes). Kept in the
background, a file at a time while idle, once Noteshack runs installed or a
PDF has been opened (`np.pdfkit` = `keep`); never with Save Data on, or once
removed in Tools → Storage (`off`). The page asks the offline cache to fetch
and keep each file (a `keep` message to `sw.js`), so it works on a page the
cache does not control (Firefox never takes over a page reloaded while the
cache was starting up) and a reload cannot cut a file off.

**Tests and leaving pages:** WebKit reports each load a leaving page cancels
as an error ("…due to access control checks", "Importing a module script
failed"); `tests/helpers.mjs` ignores those two only between a page's
`beforeunload` and the next page's load. Fix the cause of any other.

## Slow jobs on small devices (`js/device.js`)

Benchmarked in December 2026 (20 scanned pages read in 37 s here, about 2.6
GB at the peak with 3 readers; 2,300 words translated in 15 s, twice that
through English): fine on a computer, minutes on a phone. So, all worked
out in the browser, nothing sent:
- Progress shows time left ("About 4 minutes left"), from how fast the job
  has gone (`NpDevice.timer`): the translate dialog's progress and the
  status bar while a whole scan is read.
- A **small device** is a phone or tablet (touch screen under 820 px), or
  one the browser says has 4 GB or less, or 2 cores or fewer. There, reading
  10 or more scanned pages asks first ("Read them all" / "Only pages I
  click"), and the translate dialog flags a long document for Noteshack's
  translator (2,000 words, 1,000 through English; a PDF of 10 pages),
  pointing to the online one. Each has "Don't warn me again"; the switch is
  in Tools → Storage (`np.slow.off`).
- A phone or tablet reads one scanned page at a time (memory).

## Rules of this codebase

- **The best design, never a quick fix or band-aid.** Fix the cause, not the
  place it showed up: find every other way the same problem can happen and
  close them all. Data comes in through one checked door per kind (settings,
  backups, imports), so what is stored is always valid and the rest of the
  code needs no checks of its own; output is built so a bad value cannot do
  harm even if one gets in. A proposed fix says what else it covers.
- **Every phrase the app shows is in `locales/{es,fr,de,pt,it}.js`**, keyed by
  the English; the i18n tests fail on any missing, unused, or with different
  `{placeholders}`. Translate so it reads naturally, not word for word.
- **Only components that allow commercial use.**
- **Accessible:** a dialog is made only through `dialog()` (it names and
  describes it); text on `--accent-soft` uses `--accent-text`; motion goes
  through CSS (reduced motion turns it off) or checks it, as smooth scrolls
  do. `tests/a11y.spec.mjs` (axe-core) fails on any serious finding.
- **User-facing text sounds human.** The welcome popup sells the app: what you
  get, no disclaimers (a warning belongs where the thing is chosen).
- **Nothing in the text says "no analytics" or "no trackers"** (there are
  analytics: the owner sees traffic, nothing more), and nothing announces
  them either. That was decided; leave it.
- Reports are public GitHub issues and the form says so. Spam protection is
  the hidden field, 3 a minute per visitor and length checks; add Turnstile
  only if spam actually appears.

## Open work

0. **The December 2026 audit (`AUDIT.md`)**: #5 (v68), #3 (v69), #4 (v70),
   #2 (v71), #6 (v72), #1 (v73), #7 (v74), #8 (v75), #9 and #10 (v76),
   #11 (v77), #12 (v78), #13 (v79) are done, and the first improvement,
   accessibility (v80), home-screen icons (v81), the clickjacking header (a
   Cloudflare rule, December 2026), workflows, the PDF tools offline (v82;
   loading the big files later was measured and left out), tidying `app.js`
   (v83). The audit is finished. Found along the way and done: editing a
   table with cells spanning rows or columns (v84), right-to-left indents
   (v85). Tick them off there as they land. The end-of-test records check
   (`tests/helpers.mjs`) reads documents and their files in one transaction:
   read apart, a save in between showed "not accepted" (WebKit, December
   2026; the app's own reads go document first, then file, which is safe).
1. Later, only if asked: translation with your own key (DeepL, Google…); a
   Buy Me a Coffee link.
2. Reading a scan in WebKit once found no text (not seen again). A test
   that fails has a cause: find it (the "4 documents instead of 3" failure
   was a real bug, typing straight after New, found by slowing the CPU).
3. The app's translations have not been checked by native speakers, and
   none are available.
4. Safari: Backspace or Ctrl+Z right after a Markdown shortcut does not put
   back what was typed (its undo keeps the shortcut in one step with the
   typing, and a hand-made restore failed there three times); the change
   just stays. Chrome and Firefox put it back. Only Safari itself, not
   this machine, can test a fix: try one on the work branch first.

## Keeping this file current

- **This file is the handover.** A change to how things work, a decision,
  or finished open work goes into this file in the same commit, not at the
  end of the session.
- Long sessions get sloppy. When one has run long, say so and offer a fresh
  one: this file brought up to date first, then the new session started
  with a short note of what is in hand. A new session can read an earlier
  session's transcript (the claude-code-remote tools) for anything this file
  does not have.
- **Use helper agents routinely** (the owner asked for it): send them the
  heavy reading, searching, research and long test runs, and keep only
  their conclusions here, so the session stays sharp for longer.

## Working with the owner

- **Never ask for a secret in chat.** Secrets go in GitHub's secrets or the
  environment's settings, which the owner fills in.
- **Setup steps: exact, click by click, all at once.** Work out every token
  and setting needed before the first step, never one more after "that's
  all". Fine-grained GitHub tokens.
- **A question is not a go.** Raise it, recommend, wait for "go". Once it is
  given, build and ship without another checkpoint.
- **The owner agrees the plan before any building.** "We'll address these"
  is not a go: set out each fix (what changes, what else it covers, how it
  is tested), one item at a time, and wait.
- **Ask once.** Do not re-list things already asked or done.
- **When pushed back on, check before defending.**
- Keep replies short and plain. End a long one with the actions, split into
  what needs an answer and what needs doing.
