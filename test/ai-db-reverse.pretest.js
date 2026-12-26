const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { Socket } = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createAiAdmission } = require('../ai-admission.js');
const { REGISTER } = require('../ai-payload.js');
const { createAiSessions } = require('../ai-sessions.js');
const { descMark, validate } = require('../model.js');
const { assertReadOnlySql } = require('./fixtures.js');

const marker = /DBREVERSE_[A-Z_]+_END/g;
const rows = [
  [/HAS_PERMS_BY_NAME/, [{ v: 1, ver: '16.0.1000' }]],
  [/FROM sys.tables t/, [{ oid: 1, name: 'products', comment: 'DBREVERSE_TABLE_END' }, { oid: 2, name: 'stock' }]],
  [/FROM sys.columns c/, [
    { oid: 1, name: 'id', tname: 'int', nullable: false },
    { oid: 1, name: 'status', tname: 'varchar', len: 40, nullable: true, comment: 'DBREVERSE_COLUMN_END', def: "('DBREVERSE_DEFAULT_END')" },
    { oid: 2, name: 'product_id', tname: 'int', nullable: false },
  ]],
  [/FROM sys.indexes i/, [{ oid: 1, iid: 1, name: 'pk_products', kind: 1, pk: true, col: 'id' }]],
  [/FROM sys.foreign_keys f/, [{ fid: 1, oid: 2, col: 'product_id', refoid: 1, refcol: 'id', d: 'NO_ACTION', u: 'NO_ACTION' }]],
  [/FROM sys.check_constraints/, [{ oid: 1, name: 'ck_status', body: "([status]<>'DBREVERSE_CHECK_END')" }]],
  [/FROM sys.triggers/, []],
  [/JOIN sys.data_spaces/, []],
  [/SELECT 'routine'/, []],
  [/FROM sys.views/, [{ name: 'current_stock', body: "-- DBREVERSE_VIEW_HEADER_END\nCREATE VIEW dbo.current_stock AS SELECT product_id FROM stock WHERE 'DBREVERSE_VIEW_BODY_END' <> ''" }]],
];

function placements(value, path = 'M', kind = 'M', cls) {
  if (typeof value === 'string') return (value.match(marker) || []).map(tag => `${tag}: ${path} (${cls ?? 'unregistered'})`);
  if (Array.isArray(value)) return value.flatMap((item, i) => placements(item, `${path}[${i}]`, kind.replace(/\[\]$/, ''), cls));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const field = kind === '*' ? { shape: '*', cls } : REGISTER[kind]?.[key];
    return placements(key, `${path}.${key} (key)`, '', field?.cls)
      .concat(placements(item, `${path}.${key}`, field?.shape ?? '', field?.cls));
  });
}

function replaceModule(t, name, exports) {
  const id = require.resolve(name);
  const original = require.cache[id];
  require.cache[id] = { id, filename: id, loaded: true, exports };
  t.after(() => { if (original) require.cache[id] = original; else delete require.cache[id]; });
}

// Load the real IPC registration and handler; only the window and the catalog driver's I/O are fake.
async function reverse(t) {
  const userData = mkdtempSync(join(tmpdir(), 'datalabs-ai-reverse-'));
  t.after(() => rmSync(userData, { recursive: true, force: true }));
  const handlers = new Map();
  const noop = () => {};
  const sender = { mainFrame: {}, on: noop, setWindowOpenHandler: noop,
    session: { setPermissionRequestHandler: noop, setPermissionCheckHandler: noop } };
  let ready;
  replaceModule(t, 'electron', {
    app: { isPackaged: true, commandLine: { appendSwitch: noop }, setPath: noop, getPath: () => userData,
      on: noop, whenReady: () => ({ then: fn => { ready = Promise.resolve().then(fn); } }) },
    BrowserWindow: class { webContents = sender; on() {} loadFile() {} maximize() {} isDestroyed() { return false; } },
    Menu: { setApplicationMenu: noop }, ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1024, height: 768 } }) },
  });

  let connects = 0, closes = 0, queries = 0;
  replaceModule(t, 'tedious', {
    TYPES: { NVarChar: 'nvarchar' },
    Request: class { constructor(sql, done) { this.sql = sql; this.done = done; } addParameter() {} on(_event, row) { this.row = row; } },
    Connection: class {
      on() {} connect(done) { connects++; done(); } close() { closes++; }
      execSql(req) {
        assertReadOnlySql(req.sql);
        const [query, result] = rows[queries++];
        assert.match(req.sql, query);
        for (const row of result) req.row(Object.entries(row).map(([colName, value]) => ({ metadata: { colName }, value })));
        req.done(null);
      }
    },
  });
  require('../main.js');
  await ready;
  const result = await handlers.get('db:reverse')({ sender, senderFrame: sender.mainFrame }, {
    kind: 'sqlserver', host: 'catalog.invalid', database: 'inventory', user: 'fixture', password: 'synthetic-placeholder', ssl: true,
  });
  assert.equal(result.error, undefined, result.error);
  assert.deepEqual({ connects, closes, queries }, { connects: 1, closes: 1, queries: rows.length });
  t.diagnostic(`db:reverse: one fake connection opened and closed; ${queries} synthetic catalog queries.`);
  return result;
}

test('DR-9 / T-9b: DB reverse-import text stays out of offline Assistant preview', async t => {
  const noNetwork = () => assert.fail('Unexpected real network connection');
  const socket = t.mock.method(Socket.prototype, 'connect', noNetwork);
  const fetch = t.mock.method(globalThis, 'fetch', noNetwork);
  const { model, schema } = await reverse(t);
  assert.equal(validate(model), null);
  const kept = [
    'DBREVERSE_COLUMN_END: M.e[0].a[1].d (I)',
    'DBREVERSE_DEFAULT_END: M.e[0].a[1].def (C)',
    'DBREVERSE_TABLE_END: M.e[0].d (I)',
    'DBREVERSE_VIEW_BODY_END: M.views[0].sql (C)',
  ];
  const discarded = ['DBREVERSE_CHECK_END', 'DBREVERSE_VIEW_HEADER_END'];
  assert.deepEqual(JSON.stringify(rows.map(([, result]) => result)).match(marker).sort(),
    [...kept.map(hit => hit.split(':')[0]), ...discarded].sort(), 'every source marker is inventoried once');
  assert.deepEqual(placements(model).sort(), kept, 'retained markers occur only at the expected I/C paths');
  assert.match(schema.tables[0].unread[0].text, /DBREVERSE_CHECK_END/, 'CHECK text stays in neutral schema, not the model');
  assert.doesNotMatch(JSON.stringify(schema), /DBREVERSE_VIEW_HEADER_END/, 'view header is stripped by the reader');
  for (const status of [...kept, ...discarded.map(tag => `${tag}: discarded from model`)]) t.diagnostic(status);

  const send = t.mock.fn(() => assert.fail('Preview must not call the provider'));
  const { preview } = createAiSessions({ admission: createAiAdmission({ send }) });
  const request = { model, provider: 'openai', modelName: 'synthetic-model', mode: 'ask', question: 'Summarize the catalog.' };
  const off = await preview('doc', { ...request, descriptions: false });
  const on = await preview('doc', { ...request, descriptions: true });
  for (const result of [off, on]) {
    assert.ok(result.previewId, result.error);
    assert.doesNotMatch(result.body, marker);
    assert.doesNotMatch(JSON.stringify(result), marker);
  }
  assert.equal(on.body, off.body);
  assert.deepEqual(on.descriptions, { sent: 0, notTyped: 2, omitted: [] });
  const user = JSON.parse(on.body).messages.find(message => message.role === 'user').content;
  const data = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
  assert.deepEqual(data.e.map(({ id, n, a }) => [id, n, a.map(col => [col.n, col.pk])]),
    [['E1', 'products', [['id', true], ['status', false]]], ['E2', 'stock', [['product_id', false]]]]);
  assert.equal(data.e[1].a[0].fk.ref, 'E1.1');
  assert.deepEqual(data.r.map(({ p, c }) => [p, c]), [['E1', 'E2']]);
  assert.deepEqual(data.views.map(({ n }) => n), ['current_stock']);
  t.diagnostic(`Descriptions off/on: ${Buffer.byteLength(on.body)} identical preview bytes; all markers absent; tables, columns, PK, FK and view retained.`);

  const d = 'Locally typed inventory description.';
  Object.assign(model.e[1], { d, dtyp: descMark(d) });
  const controlOff = await preview('doc', { ...request, descriptions: false });
  const controlOn = await preview('doc', { ...request, descriptions: true });
  assert.equal(controlOff.body, off.body);
  assert.equal(controlOn.descriptions?.sent, 1, controlOn.error);
  assert.ok(controlOn.body.includes(d));
  assert.doesNotMatch(controlOn.body, marker);
  assert.deepEqual([send.mock.callCount(), socket.mock.callCount(), fetch.mock.callCount()], [0, 0, 0]);
  t.diagnostic('Typed control shared only with descriptions on; zero provider, socket or fetch calls.');
});
