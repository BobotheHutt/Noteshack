/* Noteshack: qpdf (vendor/qpdf, Apache-2.0) in its own worker, for PDFs
   that are protected (js/protect.js). Two jobs:
   - unlock: { bytes, password } → { plain, owner, marks } or { wrong }
     plain: the file with its protection removed, for the PDF tools to read;
     owner: whether the password given was the owner's (lifts every mark);
     marks: what the author allows, as qpdf reads it.
   - lock: { bytes, marks } → { bytes } the file protected again with those
     marks (no password to open it; an owner password nobody keeps).
   qpdf writes what it finds to the console, bound when it loads: the
   console is wrapped first, so a job can collect what it says. */
'use strict';

let said = null;
for (const k of ['log', 'error', 'warn']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => (said ? said.push(a.join(' ')) : orig(...a));
}
importScripts('../vendor/qpdf/qpdf.js');

let ready = null;
function qpdf() {
  if (!ready) {
    ready = Module({ locateFile: () => new URL('../vendor/qpdf/qpdf.wasm', self.location.href).href });
    ready.catch(() => { ready = null; });
  }
  return ready;
}

// a run of qpdf: its exit code and what it said
async function run(args) {
  const q = await qpdf();
  said = [];
  let code;
  try { code = q.callMain(args); } catch (e) { code = typeof (e && e.status) === 'number' ? e.status : 2; said.push(String((e && e.message) || e)); ready = null; }
  const out = said.join('\n');
  said = null;
  return { q, code, out };
}

const LINES = {
  copy: 'extract for any purpose',
  print: 'print low resolution',
  printHigh: 'print high resolution',
  assemble: 'modify document assembly',
  form: 'modify forms',
  annotate: 'modify annotations',
  modify: 'modify other'
};

async function unlock(bytes, password) {
  const q = await qpdf();
  q.FS.writeFile('/in.pdf', new Uint8Array(bytes));
  const pw = '--password=' + (password || '');
  const show = await run(['--show-encryption', pw, '/in.pdf']);
  if (/invalid password/i.test(show.out)) return { wrong: true };
  if (show.code !== 0 && show.code !== 3) throw new Error(show.out.split('\n').pop() || 'qpdf ' + show.code);
  if (/not encrypted/i.test(show.out)) return { plain: null, owner: true, marks: null };
  const owner = /Supplied password is owner password/i.test(show.out);
  const marks = {};
  for (const [k, line] of Object.entries(LINES)) {
    const m = new RegExp('^' + line + ': (allowed|not allowed)', 'mi').exec(show.out);
    marks[k] = !m || m[1] === 'allowed';
  }
  const dec = await run(['--decrypt', pw, '/in.pdf', '/out.pdf']);
  if (dec.code !== 0 && dec.code !== 3) throw new Error(dec.out.split('\n').pop() || 'qpdf ' + dec.code);
  const plain = dec.q.FS.readFile('/out.pdf');
  dec.q.FS.unlink('/out.pdf');
  dec.q.FS.unlink('/in.pdf');
  return { plain: plain.buffer, owner, marks };
}

async function lock(bytes, marks) {
  const q = await qpdf();
  q.FS.writeFile('/in.pdf', new Uint8Array(bytes));
  const yn = (v) => (v ? 'y' : 'n');
  const key = new Uint8Array(24);
  crypto.getRandomValues(key);
  const ownerPw = Array.from(key, (b) => b.toString(16).padStart(2, '0')).join('');
  const r = await run(['--encrypt', '--user-password=', '--owner-password=' + ownerPw, '--bits=256',
    '--print=' + (marks.print ? (marks.printHigh ? 'full' : 'low') : 'none'),
    '--extract=' + yn(marks.copy), '--assemble=' + yn(marks.assemble), '--form=' + yn(marks.form),
    '--annotate=' + yn(marks.annotate), '--modify-other=' + yn(marks.modify), '--', '/in.pdf', '/out.pdf']);
  if (r.code !== 0 && r.code !== 3) throw new Error(r.out.split('\n').pop() || 'qpdf ' + r.code);
  const out = r.q.FS.readFile('/out.pdf');
  r.q.FS.unlink('/out.pdf');
  r.q.FS.unlink('/in.pdf');
  return { bytes: out.buffer };
}

self.onmessage = async (e) => {
  const { id, op, bytes, password, marks } = e.data;
  try {
    const res = op === 'lock' ? await lock(bytes, marks) : await unlock(bytes, password);
    const transfer = [res.plain, res.bytes].filter(Boolean);
    self.postMessage(Object.assign({ id }, res), transfer);
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
