const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createAiAdmission } = require('../ai-admission.js');
const { createAiSessions } = require('../ai-sessions.js');
const { REGISTER } = require('../ai-payload.js');
const { descMark, validate } = require('../model.js');
const { offThread } = require('../offthread.js');

const marker = /SQLIMPORT_[A-Z_]+_END/g;
function placements(value, kind = 'M', path = 'M', cls) {
  const hits = text => (text.match(marker) || []).map(tag => `${tag}: ${path} (${cls ?? 'unregistered'})`);
  if (typeof value === 'string') return hits(value);
  if (Array.isArray(value)) return value.flatMap((item, i) => placements(item, kind.replace(/\[\]$/, ''), `${path}[${i}]`, cls));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const field = kind === '*' ? { shape: '*', cls } : REGISTER[kind]?.[key];
    return placements(item, field?.shape ?? '', `${path}.${key}`, field?.cls)
      .concat(placements(key, '', `${path}.${key} (key)`, field?.cls));
  });
}

const fixtures = {
  postgres: {
    sql: `-- SQLIMPORT_SOURCE_COMMENT_END
CREATE TABLE products (id integer PRIMARY KEY, status text DEFAULT 'SQLIMPORT_DEFAULT_END',
  CHECK (status <> 'SQLIMPORT_CHECK_END'));
CREATE TABLE stock (product_id integer REFERENCES products (id));
COMMENT ON TABLE products IS 'SQLIMPORT_TABLE_END';
COMMENT ON COLUMN products.status IS 'SQLIMPORT_COLUMN_END';
CREATE VIEW current_stock AS SELECT product_id FROM stock WHERE 'SQLIMPORT_VIEW_END' <> '';
CREATE FUNCTION stock_label() RETURNS text LANGUAGE SQL AS 'SELECT ''SQLIMPORT_ROUTINE_END''';`,
    retained: {
      DEFAULT: 'M.e[0].a[1].def (C)', CHECK: 'M.e[0].ck[0].x (C)', TABLE: 'M.e[0].d (I)',
      COLUMN: 'M.e[0].a[1].d (I)', VIEW: 'M.views[0].sql (C)', ROUTINE: 'M.procs[0].sql (C)',
    },
    discarded: ['SQLIMPORT_SOURCE_COMMENT_END'],
  },
  databricks: {
    sql: `CREATE SCHEMA sales COMMENT 'SQLIMPORT_SCHEMA_END';
CREATE TABLE sales.products (id BIGINT PRIMARY KEY, status STRING COMMENT 'SQLIMPORT_INLINE_COLUMN_END')
  COMMENT 'SQLIMPORT_INLINE_TABLE_END';
ALTER SCHEMA sales SET TAGS ('annotation' = 'SQLIMPORT_SCHEMA_TAG_END');
ALTER TABLE sales.products SET TAGS ('annotation' = 'SQLIMPORT_TABLE_TAG_END');
ALTER TABLE sales.products ALTER COLUMN status SET TAGS ('annotation' = 'SQLIMPORT_COLUMN_TAG_END');
CREATE VIEW sales.stock_metric WITH METRICS LANGUAGE YAML AS $$
  version: 1.1
  source: sales.products
  comment: SQLIMPORT_METRIC_END
$$;`,
    retained: {
      SCHEMA: 'M.schemas[0].d (I)', INLINE_TABLE: 'M.e[0].d (I)', INLINE_COLUMN: 'M.e[0].a[1].d (I)',
      SCHEMA_TAG: 'M.schemas[0].tags.annotation (I)', TABLE_TAG: 'M.e[0].tags.annotation (I)',
      COLUMN_TAG: 'M.e[0].a[1].tags.annotation (I)', METRIC: 'M.metrics[0].yaml (C)',
    },
    discarded: [],
  },
};

for (const [dialect, { sql, retained, discarded }] of Object.entries(fixtures)) {
  test(`DR-9 / T-9b and T-9a: ${dialect} SQL import keeps source text out of Assistant preview`, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'datalabs-ai-ddl-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, 'inventory.sql');
    await writeFile(file, sql);
    const { model, error, warnings } = await offThread('ddlworker.js', { file, dialect, budgetMs: 5000 }, { ms: 10000, mb: 128 });
    assert.equal(error, undefined);
    assert.deepEqual(warnings, []);
    assert.equal(validate(model), null);
    const expected = Object.entries(retained).map(([tag, field]) => `SQLIMPORT_${tag}_END: ${field}`).sort();
    assert.deepEqual(sql.match(marker).sort(), [...expected.map(hit => hit.split(':')[0]), ...discarded].sort(), 'every source marker is inventoried');
    assert.deepEqual(placements(model).sort(), expected, 'every retained occurrence is at its registered I or C path');
    t.diagnostic(expected.join('; '));

    let sends = 0;
    const admission = createAiAdmission({ send: async () => { sends++; throw new Error('Preview must stay offline'); } });
    const { preview } = createAiSessions({ admission });
    const request = { model, provider: 'openai', modelName: 'synthetic-model', mode: 'ask', question: 'Summarize the catalog.' };
    const off = await preview('doc', { ...request, descriptions: false });
    const on = await preview('doc', { ...request, descriptions: true });
    for (const result of [off, on]) {
      assert.ok(result.previewId, result.error);
      assert.doesNotMatch(JSON.stringify(result), marker);
    }
    assert.equal(on.body, off.body, 'description opt-in does not change the imported preview bytes');
    assert.deepEqual(on.descriptions, { sent: 0, notTyped: 2, omitted: [] });
    const user = JSON.parse(on.body).messages.find(message => message.role === 'user').content;
    assert.doesNotMatch(user, marker);
    const data = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
    const [product] = data.e;
    assert.equal(product.n, 'products');
    assert.equal(product.id, 'E1');
    assert.deepEqual(product.a.map(({ n, id, pk }) => [n, id, pk]), [['id', 'E1.1', true], ['status', 'E1.2', false]]);
    if (dialect === 'postgres') {
      assert.equal(data.views[0].n, 'current_stock');
      assert.equal(data.e[1].n, 'stock');
      assert.equal(data.e[1].a[0].fk.ref, 'E1.1');
      assert.deepEqual(data.r.map(({ p, c }) => [p, c]), [['E1', 'E2']]);
    } else assert.equal(data.schemas[0].n, 'sales');

    const d = 'Locally typed inventory description.';
    Object.assign(model.e[0], { d, dtyp: descMark(d) });
    const control = await preview('doc', { ...request, descriptions: true });
    assert.equal(control.descriptions?.sent, 1, control.error);
    assert.ok(control.body.includes(d), 'description opt-in is active for locally typed text');
    assert.doesNotMatch(JSON.stringify(control), marker);
    assert.equal(sends, 0);
    t.diagnostic('Closed import gate: share off/on bodies identical; structure retained, typed control shared, zero sends.');
  });
}
