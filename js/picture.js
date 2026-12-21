/* Noteshack — pictures in a document: selecting one (its frame and resize
   handle), its alt text, adding one from a file or a link (large photos
   scaled down), reading the text in one. (js/images.js is about image file formats.)
   NpPicture.init(app) once, from js/app.js. */
(() => {
  'use strict';

  const _ = NpI18n.t;

  // the app's own parts this one uses (js/app.js), given by init
  let $, editor, workspace, exec, afterEdit, selectNode, replaceUndoable, updateCtxBar, restoreSelection, currentRange, promptDialog, toast, escapeHtml, uid, clamp;

  let selectedImage = null;
  // the picture whose text is being read, if one is
  let reading = null;
  let frame = null;

  function selectImage(img) {
    selectedImage = img;
    selectNode(img);
    positionImageFrame();
    frame.hidden = false;
    updateCtxBar();
  }

  function hideImageFrame() {
    if (!selectedImage) return;
    selectedImage = null;
    frame.hidden = true;
    updateCtxBar();
  }

  function positionImageFrame() {
    if (!selectedImage) return;
    if (!editor.contains(selectedImage)) { hideImageFrame(); return; }
    const r = selectedImage.getBoundingClientRect();
    const ws = workspace.getBoundingClientRect();
    frame.style.left = (r.left - ws.left + workspace.scrollLeft) + 'px';
    frame.style.top = (r.top - ws.top + workspace.scrollTop) + 'px';
    frame.style.width = r.width + 'px';
    frame.style.height = r.height + 'px';
  }

  function setImage(img, change) {
    const clone = img.cloneNode(false);
    change(clone);
    const tok = uid();
    clone.setAttribute('data-np-t', tok);
    const next = replaceUndoable(img, clone.outerHTML, 'img[data-np-t="' + tok + '"]');
    if (next) {
      if (next.complete) selectImage(next); else next.addEventListener('load', () => selectImage(next), { once: true });
    } else hideImageFrame();
  }

  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
  }

  // Large photos are scaled down so a document stays light enough to save.
  async function prepareImage(file) {
    // a picture a browser cannot show by itself (TIFF, EMF, WMF): drawn as a PNG first
    if (!/^image\/(png|jpeg|gif|webp|bmp|svg\+xml)$/.test(file.type)) {
      const pic = await NpImages.forWeb(new Uint8Array(await file.arrayBuffer()));
      if (!pic) throw new Error(_('That image could not be read.'));
      file = new File([pic.bytes], file.name, { type: pic.mime });
    }
    if (file.type === 'image/gif' || (file.size < 300 * 1024 && /^image\/(png|jpeg)$/.test(file.type))) return readAsDataURL(file);
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error(_('That image could not be read.')));
        i.src = url;
      });
      const max = 1800;
      const w0 = img.naturalWidth || 800;
      const h0 = img.naturalHeight || 600;
      const scale = Math.min(1, max / Math.max(w0, h0));
      const c = document.createElement('canvas');
      c.width = Math.round(w0 * scale);
      c.height = Math.round(h0 * scale);
      const ctx = c.getContext('2d');
      const png = file.type === 'image/png' || file.type === 'image/svg+xml';
      if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.86);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function insertImageFile(file) {
    try {
      const src = await prepareImage(file);
      const alt = file.name ? file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ') : '';
      exec('insertHTML', '<img src="' + src + '" alt="' + escapeHtml(alt) + '">');
    } catch (e) {
      toast(e.message || _('That image could not be added.'));
    }
  }

  async function editAlt(img) {
    const v = await promptDialog(_('Alt text'), _('Describe the image for screen readers and when it cannot load'), img.getAttribute('alt') || '');
    if (v == null) return;
    setImage(img, (c) => c.setAttribute('alt', v));
  }

  // Read text: the picture's text goes in as paragraphs after the line
  // the picture is on (in its list item or table cell, if it is in one),
  // in one step Undo takes back. The empty paragraph first keeps the line
  // with the picture as it was: Chrome and Safari otherwise join the first
  // paragraph of the text onto it.
  async function readText(img) {
    if (reading) return;
    reading = img;
    updateCtxBar();
    try {
      const paras = await NpPdf.readPicture(img, editor.lang);
      if (!editor.contains(img)) return;
      if (!paras.length) { toast(_('No text was found in this picture.')); return; }
      const line = img.parentNode.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,pre,blockquote,div');
      const r = document.createRange();
      if (line && line !== editor && editor.contains(line)) { r.selectNodeContents(line); r.collapse(false); } else { r.setStartAfter(img); r.collapse(true); }
      hideImageFrame();
      editor.focus({ preventScroll: true });
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.execCommand('insertHTML', false, '<p><br></p>' + paras.map((t) => '<p>' + escapeHtml(t) + '</p>').join(''));
      afterEdit();
    } catch (e) {
      toast(e.message || _('The text could not be read.'));
    } finally {
      reading = null;
      updateCtxBar();
    }
  }

  async function imageUrlDialog() {
    restoreSelection();
    const range = currentRange();
    const v = await promptDialog(_('Image from a link'), _('Image address (https://…)'), '', { placeholder: 'https://example.com/picture.jpg', ok: _('Insert') });
    if (!v) return;
    if (!/^https?:\/\//i.test(v.trim())) { toast(_('Use an address starting with https://')); return; }
    editor.focus();
    if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
    exec('insertHTML', '<img src="' + escapeHtml(v.trim()) + '" alt="">');
  }

  function init(a) {
    ({ $, editor, workspace, exec, afterEdit, selectNode, replaceUndoable, updateCtxBar, restoreSelection, currentRange, promptDialog, toast, escapeHtml, uid, clamp } = a);
    frame = $('#img-frame');
    window.addEventListener('resize', () => { positionImageFrame(); });
    $('#img-handle').addEventListener('pointerdown', (e) => {
      if (!selectedImage) return;
      e.preventDefault();
      const img = selectedImage;
      const start = img.getBoundingClientRect();
      const ratio = start.height / start.width;
      const x0 = e.clientX;
      const handle = e.currentTarget;
      handle.setPointerCapture(e.pointerId);
      let w = start.width;
      const move = (ev) => {
        w = Math.max(24, start.width + (ev.clientX - x0));
        frame.style.width = w + 'px';
        frame.style.height = w * ratio + 'px';
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        const er = editor.getBoundingClientRect();
        const scale = er.width / editor.offsetWidth || 1;
        const cs = getComputedStyle(editor);
        const contentW = (editor.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) * scale;
        const pct = clamp(Math.round((w / contentW) * 100), 5, 100);
        setImage(img, (c) => { c.style.width = pct + '%'; });
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    $('#file-image').addEventListener('change', (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) insertImageFile(f);
    });

    workspace.addEventListener('scroll', () => { if (selectedImage) positionImageFrame(); }, { passive: true });
  }

  window.NpPicture = { init, selectImage, hideImageFrame, positionImageFrame, setImage, insertImageFile, editAlt, imageUrlDialog, readText, reading: () => reading, selected: () => selectedImage };
})();
