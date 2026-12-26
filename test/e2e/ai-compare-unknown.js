const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai Compare T-2: unknown fields stay out of preview and provider bytes', async () => {
    const ud = tmp(), dest = path.join(ud, 'dest.erm'), source = path.join(ud, 'source.erm');
    const markers = ['Root', 'Entity', 'Attribute', 'Relationship'].map(level => `ZZ_Compare${level}_ZZ`);
    const table = 'FixtureOrchard', column = 'orchard_key', rel = 'harbor_dock';
    const entity = (id, n, key) => ({ id, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: key, n: key, t: 'INT', pk: true }] });
    const base = {
      name: 'Compare unknown field fixture', target: 'postgres', zz_new: markers[0],
      e: [entity('harbor', 'FixtureHarbor', 'harbor_key'), entity('dock', 'FixtureDock', 'dock_key')],
      r: [{ id: rel, p: 'harbor', c: 'dock', ident: false, card: '1:N', opt: false, zz_new: markers[3] }],
    };
    const orchard = entity('orchard', table, column);
    orchard.zz_new = markers[1]; orchard.a[0].zz_new = markers[2];
    // Compare copies the new entity and its attribute; the root and relationship already exist in the destination.
    fs.writeFileSync(dest, JSON.stringify(base));
    fs.writeFileSync(source, JSON.stringify({ ...base, e: [...base.e, orchard] }));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      const command = id => page.evaluate(i => CMDS[i](), id);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await command('open'); await until(page, f => cur === f, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      assert.equal(await page.evaluate(n => M.e.some(e => e.n === n), table), false, 'table is not in the destination before Compare');

      await command('compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });

      const input = await page.evaluate(([table, column, rel]) => {
        const model = aiView(M), e = model.e.find(e => e.n === table);
        return { error: validate(model), markers: [model.zz_new, e?.zz_new, e?.a.find(a => a.n === column)?.zz_new, model.r.find(r => r.id === rel)?.zz_new] };
      }, [table, column, rel]);
      assert.deepEqual(input, { error: null, markers }, 'all four zz_new values survive in the validated post-Compare Assistant model input');
      console.log(`T-2 pre-filter: root, copied entity, copied attribute and relationship retained ${markers.join(', ')}.`);

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('List the tables in this model.');
      await button('Preview').click(); await button('Send').waitFor();
      const preview = await chat.getByLabel('Exact request').textContent();
      const check = (bytes, label) => {
        assert.deepEqual(['zz_new', ...markers].filter(marker => bytes.includes(marker)), [], `${label} contains unknown keys or values`);
        assert.ok(bytes.includes(table), `${label} contains the permitted table added by Compare`);
      };
      check(preview, 'preview');
      assert.equal(fake.connections.length, 0, 'preview opens no provider connection');
      const reply = 'Synthetic model summary.';
      fake.script(answer(reply));
      await button('Send').click(); await chat.getByText(reply, { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      const wire = fake.requests[0].body;
      check(wire, 'provider body');
      assert.deepEqual(wire, Buffer.from(preview));
      console.log(`T-2 preview and provider: all four markers and zz_new absent; ${table} present; ${wire.length} exact matching bytes in one request.`);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
