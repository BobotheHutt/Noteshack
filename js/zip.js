/* Noteshack — minimal ZIP reader/writer, enough for .docx.
   Reading inflates with the browser's DecompressionStream; writing stores
   entries uncompressed (valid for Word, and needs no compressor). */
(function () {
  'use strict';
  const _ = NpI18n.t; // the app's own language (js/i18n.js)

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // A file may unpack to no more than this in all, and each part to no more
  // than the size it declares: a small file made to unpack to gigabytes
  // stops there, before the tab runs out of memory.
  const MAX_MB = 512;
  const tooBig = () => new Error(_('That file unpacks to more than {n} MB, too large to open.', { n: MAX_MB }));
  // a part that unpacks to more than it says: not a file to trust
  const damaged = () => new Error(_('That Word file is damaged and cannot be opened.'));

  // → the part's bytes, unpacked a piece at a time and stopped past `limit` (`over` says why)
  async function inflate(data, limit, over) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read compressed files. Try a current Chrome, Edge, Firefox or Safari.');
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const parts = [];
    let n = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > limit) { reader.cancel().catch(() => {}); throw over(); }
      parts.push(value);
    }
    const out = new Uint8Array(n);
    let at = 0;
    for (const v of parts) { out.set(v, at); at += v.length; }
    return out;
  }

  /** @returns {Promise<{names: string[], bytes(name): Promise<Uint8Array|null>, text(name): Promise<string|null>}>} */
  async function read(buffer) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a valid .docx (zip) file.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const entries = new Map();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const size = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      entries.set(name, { method, size, data: u8.subarray(start, start + compSize) });
      p += 46 + nameLen + extraLen + commentLen;
    }
    let left = MAX_MB * 1024 * 1024; // what the whole file may still unpack to
    async function bytes(name) {
      const e = entries.get(name);
      if (!e) return null;
      let out;
      if (e.method === 0) out = e.data;
      else if (e.method === 8) out = await inflate(e.data, Math.min(e.size, left), e.size <= left ? damaged : tooBig);
      else throw new Error('Unsupported compression in ' + name);
      if (out.length > left) throw tooBig();
      left -= out.length;
      return out;
    }
    return {
      names: Array.from(entries.keys()),
      bytes,
      async text(name) { const b = await bytes(name); return b ? new TextDecoder().decode(b) : null; }
    };
  }

  /** @param {{name: string, data: Uint8Array|string}[]} files */
  function write(files, type) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true);
      lh.setUint16(10, 0, true);
      lh.setUint16(12, DATE, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      parts.push(lh.buffer, name, data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, 0, true);
      ch.setUint16(14, DATE, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(ch.buffer, name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((s, b) => s + b.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: type || 'application/zip' });
  }

  window.NpZip = { read, write, crc32 };
})();
