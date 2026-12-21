/* Noteshack — Find and replace in a document: matches highlighted as you
   type (case, whole words, patterns), replaced one by one or all at once.
   NpFind.init(app) once, from js/app.js. */
(() => {
  'use strict';

  const _ = NpI18n.t;
  const _n = NpI18n.n;

  // the app's own parts this one uses (js/app.js), given by init
  let app = null;
  let $, editor, afterEdit, saveNow, selectionInEditor, textIndex, scrollRangeIntoView, hasHighlights, toast, debounce, fmtNum, mod;

  const findState = { open: false, ranges: [], texts: [], cur: -1 };
  let findQ = null;
  let findR = null;

  function openFind(replace) {
    const s = getSelection();
    const selText = selectionInEditor() && !s.isCollapsed ? s.toString() : '';
    $('#find').hidden = false;
    $('#find').classList.toggle('with-replace', !!replace || !!findR.value);
    findState.open = true;
    if (selText && !selText.includes('\n') && selText.length < 200) findQ.value = selText;
    const target = replace && findQ.value ? findR : findQ;
    target.focus();
    target.select();
    runFind(true);
  }

  function closeFind(focusDoc) {
    if (!findState.open) return;
    $('#find').hidden = true;
    findState.open = false;
    const r = findState.ranges[findState.cur];
    clearFindHighlights();
    if (focusDoc) {
      editor.focus({ preventScroll: true });
      if (r) { getSelection().removeAllRanges(); getSelection().addRange(r); }
    }
    findState.ranges = [];
  }

  function clearFindHighlights() {
    if (!hasHighlights) return;
    CSS.highlights.delete('np-find');
    CSS.highlights.delete('np-find-cur');
  }

  function findRegex(global) {
    const q = findQ.value;
    if (!q) return null;
    let src = $('#find-regex').checked ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if ($('#find-word').checked) src = '(?<![\\p{L}\\p{N}_])(?:' + src + ')(?![\\p{L}\\p{N}_])';
    try {
      return new RegExp(src, (global ? 'g' : '') + ($('#find-case').checked ? '' : 'i') + 'u');
    } catch (e) {
      return false;
    }
  }

  function runFind(resetCursor) {
    if (!findState.open) return;
    const re = findRegex(true);
    findState.ranges = [];
    findState.texts = [];
    const count = $('#find-count');
    if (!re) {
      clearFindHighlights();
      count.textContent = re === false ? _('Bad pattern') : '';
      count.classList.toggle('bad', re === false);
      return;
    }
    count.classList.remove('bad');
    const idx = textIndex();
    let m;
    while ((m = re.exec(idx.text)) && findState.ranges.length < 5000) {
      if (!m[0]) { re.lastIndex++; continue; }
      const r = idx.range(m.index, m.index + m[0].length);
      if (r) { findState.ranges.push(r); findState.texts.push(m[0]); }
    }
    const n = findState.ranges.length;
    if (resetCursor || findState.cur >= n) {
      // start at the first match after the caret
      findState.cur = -1;
      if (n && app.savedRange()) {
        const at = findState.ranges.findIndex((r) => r.compareBoundaryPoints(Range.START_TO_START, app.savedRange()) >= 0);
        findState.cur = at;
      }
      if (findState.cur < 0 && n) findState.cur = 0;
    }
    paintFind();
  }

  let scheduleFind = () => {};

  function paintFind() {
    const n = findState.ranges.length;
    $('#find-count').textContent = findQ.value ? (n ? _('{at} of {total}', { at: findState.cur + 1, total: fmtNum(n) + (n >= 5000 ? '+' : '') }) : _('No results')) : '';
    if (!hasHighlights) return;
    CSS.highlights.set('np-find', new Highlight(...findState.ranges));
    const cur = findState.ranges[findState.cur];
    if (cur) {
      CSS.highlights.set('np-find-cur', new Highlight(cur));
      scrollRangeIntoView(cur);
    } else CSS.highlights.delete('np-find-cur');
  }

  function findStep(dir) {
    if (!findState.open) { openFind(false); return; }
    const n = findState.ranges.length;
    if (!n) return;
    findState.cur = (findState.cur + dir + n) % n;
    paintFind();
    if (!hasHighlights) {
      const r = findState.ranges[findState.cur];
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }
  }

  function replacementFor(text) {
    const rep = findR.value;
    if (!$('#find-regex').checked) return rep;
    const re = findRegex(false);
    return re ? text.replace(re, rep) : rep;
  }

  function replaceOne() {
    const r = findState.ranges[findState.cur];
    if (!r) { runFind(true); return; }
    const text = replacementFor(findState.texts[findState.cur]);
    editor.focus({ preventScroll: true });
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    if (text) document.execCommand('insertText', false, text); else document.execCommand('delete');
    afterEdit();
    runFind(false);
    paintFind();
    findR.focus();
  }

  async function replaceAll() {
    runFind(false);
    const n = findState.ranges.length;
    if (!n) return;
    await saveNow('Before replace all');
    editor.focus({ preventScroll: true });
    for (let i = n - 1; i >= 0; i--) {
      const text = replacementFor(findState.texts[i]);
      getSelection().removeAllRanges();
      getSelection().addRange(findState.ranges[i]);
      if (text) document.execCommand('insertText', false, text); else document.execCommand('delete');
    }
    afterEdit();
    runFind(true);
    findR.focus();
    toast(_n(n, 'Replaced {n} match', 'Replaced {n} matches'));
  }

  function init(a) {
    app = a;
    ({ $, editor, afterEdit, saveNow, selectionInEditor, textIndex, scrollRangeIntoView, hasHighlights, toast, debounce, fmtNum, mod } = a);
    findQ = $('#find-q');
    findR = $('#find-r');
    scheduleFind = debounce(() => runFind(false), 200);
    findQ.addEventListener('input', debounce(() => runFind(true), 120));
    ['find-case', 'find-word', 'find-regex'].forEach((id) => $('#' + id).addEventListener('change', () => runFind(true)));
    findQ.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
    });
    findR.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (mod(e) && e.altKey) replaceAll(); else replaceOne(); }
    });
    findR.addEventListener('focus', () => $('#find').classList.add('with-replace'));
  }

  window.NpFind = { init, openFind, closeFind, findStep, replaceOne, replaceAll, scheduleFind: () => scheduleFind(), isOpen: () => findState.open };
})();
