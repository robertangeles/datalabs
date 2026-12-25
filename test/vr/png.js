'use strict';
// Dependency-free PNG read/compare/diff (8-bit RGB/RGBA, non-interlaced: what Chromium screenshots are).
const zlib = require('node:zlib');

// Strict structural check (signature, chunk CRCs, IEND, pixel data length). Throws on anything else.
function inspect(buf) {
  const bad = why => { throw new Error(`invalid PNG: ${why}`); };
  if (buf.length < 8 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') bad('no signature');
  let o = 8, w, h, bpp, end = false; const idat = [];
  while (!end) {
    if (o + 12 > buf.length) bad('truncated');
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8);
    if (o + 12 + len > buf.length) bad('truncated');
    if (zlib.crc32(buf.subarray(o + 4, o + 8 + len)) !== buf.readUInt32BE(o + 8 + len)) bad('chunk CRC');
    const d = buf.subarray(o + 8, o + 8 + len);
    if ((o === 8) !== (type === 'IHDR')) bad('IHDR must be first and only once');
    if (type === 'IHDR') {
      if (len !== 13 || d[8] !== 8 || ![2, 6].includes(d[9]) || d[10] || d[11] || d[12]) bad('unsupported header');
      w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = d[9] === 6 ? 4 : 3;
      if (!w || !h || w * h > 1e8) bad('dimensions');
    } else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') end = true;
    o += len + 12;
  }
  if (o !== buf.length) bad('data after IEND');
  const stride = w * bpp + 1;
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: stride * h }); } catch { bad('pixel data'); }
  if (raw.length !== stride * h) bad('pixel data length');
  for (let y = 0; y < h; y++) if (raw[y * stride] > 4) bad('filter byte');
  return { w, h };
}

function decode(buf) {
  let o = 8, w, h, bpp; const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4);
      if (d[8] !== 8 || ![2, 6].includes(d[9]) || d[12]) throw new Error('unsupported PNG');
      bpp = d[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(d);
    o += len + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(w * h * 4, 255);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      if (f === 1) line[i] += a; else if (f === 2) line[i] += b; else if (f === 3) line[i] += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); line[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    for (let x = 0; x < w; x++) line.copy(px, (y * w + x) * 4, x * bpp, x * bpp + bpp);
    prev = line;
  }
  return { w, h, px };
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
  let c = 0xffffffff; for (const v of body) c = crcTable[(c ^ v) & 255] ^ (c >>> 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}
function encode({ w, h, px }) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Exact comparison: any changed channel counts. diff = dimmed baseline with changed pixels in red.
function compare(baseBuf, nowBuf) {
  const a = decode(baseBuf), b = decode(nowBuf);
  if (a.w !== b.w || a.h !== b.h) return { pixels: -1, size: `${a.w}x${a.h} -> ${b.w}x${b.h}` };
  let pixels = 0; const d = Buffer.alloc(a.px.length, 255);
  for (let i = 0; i < a.px.length; i += 4) {
    if (a.px.readUInt32BE(i) !== b.px.readUInt32BE(i)) { pixels++; d[i] = 255; d[i + 1] = 0; d[i + 2] = 0; }
    else for (let k = 0; k < 3; k++) d[i + k] = 200 + (a.px[i + k] >> 3);
  }
  return { pixels, ...(pixels && { diff: encode({ w: a.w, h: a.h, px: d }) }) };
}
module.exports = { inspect, decode, encode, compare };
