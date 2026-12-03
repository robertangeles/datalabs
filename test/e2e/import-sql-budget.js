// ddl:import reads the SQL file in a worker thread: the main process stays responsive while a 5 MB file is read, and a file that cannot be read within the budget fails with a clear message (security review M4).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');

const dump = n => { let s = '', i = 0; while (s.length < n) { s += `CREATE TABLE public.t${i} (\n  id integer NOT NULL,\n  name character varying(80),\n  CONSTRAINT t${i}_pkey PRIMARY KEY (id)\n);\nCOPY public.t${i} (id, name) FROM stdin;\n1\tx\n\\.\n`; i++; } return s; };

module.exports = test => {
  test('importsqlbudget1: a 5 MB SQL file is read off the main thread (the main process keeps answering) and gives the same tables', async () => {
    const f = path.join(tmp(), 'big.sql'); fs.writeFileSync(f, dump(5e6));
    const { app, page } = await launch(tmp()); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
    const job = page.evaluate(async () => { const r = await window.api.importDdl({ dialect: 'postgres' }); return { error: r.error, tables: r.model && r.model.e.length, statements: r.statements, schemaTables: r.schema && r.schema.tables.length, read: Array.isArray(r.read) }; }); // (a small summary: the test process must not be busy receiving 12 MB)
    let worst = 0, n = 0; const t0 = Date.now(); let done = false; job.then(() => { done = true; });
    while (!done && Date.now() - t0 < 50000) { const t = Date.now(); await app.evaluate(() => 1); worst = Math.max(worst, Date.now() - t); n++; }
    const r = await job; assert.ok(!r.error, JSON.stringify(r).slice(0, 300)); assert.ok(r.tables > 10000 && r.statements > 20000 && r.schemaTables === r.tables && r.read, JSON.stringify(r));
    assert.ok(n >= 3, `the main process answered ${n} calls while the file was read`); assert.ok(worst < (process.platform === 'win32' ? 1500 : 250), `the longest wait for a simple call during the read was ${worst} ms`);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('importsqlbudget2: a file that cannot be read within the time budget fails with a clear message and the app carries on', async () => {
    const f = path.join(tmp(), 'slow.sql'); fs.writeFileSync(f, dump(3e6));
    const { app, page } = await launch(tmp(), { env: { ER_DDL_BUDGET_MS: '30' } }); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
    const r = await page.evaluate(() => window.api.importDdl({ dialect: 'postgres' })); assert.ok(r.error && /too large or too complex/.test(r.error), JSON.stringify(r).slice(0, 300));
    assert.deepStrictEqual(await page.evaluate(() => window.api.recents()), [], 'still answering');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
