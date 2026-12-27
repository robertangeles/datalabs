const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');
const { markTyped } = require('../../model');

module.exports = test => {
  test('ai compare K-NET-9: conversation uses model names, never database rows', async () => {
    const ud = tmp(), fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await until(page, () => !!document.getElementById('ai-ask'));
      // Replace the driver in this Electron process, not the reverse reader or IPC handler.
      const markers = await app.evaluate(async ({ app }) => {
        const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/main.js');
        const spy = load('./test/fixtures/ai/rowdata').createRowDataDriver();
        globalThis.driverCalls = spy.calls;
        const pg = load('pg');
        pg.Client = class {
          async connect() { this.conn = await spy.connect(); }
          async query(sql) {
            const data = await this.conn.query(sql);
            if (sql.includes('zz_t')) return data;
            if (sql.startsWith('SHOW server_version_num')) return { rows: [{ server_version_num: '160000' }] };
            if (sql.startsWith('SELECT c.oid, c.relname')) return { rows: [{ oid: 1, name: 'zz_t', schema: 'public' }] };
            if (sql.startsWith('SELECT a.attrelid')) return { rows: [
              { oid: 1, attnum: 1, name: 'id', type: 'integer' }, { oid: 1, attnum: 2, name: 'val', type: 'text' }
            ] };
            return { rows: [] };
          }
          async end() { await this.conn.end(); }
        };
        const probe = new pg.Client(); await probe.connect();
        const { rows } = await probe.query('SELECT * FROM zz_t'); await probe.end();
        spy.calls.length = 0;
        return rows.map(r => r.val);
      });
      assert.deepEqual(markers, ['ROW_ZZ_1', 'ROW_ZZ_2', 'ROW_ZZ_3']);
      const calls = () => app.evaluate(() => globalThis.driverCalls.map(c => c.op));
      const { model, error } = await page.evaluate(() => api.reverseDb({ kind: 'postgres', host: 'offline.invalid', user: 'fixture', database: 'fixture' }));
      assert.equal(error, undefined);
      assert.ok((await calls()).includes('query'), 'reverse exercised the driver');
      assert.deepEqual(model.e.map(e => e.n), ['zz_t']);
      assert.deepEqual(model.e[0].a.map(a => a.n), ['id', 'val']);
      const description = 'Orchard planting dates';
      const orchard = { id: 'orchard', n: 'FixtureOrchard', pn: 'FixtureOrchard', x: 0, y: 0, sec: { cls: 'public' },
        d: description, a: [{ id: 'key', n: 'tree_id', t: 'INT', pk: true }] };
      markTyped(orchard);
      const names = await page.evaluate(({ model, orchard }) => {
        const schema = m => physicalSchema(m, null, 'postgres', undefined, true);
        M.e.push(orchard);
        const { rows } = CMP.compareModels(schema(M), schema({ ...model, e: [...model.e, orchard] }), 'postgres');
        const add = rows.find(row => row.b?.ops.some(o => o.op === 'createTable'));
        CMP.setResolution(rows, add.id, 'toCurrent');
        CMP.applyToModel(M, CMP.chosen(rows).current, 'postgres'); commit();
        return M.e.map(e => e.n).sort();
      }, { model, orchard });
      assert.deepEqual(names, ['FixtureOrchard', 'zz_t']);
      await app.evaluate(() => { globalThis.driverCalls.length = 0; });
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Model name').fill('synthetic-model');
      const share = chat.getByLabel('Send table and column descriptions typed in DataLabs');
      let previous, sends = 0;
      for (const [optIn, question, reply] of [[false, 'List the tables.', 'Two tables.'], [false, 'Which columns?', 'Several columns.'],
        [true, 'Explain the model.', 'A model summary.'], [true, 'What are the keys?', 'A key summary.']]) {
        await share.setChecked(optIn);
        fake.script(answer(reply));
        await chat.getByLabel('Question').fill(question);
        // The first turn and the turn that switches descriptions on are checked first; the other two go on one press.
        const card = sends % 2 === 0;
        await button('Send').click();
        if (card) {
          await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
          assert.equal(fake.count, sends, 'the card has not sent');
          await button('Send').click();
        }
        await chat.getByText(reply, { exact: true }).waitFor();
        assert.equal(fake.count, ++sends);
        await button('What was sent').click();
        const preview = await chat.getByLabel('Exact request').textContent();
        const { body: wire, url, rawHeaders } = fake.requests.at(-1);
        assert.doesNotMatch(JSON.stringify([url, rawHeaders]), /ROW_ZZ_/);
        assert.deepEqual(wire, Buffer.from(preview));
        for (const text of [...names, question, ...(previous || [])]) assert.ok(wire.includes(text), text);
        assert.equal(wire.includes(description), optIn);
        assert.equal(wire.includes('ROW_ZZ_'), false, 'row marker sent');
        assert.deepEqual(await calls(), [], 'driver used during chat');
        console.log(`Turn ${sends}: descriptions=${optIn}, ${names.join(', ')}, zero row markers, zero driver calls`);
        previous = [question, reply];
      }
      await button('Collapse').click();
      assert.deepEqual(await calls(), []);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
