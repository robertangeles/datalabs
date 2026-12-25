'use strict';
// node dirdiff.js <capturesA> <capturesB> [diffOut] : pixel count and bounding box of every differing shot.
const fs = require('node:fs'), path = require('node:path');
const { decode, compare } = require('./png');
const [a, b, out] = process.argv.slice(2);
let n = 0, bad = 0;
for (const size of fs.readdirSync(a)) for (const f of fs.readdirSync(path.join(a, size)).filter(f => /^\d.*\.png$/.test(f))) {
  n++;
  const r = compare(fs.readFileSync(path.join(a, size, f)), fs.readFileSync(path.join(b, size, f)));
  if (!r.pixels) continue;
  bad++;
  let box = null;
  if (r.diff) {
    const d = decode(r.diff); box = [d.w, d.h, 0, 0];
    for (let i = 0; i < d.px.length; i += 4) if (d.px[i] === 255 && !d.px[i + 1]) {
      const x = (i / 4) % d.w, y = Math.floor(i / 4 / d.w);
      box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    }
    if (out) { fs.mkdirSync(path.join(out, size), { recursive: true }); fs.writeFileSync(path.join(out, size, f), r.diff); }
  }
  console.log(size, f, r.pixels, JSON.stringify(box), r.size ?? '');
}
console.log(`${n} compared, ${bad} differ`);
process.exitCode = bad ? 1 : 0;
