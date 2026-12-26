const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare T-6: law-only lineage stays off the approved wire', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const model = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/ai/classified.model')));
    const law = model.e.find(e => e.id === 'xl');
    model.dmrules = [{ id: 'load_source', n: 'Load source', type: 'text' }];
    fs.writeFileSync(dest, JSON.stringify(model));
    const lineageColumn = { id: 'u2_load_batch', n: 'load_batch', t: 'TEXT', lin: { rules: [{ r: 'load_source', v: law.n }] } };
    model.e.find(e => e.id === 'u2').a.push(lineageColumn);
    fs.writeFileSync(source, JSON.stringify(model));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, file => cur === file, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      const readLineage = () => page.evaluate(id => M.e.find(e => e.id === 'u2').a.find(a => a.id === id)?.lin, lineageColumn.id);
      assert.equal(await readLineage(), undefined);

      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check().catch(async error => {
        throw new Error(`Compare could not load the source: ${await page.locator('#cw-err').textContent()}`, { cause: error });
      });
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      assert.deepEqual(await readLineage(), lineageColumn.lin, 'Compare imported the lineage-bearing column');
      const postCompare = await page.evaluate(() => ({
        sec: M.e.find(e => e.id === 'xl').sec,
        unknown: Boolean(M.e.find(e => e.id === 'xl').aiUnknown),
        components: M.dflows[0].cm.map(c => c.ep.e),
        input: M.dflows[0].tr[0].in[0],
        relationship: M.r.find(r => r.id === 'rd')?.p,
        foreignKey: M.e.find(e => e.id === 'pb').a.find(a => a.n === 'id')?.fk?.ref,
      }));
      const lawColumn = law.a.find(a => a.n === 'ZZ_X_COL_5');
      assert.deepEqual(postCompare, {
        sec: { law: ['ZZ_LAW_ZZ'] }, unknown: false, components: [law.id, 'u2'],
        input: { e: law.id, a: lawColumn.id }, relationship: law.id, foreignKey: 'xl_pk',
      }, 'law is the sole classification trigger and indirect references exist in the merged model');

      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('What tables are in the model?');
      await button('Preview').click(); await button('Send').waitFor();
      const preview = await chat.getByLabel('Exact request').textContent();
      assert.equal(fake.count, 0, 'preview must not send');
      fake.script(answer('Catalog received.'));
      await button('Send').click(); await chat.getByText('Catalog received.', { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      const wire = fake.requests[0].body;
      assert.deepEqual(wire, Buffer.from(preview), 'offline provider received the approved bytes');
      const body = wire.toString('utf8');
      const denied = /(?<![\p{L}\p{M}\p{N}_])(?:ZZ_X_LAW|ZZ_X_COL_5|ZZ_X_DFLOW|ZZ_X_TR|xl|xl_pk|xl_name|xl_ZZ_X_COL_5)(?![\p{L}\p{M}\p{N}_])/iu;
      assert.doesNotMatch(body, denied);
      const content = JSON.parse(body).messages.at(-1).content;
      const catalog = JSON.parse(content.match(/<untrusted_data>\n(.*)\n<\/untrusted_data>/)[1]);
      assert.doesNotMatch(JSON.stringify(catalog), denied);
      assert.deepEqual(catalog.e.map(e => [e.n, e.a.map(a => a.n)]), [
        ['ZZ_I_UNCLASSIFIED_1', ['id', 'name', 'ZZ_I_COL_1']],
        ['ZZ_I_UNCLASSIFIED_2', ['id', 'name', 'ZZ_I_COL_2', lineageColumn.n]],
        ['ZZ_I_UNCLASSIFIED_3', ['id', 'name', 'ZZ_I_COL_3']],
        ['ZZ_I_PUBLIC', ['name', 'ZZ_I_COL_4']], // Its id is an inherited FK to the law-only owner.
      ]);
      assert.ok(catalog.e.every(e => !Object.hasOwn(e, 'lin') && e.a.every(a => !Object.hasOwn(a, 'lin') && !Object.hasOwn(a, 'fk'))));
      for (const key of ['r', 'sc', 'flows', 'dflows']) assert.equal(catalog[key]?.length ?? 0, 0, `no excluded references in ${key}`);
      return `T-6/F20: ${wire.length} approved bytes captured after Compare; law-only names and references absent; four included owners retain permitted columns, including three native id/name pairs.`;
    } finally { try { await app?.close(); } finally { await fake.close(); } }
  });
};
