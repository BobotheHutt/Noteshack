/* Noteshack — what may be stored, checked in one place.

   Everything the app keeps (a document, its page settings, the app's own
   settings, the PDF tools' last style) comes in through these functions:
   from a backup file, from the browser's storage, from an older version of
   the app. What they return is always valid, so the rest of the code can
   trust it. A bad value that has a sensible stand-in gets it (the user's own
   defaults first); a thing that cannot be repaired (an ink line with no
   points, an item on a page that is not there) is left out and counted.
   Fields nothing reads are kept as they are.

   NpRecords.pageSettings(raw, fallback)  a document's page settings
   NpRecords.appSettings(raw)             the app's settings (np.settings)
   NpRecords.pdfStyle(raw)                the PDF tools' style; storedPdfStyle():
                                          as kept in the browser (np.pdfStyle)
   NpRecords.textDoc(raw, defaults)       → { doc, dropped }
   NpRecords.pdfDoc(raw, opts)            → { doc, dropped }; opts: { defaults,
                                            style, pageCounts (pages in each
                                            source, once known) }
   NpRecords.adopt(record, doc)          puts a checked copy back into the record
   NpRecords.same(a, b)                  the same plain data, in any key order
   NpRecords.isId(v), isColor(v), isFontId(v), FONTS, PAPERS, MARGINS,
   DOC_DEFAULTS, WIDTHS, FAMILIES, EDGE_ALIGNS, NUMBER_PLACES, NUMBER_STYLES,
   MAX_EDGE */
const NpRecords = (() => {
  'use strict';

  /* ----- what is allowed ----- */

  const FONTS = ['sans', 'arial', 'verdana', 'trebuchet', 'georgia', 'times', 'garamond', 'mono'];
  const PAPERS = ['letter', 'a4'];
  const MARGINS = ['narrow', 'normal', 'wide'];
  // headers, footers and page numbers (Page setup): where they stand
  const EDGE_ALIGNS = ['left', 'center', 'right'];
  const NUMBER_PLACES = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];
  const NUMBER_STYLES = ['n', 'page-n', 'n-of'];
  const MAX_EDGE = 300;
  const DOC_DEFAULTS = Object.freeze({ font: 'sans', size: 12, lineHeight: 1.5, paper: 'letter', margins: 'normal' });
  const FAMILIES = ['sans', 'serif', 'mono'];
  const WIDTHS = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12];
  const ITEM_TYPES = ['text', 'image', 'highlight', 'whiteout', 'box', 'ink', 'hand'];
  const PDF_STYLE = Object.freeze({ family: 'sans', size: 12, color: '#111111', bold: false, italic: false, ink: '#d93025', inkWidth: 2, box: '#d93025', boxWidth: 2, hl: '#fde047', white: '#ffffff' });
  const PDF_ONLY = ['type', 'sources', 'pages', 'pageCount', 'items', 'fields', 'ocr', 'scanFonts', 'scanFontsOff', 'readAll', 'origin'];
  const IMAGE_FORMATS = ['jpeg', 'png', 'webp', 'tiff', 'bmp'];
  const FILE_KINDS = ['docx', 'md', 'html', 'txt', 'pdf', ...IMAGE_FORMATS];
  const APP_DEFAULTS = Object.freeze({ theme: 'system', view: 'page', zoom: 1, sidebar: true, spellcheck: true, smartMd: true, marks: false, voice: '', rate: 1, lastDoc: null });

  /* ----- checks ----- */

  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isNum = (v, lo = -Infinity, hi = Infinity) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const isStr = (v, max) => typeof v === 'string' && v.length <= max;
  const isBool = (v) => typeof v === 'boolean';
  const COORD = 1e6; // points: far beyond any page
  const isCoord = (v) => isNum(v, -COORD, COORD);
  const isSize = (v) => isNum(v, 0, COORD);
  // the app's own ids (Date.now and random, in base 36), never a name objects already have
  const isId = (v) => typeof v === 'string' && /^[a-z0-9]{1,40}$/.test(v) && !(v in Object.prototype);
  const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  // a font in the app's list or on Fontsource: plain lower-case words and hyphens
  const isFontId = (v) => typeof v === 'string' && v.length <= 60 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && !(v in Object.prototype);
  const isWeight = (v) => isInt(v, 100, 900) && v % 100 === 0;
  const isStyle = (v) => v === 'normal' || v === 'italic';
  const isLang = (v) => typeof NpLang !== 'undefined' && typeof v === 'string' && NpLang.has(v);
  const isRot = (v) => v === 0 || v === 90 || v === 180 || v === 270;
  const MAX_TEXT = 1e6;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // set even a key like "__proto__" as a plain value
  const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });

  // an optional field: kept if valid, else replaced by fix (or removed when fix is undefined)
  function opt(o, k, ok, fix) {
    if (o[k] === undefined || ok(o[k])) return;
    fixes++;
    if (fix === undefined) delete o[k];
    else o[k] = fix;
  }
  // a field that must be there: kept if valid, else set to fix
  function req(o, k, ok, fix) {
    if (ok(o[k])) return;
    fixes++;
    o[k] = fix;
  }
  // a list with what is not valid left out
  function list(v, each) {
    const a = Array.isArray(v) ? v : [];
    const out = a.map(each).filter((x) => x != null && x !== false);
    if (out.length !== a.length || !Array.isArray(v)) fixes++;
    return out;
  }
  // the same plain data, in any key order
  function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => own(b, k) && same(a[k], b[k]));
  }
  // repairs made while checking one document (so a caller knows to save it)
  let fixes = 0;

  /* ----- settings ----- */

  function pageSettings(raw, fallback) {
    const r = isObj(raw) ? raw : {};
    const f = fallback === DOC_DEFAULTS || !fallback ? DOC_DEFAULTS : pageSettings(fallback, DOC_DEFAULTS);
    const out = {
      font: FONTS.includes(r.font) ? r.font : f.font,
      size: isNum(r.size, 1, 400) ? r.size : f.size,
      lineHeight: isNum(r.lineHeight, 0.5, 10) ? r.lineHeight : f.lineHeight,
      paper: PAPERS.includes(r.paper) ? r.paper : f.paper,
      margins: MARGINS.includes(r.margins) ? r.margins : f.margins
    };
    // a Word file's own margins (top, right, bottom, left, inches)
    if (Array.isArray(r.marginsIn) && r.marginsIn.length === 4 && r.marginsIn.every((v) => isNum(v, 0, 20))) out.marginsIn = r.marginsIn.slice();
    // a line of plain text at the top and the bottom of every page, and page
    // numbers; firstOff leaves them all off the first page
    for (const k of ['header', 'footer']) {
      const v = r[k];
      if (isObj(v) && isStr(v.text, MAX_EDGE) && v.text.trim() && !/[\u0000-\u001f]/.test(v.text) && EDGE_ALIGNS.includes(v.align)) out[k] = { text: v.text, align: v.align };
    }
    if (isObj(r.numbers) && NUMBER_PLACES.includes(r.numbers.at) && NUMBER_STYLES.includes(r.numbers.style)) out.numbers = { at: r.numbers.at, style: r.numbers.style };
    if (r.firstOff === true && (out.header || out.footer || out.numbers)) out.firstOff = true;
    // space after each paragraph (points; none when not said)
    if (isNum(r.spaceAfter, 0, 72) && r.spaceAfter > 0) out.spaceAfter = r.spaceAfter;
    // the paper turned on its side (upright when not said)
    if (r.orientation === 'landscape') out.orientation = 'landscape';
    return out;
  }

  function appSettings(raw) {
    const r = isObj(raw) ? raw : {};
    const d = APP_DEFAULTS;
    return {
      theme: ['system', 'light', 'dark'].includes(r.theme) ? r.theme : d.theme,
      view: ['page', 'full'].includes(r.view) ? r.view : d.view,
      zoom: isNum(r.zoom, 0.5, 2) ? r.zoom : d.zoom,
      sidebar: isBool(r.sidebar) ? r.sidebar : d.sidebar,
      spellcheck: isBool(r.spellcheck) ? r.spellcheck : d.spellcheck,
      smartMd: isBool(r.smartMd) ? r.smartMd : d.smartMd,
      marks: isBool(r.marks) ? r.marks : d.marks,
      voice: isStr(r.voice, 500) ? r.voice : d.voice,
      rate: isNum(r.rate, 0.5, 2) ? r.rate : d.rate,
      lastDoc: isId(r.lastDoc) ? r.lastDoc : d.lastDoc,
      defaults: pageSettings(r.defaults, DOC_DEFAULTS),
      ...(isColor(r.lastFore) ? { lastFore: r.lastFore } : {}),
      ...(isColor(r.lastBack) ? { lastBack: r.lastBack } : {})
    };
  }

  function pdfStyle(raw) {
    const r = isObj(raw) ? raw : {};
    const d = PDF_STYLE;
    return {
      family: FAMILIES.includes(r.family) ? r.family : d.family,
      size: isNum(r.size, 1, 400) ? r.size : d.size,
      color: isColor(r.color) ? r.color : d.color,
      bold: isBool(r.bold) ? r.bold : d.bold,
      italic: isBool(r.italic) ? r.italic : d.italic,
      ink: isColor(r.ink) ? r.ink : d.ink,
      inkWidth: WIDTHS.includes(r.inkWidth) ? r.inkWidth : d.inkWidth,
      box: isColor(r.box) ? r.box : d.box,
      boxWidth: WIDTHS.includes(r.boxWidth) ? r.boxWidth : d.boxWidth,
      hl: isColor(r.hl) ? r.hl : d.hl,
      white: isColor(r.white) ? r.white : d.white
    };
  }

  // the PDF tools' last style, as the browser keeps it
  function storedPdfStyle() {
    return pdfStyle(NpPrefs.json('np.pdfStyle', {}));
  }

  // the person's own words for spell checking in one language: words only
  // (no spaces, at most 100 characters), each once, at most 10,000
  function ownWords(v) {
    const list = Array.isArray(v) ? v : [];
    return [...new Set(list.filter((w) => isStr(w, 100) && /^\S+$/.test(w)))].slice(0, 10000);
  }
  // as the browser keeps them; a damaged list is kept repaired
  function storedOwnWords(lang) {
    const key = 'np.dict.' + lang;
    const raw = NpPrefs.get(key);
    const list = ownWords(NpPrefs.json(key, []));
    if (raw != null && JSON.stringify(list) !== raw) NpPrefs.setJson(key, list);
    return list;
  }
  // words the translator leaves as they are: each a line of at most 200
  // characters, at most 1,000
  function keepWords(v) {
    const list = Array.isArray(v) ? v : [];
    return list.filter((w) => isStr(w, 200) && w.trim() && !/[\r\n]/.test(w)).slice(0, 1000);
  }
  const storedKeepWords = () => keepWords(NpPrefs.json('np.translate.keep', []));
  // the signature kept for next time: a PNG drawn here, nothing else
  function storedSignature() {
    const v = NpPrefs.get('np.signature');
    return v && v.length <= 4e6 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : null;
  }

  /* ----- documents ----- */

  // what every document has
  function common(raw, d, defaults) {
    req(d, 'title', (v) => isStr(v, 1000), '');
    req(d, 'titleAuto', isBool, !d.title);
    req(d, 'text', (v) => isStr(v, MAX_TEXT), '');
    req(d, 'created', (v) => isNum(v, 0), Date.now());
    req(d, 'updated', (v) => isNum(v, 0), d.created);
    req(d, 'lastVersion', (v) => isNum(v, 0), 0);
    req(d, 'words', (v) => isInt(v, 0, 1e9), 0);
    req(d, 'goal', (v) => isInt(v, 0, 1e9), 0);
    d.settings = pageSettings(raw.settings, defaults);
    if (!same(d.settings, raw.settings)) fixes++;
    opt(d, 'lang', isLang);
    opt(d, 'langAuto', (v) => v === false);
    // the kind of file it came from, to save it as again
    opt(d, 'kind', (v) => FILE_KINDS.includes(v));
  }

  // a translation still being checked: the originals of its paragraphs (HTML,
  // sanitized wherever it is shown)
  const isTranslation = (t) => isObj(t) && isLang(t.from) && isLang(t.to) && isStr(t.of, 100) && isStr(t.engine, 40) &&
    Array.isArray(t.originals) && t.originals.every((h) => h == null || isStr(h, MAX_TEXT));

  function textDoc(raw, defaults) {
    if (!isObj(raw)) return null;
    fixes = 0;
    const d = Object.assign({}, raw);
    // what only a PDF has (the storage would keep a file it finds here)
    for (const k of PDF_ONLY) if (k in d) { delete d[k]; fixes++; }
    req(d, 'html', (v) => isStr(v, 1e8), '');
    common(raw, d, defaults);
    opt(d, 'translation', isTranslation);
    return { doc: d, dropped: 0, fixed: fixes };
  }

  /* ----- a PDF's parts ----- */

  const isBox = (o) => isObj(o) && isCoord(o.x) && isCoord(o.y) && isSize(o.w) && isSize(o.h);
  const isRun = (v) => isObj(v) && isWeight(v.weight) && isStyle(v.style);
  const isFont = (f) => isObj(f) && isFontId(f.id) && isWeight(f.weight) && isStyle(f.style);

  // a word of the page's own text, in an edit of it
  function lineWord(w) {
    if (!isObj(w) || !isStr(w.t, 10000) || ![w.x0, w.x1, w.y0, w.y1].every(isCoord)) return null;
    const o = Object.assign({}, w);
    opt(o, 'sw', (v) => v === null || isNum(v, 0, COORD));
    opt(o, 'c', (v) => isInt(v, 0, 100));
    opt(o, 'ri', (v) => isInt(v, 0, 1e6));
    opt(o, 'v', isRun);
    return o;
  }
  const handWord = (w) => (isObj(w) && [w.x0, w.y0, w.x1, w.y1].every(isCoord) ? w : null);

  function textItem(it, style) {
    if (!isCoord(it.x) || !isCoord(it.y)) return false;
    req(it, 'size', (v) => isNum(v, 0.5, 1000), style.size);
    req(it, 'family', (v) => FAMILIES.includes(v), style.family);
    req(it, 'color', isColor, style.color);
    req(it, 'text', (v) => isStr(v, MAX_TEXT), '');
    opt(it, 'bold', isBool, false);
    opt(it, 'italic', isBool, false);
    opt(it, 'font', isFont);
    opt(it, 'smallCaps', (v) => isBool(v) || isNum(v, 0.01, 1));
    opt(it, 'w', isSize);
    opt(it, 'h', isSize);
    opt(it, 'anchored', (v) => v === true);
    opt(it, 'conv', (v) => v === true);
    opt(it, 'scan', isBool);
    opt(it, 'origKey', (v) => isStr(v, 200));
    opt(it, 'origText', (v) => isStr(v, MAX_TEXT));
    opt(it, 'base', isCoord);
    opt(it, 'heightSize', (v) => isNum(v, 0, 1000));
    opt(it, 'limit', (v) => v === null || isCoord(v));
    opt(it, 'bg', isColor, '#ffffff');
    opt(it, 'para', isId);
    opt(it, 'lineX', isCoord);
    opt(it, 'fitX', isCoord);
    if (it.anchored || it.conv) {
      it.words = list(it.words, lineWord);
      // an edit of the page's own words measures from them: none, nothing to edit
      if (it.anchored && !it.words.length) return false;
      opt(it, 'tv', Array.isArray);
      // one per word, null where the word has the line's own style
      if (it.tv) it.tv = it.tv.map((v) => { if (v == null || isRun(v)) return v; fixes++; return null; });
    } else opt(it, 'words', Array.isArray);
    return true;
  }

  function item(raw, pageIds, style) {
    if (!isObj(raw) || !isId(raw.id) || !ITEM_TYPES.includes(raw.type) || !pageIds.has(raw.page)) return null;
    const it = Object.assign({}, raw);
    // a patch over replaced text, from older versions of the app
    opt(it, 'cover', (c) => isBox(c) && isColor(c.color));
    let ok = true;
    switch (it.type) {
      case 'text':
        ok = textItem(it, style);
        break;
      case 'image':
        ok = isBox(it) && typeof it.src === 'string' && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(it.src);
        // a signature (Sign), not a picture: what the author's marks allow differs
        opt(it, 'sign', (v) => v === true);
        break;
      case 'highlight':
      case 'whiteout':
      case 'box':
        ok = isBox(it);
        req(it, 'color', isColor, it.type === 'highlight' ? style.hl : it.type === 'whiteout' ? style.white : style.box);
        if (it.type === 'box') req(it, 'width', (v) => WIDTHS.includes(v), style.boxWidth);
        break;
      case 'ink':
        it.points = list(it.points, (p) => (Array.isArray(p) && p.length === 2 && isCoord(p[0]) && isCoord(p[1]) ? p : null));
        ok = it.points.length > 0;
        req(it, 'color', isColor, style.ink);
        req(it, 'width', (v) => WIDTHS.includes(v), style.inkWidth);
        break;
      case 'hand':
        it.words = list(it.words, handWord);
        ok = it.words.length > 0;
        opt(it, 'area', (v) => v === true);
        opt(it, 'erased', isBool, false);
        opt(it, 'parts', (v) => v === null || (Array.isArray(v) && v.every((q) => handWord(q) && isBool(q.keep))), null);
        opt(it, 'keys', (v) => Array.isArray(v) && v.every((k) => isStr(k, 200)));
        opt(it, 'origKey', (v) => isStr(v, 200));
        break;
    }
    return ok ? it : null;
  }

  function page(raw, sourceCount, pageCounts, seen) {
    if (!isObj(raw) || !isId(raw.uid) || seen.has(raw.uid) || !isInt(raw.src, -1, sourceCount - 1)) return null;
    const p = Object.assign({}, raw);
    if (p.src >= 0) {
      const n = pageCounts && pageCounts[p.src];
      if (!isInt(p.index, 0, n ? n - 1 : 1e6)) return null;
    } else {
      // a blank page: its size, in points
      req(p, 'w', (v) => isNum(v, 1, 14400), 612);
      req(p, 'h', (v) => isNum(v, 1, 14400), 792);
    }
    // a quarter turn, as 0–270 (older versions could store 450 for 90)
    p.rotate = isInt(p.rotate, -3600, 3600) && p.rotate % 90 === 0 ? ((p.rotate % 360) + 360) % 360 : 0;
    // a scan that went through crooked: drawn straight on its paper's colour
    if (p.skew !== undefined && !(isNum(p.skew, -10, 10) && p.skew !== 0 && isColor(p.paper))) { delete p.skew; delete p.paper; }
    if (p.skew === undefined) delete p.paper;
    seen.add(p.uid);
    return p;
  }

  // text read from a scan, per page
  function ocrPage(o) {
    if (!isObj(o)) return null;
    const out = Object.assign({}, o);
    req(out, 'rot', isRot, 0);
    req(out, 'skew', (v) => isNum(v, -10, 10), 0);
    out.lines = list(o.lines, (l) => {
      if (!isObj(l) || !isStr(l.text, MAX_TEXT) || ![l.x, l.y, l.w, l.h, l.base].every(isCoord) || !isNum(l.size, 0, 1000)) return null;
      const line = Object.assign({}, l);
      line.words = list(l.words, (w) => (isObj(w) && isStr(w.t, 10000) && [w.x, w.w, w.y, w.h].every(isCoord) &&
        (w.sw === undefined || w.sw === null || isNum(w.sw, 0, COORD)) && (w.c === undefined || isInt(w.c, 0, 100)) && (w.learned === undefined || w.learned === true) ? w : null));
      return line;
    });
    // older versions kept no rules (lines drawn on the page): read again when asked
    opt(out, 'rules', (v) => Array.isArray(v) && v.every((r) => isObj(r) && isCoord(r.x) && isCoord(r.y0) && isCoord(r.y1)));
    return out;
  }

  // a font made from a scan's letters: bytes in the browser, base64 in a backup
  function fontBytes(v) {
    if (v instanceof ArrayBuffer) return v.byteLength && v.byteLength <= 1e7 ? v : null;
    if (typeof v === 'string' && v.length <= 1.4e7 && /^[A-Za-z0-9+/]+=*$/.test(v)) {
      try { return NpBytes.fromB64(v).buffer; } catch (e) { return null; }
    }
    return null;
  }

  function pdfDoc(raw, opts = {}) {
    if (!isObj(raw) || !Array.isArray(raw.sources) || !raw.sources.length || !raw.sources.every((b) => b instanceof ArrayBuffer)) return null;
    fixes = 0;
    const style = opts.style ? pdfStyle(opts.style) : storedPdfStyle();
    const d = Object.assign({}, raw);
    d.type = 'pdf';
    d.html = '';
    common(raw, d, opts.defaults);
    let dropped = 0;
    const seen = new Set();
    const pages = Array.isArray(raw.pages) ? raw.pages : [];
    d.pages = pages.map((p) => page(p, raw.sources.length, opts.pageCounts, seen)).filter(Boolean);
    dropped += pages.length - d.pages.length;
    d.pageCount = d.pages.length;
    const items = Array.isArray(raw.items) ? raw.items : [];
    const ids = new Set();
    d.items = items.map((it) => item(it, seen, style)).filter((it) => it && !ids.has(it.id) && ids.add(it.id));
    dropped += items.length - d.items.length;
    // form fields filled in: text, or a check box's yes or no
    const fields = {};
    const given = isObj(raw.fields) ? Object.entries(raw.fields) : [];
    for (const [k, v] of given) if (k.length <= 1000 && (isStr(v, MAX_TEXT) || isBool(v))) put(fields, k, v);
    if (!isObj(raw.fields) || Object.keys(fields).length !== given.length) fixes++;
    d.fields = fields;
    if (raw.ocr !== undefined) {
      const ocr = {};
      const given = isObj(raw.ocr) ? Object.entries(raw.ocr) : [];
      for (const [k, v] of given) { const o = seen.has(k) && ocrPage(v); if (o) ocr[k] = o; }
      if (Object.keys(ocr).length !== given.length || !isObj(raw.ocr)) fixes++;
      d.ocr = ocr;
    }
    if (raw.scanFonts !== undefined) {
      const fonts = {};
      if (isObj(raw.scanFonts)) {
        for (const [k, v] of Object.entries(raw.scanFonts)) {
          const m = /^([a-z0-9-]+):(\d{3}):(normal|italic)$/.exec(k);
          const b = m && isFontId(m[1]) && isWeight(+m[2]) && fontBytes(v);
          if (b) fonts[k] = b;
          if (b !== v) fixes++;
        }
      } else fixes++;
      d.scanFonts = fonts;
    }
    opt(d, 'scanFontsOff', isBool, false);
    opt(d, 'readAll', isBool, false);
    // an image opened as a PDF: what to download it as, and at what resolution
    opt(d, 'origin', (o) => isObj(o) && IMAGE_FORMATS.includes(o.format) && Array.isArray(o.dpi) && o.dpi.every((v) => isNum(v, 1, 2400)));
    if (d.translation !== undefined) { fixes++; delete d.translation; }
    return { doc: d, dropped, fixed: fixes + dropped };
  }

  // a checked copy put back into the record object the app already holds
  function adopt(target, checked) {
    for (const k of Object.keys(target)) if (!own(checked, k)) delete target[k];
    Object.assign(target, checked);
  }

  return { same, adopt, pageSettings, appSettings, pdfStyle, storedPdfStyle, ownWords, storedOwnWords, keepWords, storedKeepWords, storedSignature, textDoc, pdfDoc, isId, isColor, isFontId, FONTS, PAPERS, MARGINS, DOC_DEFAULTS, WIDTHS, FAMILIES, EDGE_ALIGNS, NUMBER_PLACES, NUMBER_STYLES, MAX_EDGE };
})();
