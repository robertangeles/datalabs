// Export Image helpers (pure): the picture size for each Size choice, and a Windows bitmap encoder. GIF comes from report.js (RP.encodeGif); PNG and JPEG from the canvas.
const IMG = (() => {
  // rect {w, h}: what is drawn, in diagram units. mode: 'zoom' (the current zoom factor z), 'actual' (1:1), 'fit' (fit into the window {W, H}), 'custom' ({w, h} pixels; aspect: keep the proportions, the width leads).
  // -> {w, h} whole pixels, at least 1.
  function size(rect, mode, o = {}) {
    const one = v => Math.max(1, Math.round(v)), w = Math.max(1, rect.w), h = Math.max(1, rect.h);
    if (mode === 'custom') { const cw = Number(o.w), ch = Number(o.h); if (!(cw >= 1 && ch >= 1)) throw new Error('Width and Height must be positive numbers.'); return o.aspect ? { w: one(cw), h: one(cw * h / w) } : { w: one(cw), h: one(ch) }; }
    const s = mode === 'zoom' ? Number(o.z) || 1 : mode === 'fit' ? Math.min(o.W / w, o.H / h) : 1;
    return { w: one(w * s), h: one(h * s) };
  }
  // RGBA pixels (canvas ImageData, top row first) -> a 24-bit BMP file, composited on white.
  function encodeBmp(w, h, rgba) {
    if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && rgba.length >= w * h * 4)) throw new Error('A bitmap needs a picture of at least 1 pixel each way.');
    const row = (w * 3 + 3) & ~3, n = row * h, total = 54 + n;
    if (total > 0x7fffffff) throw new Error('The picture is too large for a bitmap file.');
    const out = new Uint8Array(total), v = new DataView(out.buffer);
    out[0] = 0x42; out[1] = 0x4d; v.setUint32(2, total, true); v.setUint32(10, 54, true); v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, n, true); v.setInt32(38, 2835, true); v.setInt32(42, 2835, true);
    for (let y = 0; y < h; y++) {
      let o = 54 + (h - 1 - y) * row; // bottom row first
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, a = rgba[i + 3] / 255; out[o++] = Math.round(rgba[i + 2] * a + 255 * (1 - a)); out[o++] = Math.round(rgba[i + 1] * a + 255 * (1 - a)); out[o++] = Math.round(rgba[i] * a + 255 * (1 - a)); }
    }
    return out;
  }
  return { size, encodeBmp };
})();
if (typeof module !== 'undefined') module.exports = IMG;
