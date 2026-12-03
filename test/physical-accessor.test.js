// run: node test/physical-accessor.test.js — the physical-model accessor (ddl.js physicalSchema / physicalModel) returns byte for byte what the direct derivation returned
// before it existed (goldens in test/golden/physical-accessor.json were produced from the pre-accessor code with --write), and no reader bypasses it. The file holds hashes of OUR output.
// node test/physical-accessor.test.js --write  regenerates the goldens from the ENGINE functions only (toSchema, DN.apply, physicalView): only do that deliberately.
const assert = require('assert'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const m = require('../model.js'), d = require('../ddl.js'), DN = require('../denormalize.js');
const GOLD = path.join(__dirname, 'golden', 'physical-accessor.json'), WRITE = process.argv.includes('--write');
// uid() ids (junction tables and columns the derivation creates) differ on every call: each is renamed by order of first appearance, so equal structure stays equal and nothing else is lost
const canon = x => { if (typeof x === 'string') return x; let s = JSON.stringify(x); const ids = new Set(), walk = o => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (/^(key|id|fk|rel)$/.test(k) && typeof v === 'string' && /^[a-z0-9]{7,9}$/.test(v)) ids.add(v); else walk(v); } }; walk(x); [...ids].forEach((id, i) => { s = s.split(id).join('~' + i + '~'); }); return s; };
const hash = x => crypto.createHash('sha256').update(canon(x)).digest('hex');

const { seeded } = require('./physical-corpus');
// the derivations as they were before the accessor: the engine entry points, called directly
const viewOf = c => (c.p ? m.physicalView(c.M, c.p) : c.M);
const oldSchema = (c, t) => d.toSchema(viewOf(c), t), oldSql = (c, t) => d.sql(viewOf(c), t), oldModel = c => DN.apply(viewOf(c));
const keyOf = (c, t) => c.name + ' | ' + t;

const cases = seeded();
if (WRITE) {
  const g = {}; for (const c of cases) { for (const t of d.DIALECTS) g[keyOf(c, t)] = { schema: hash(oldSchema(c, t)), sql: hash(oldSql(c, t)) }; g[c.name + ' | model'] = { model: hash(oldModel(c)) }; }
  fs.writeFileSync(GOLD, JSON.stringify(g, null, 1) + '\n'); console.log('wrote ' + Object.keys(g).length + ' goldens'); process.exit(0);
}
const gold = JSON.parse(fs.readFileSync(GOLD, 'utf8'));
assert.ok(cases.length >= 20 && Object.keys(gold).length === cases.length * (d.DIALECTS.length + 1), 'every case and platform has a golden');
for (const c of cases) {
  const before = JSON.stringify(c.M);
  for (const t of d.DIALECTS) {
    const S = d.physicalSchema(c.M, c.p, t), k = keyOf(c, t);
    assert.strictEqual(hash(S), gold[k].schema, k + ': the schema equals the golden');
    assert.strictEqual(hash(d.emit(S, t)), gold[k].sql, k + ': the script equals the golden');
    assert.strictEqual(canon(S), canon(oldSchema(c, t)), k + ': and the direct derivation');
    if (!c.p) { assert.strictEqual(d.sql(c.M, t), oldSql(c, t), k + ': sql() reads the accessor'); assert.strictEqual(hash(d.sql(c.M, t)), gold[k].sql); }
  }
  assert.strictEqual(hash(d.physicalModel(c.M, c.p)), gold[c.name + ' | model'].model, c.name + ': the physical model as the mappings leave it'); // {M, skipped, refused}, as DN.apply returns
  assert.strictEqual(JSON.stringify(c.M), before, c.name + ': a read never changes the model');
}
// the same goldens, read from an INDEPENDENT copy of every physical model (ddl.js materialize): the script is the pre-accessor script, byte for byte (test/physical-owned.test.js has the readers)
for (const c of cases) {
  const O = JSON.parse(JSON.stringify(c.M)); d.materialize(O, c.p);
  for (const t of d.DIALECTS) assert.strictEqual(hash(d.emit(d.physicalSchema(O, c.p, t), t)), gold[keyOf(c, t)].sql, keyOf(c, t) + ': an independent copy writes the golden script');
}
{ const c = cases.find(x => x.name === 'sample'); assert.strictEqual(d.physicalSchema(c.M).tables.length, d.toSchema(c.M).tables.length, 'p defaults to the active model'); assert.strictEqual(d.physicalModel(c.M).M, c.M, 'no mappings: the model itself');
  assert.throws(() => d.physicalSchema(c.M, 'nope'), /no physical model/, 'an unknown physical model is an error, not the active one'); }

// ---- no reader bypasses the accessor: the derivation entry points are named only where they live (ddl.js: the engine behind the accessor; denormalize.js; model.js: physicalView)
const root = path.join(__dirname, '..'), skip = new Set(['node_modules', 'dist', 'build', 'test', 'test.js', 'docs', '.git']);
const files = fs.readdirSync(root).filter(f => f.endsWith('.js') && !skip.has(f)), found = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  const bans = [['toSchema', /\btoSchema\b/, ['ddl.js']], ['DN.apply / applyTo / applyReport', /\b(DN|DNZ)\.apply(To|Report)?\b/, ['ddl.js', 'denormalize.js']]];
  for (const [what, rx, ok] of bans) if (!ok.includes(f) && rx.test(src)) found.push(f + ': ' + what);
}
assert.deepStrictEqual(found, [], 'readers go through ddl.js physicalSchema / physicalModel');
console.log('physical accessor ok: ' + cases.length + ' cases x ' + d.DIALECTS.length + ' platforms');
