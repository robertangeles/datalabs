const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai Compare T-2: unknown fields stay out of preview and provider bytes; T-1: exact default context replaces stale structure', async () => {
    const ud = tmp(), dest = path.join(ud, 'dest.erm'), source = path.join(ud, 'source.erm');
    const markers = ['Root', 'Entity', 'Attribute', 'Relationship'].map(level => `ZZ_Compare${level}_ZZ`);
    const table = 'ZZ_Orchard_ZZ', column = 'ZZ_OrchardKey_ZZ', rel = 'harbor_dock';
    const retired = 'ZZ_Retired_ZZ', held = 'ZZ_Restricted_ZZ';
    const modelName = 'ZZ_Model_ZZ', privateText = 'ZZ_Description_ZZ', privateCode = 'ZZ_Code_ZZ';
    const entity = (id, n, key) => ({ id, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: key, n: key, t: 'INT', pk: true }] });
    const base = {
      name: modelName, target: 'postgres', zz_new: markers[0],
      e: [entity('harbor', 'ZZ_Harbor_ZZ', 'harbor_key'), entity('dock', 'ZZ_Dock_ZZ', 'dock_key'),
        { ...entity('held', held, 'held_key'), sec: { cls: 'restricted' } }],
      r: [{ id: rel, p: 'harbor', c: 'dock', ident: false, card: '1:N', opt: false, vp: 'ZZ_Relation_ZZ', zz_new: markers[3] }],
    };
    const orchard = entity('orchard', table, column);
    orchard.zz_new = markers[1]; orchard.d = privateText;
    orchard.a[0].zz_new = markers[2]; orchard.a[0].def = `'${privateCode}'`;
    // Compare adds the orchard and deletes the retired table; the root and relationship stay in place.
    fs.writeFileSync(dest, JSON.stringify({ ...base, e: [...base.e, entity('retired', retired, 'retired_key')] }));
    fs.writeFileSync(source, JSON.stringify({ ...base, e: [...base.e, orchard] }));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
      const command = id => page.evaluate(i => CMDS[i](), id);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await command('open'); await until(page, f => cur === f, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const previewRequest = async () => {
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        assert.equal(await chat.getByLabel('Send table and column descriptions typed in DataLabs').count(), 0);
        await chat.getByLabel('Model name').fill('synthetic-model');
        await chat.getByLabel('Question').fill('List the tables in this model.');
        await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
        assert.equal(fake.connections.length, 0, 'preview opens no provider connection');
        return (await capture()).result.body;
      };
      const markerSet = bytes => [...new Set(bytes.toString().match(/ZZ_[A-Za-z0-9]+_ZZ/g))].sort();
      const shared = [modelName, 'ZZ_Harbor_ZZ', 'ZZ_Dock_ZZ', 'ZZ_Relation_ZZ'];
      const before = markerSet(await previewRequest());
      assert.deepEqual(before, [...shared, retired].sort(), 'default preview before Compare');
      await button('Cancel').click(); await button('Collapse').click();

      await command('compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });

      const input = await page.evaluate(([table, column, rel, held, retired]) => {
        const model = aiView(M), e = model.e.find(e => e.n === table);
        const a = e?.a.find(a => a.n === column);
        return { error: validate(model), markers: [model.zz_new, e?.zz_new, a?.zz_new, model.r.find(r => r.id === rel)?.zz_new],
          text: e?.d, code: a?.def, classification: model.e.find(e => e.n === held)?.sec.cls, retired: model.e.some(e => e.n === retired) };
      }, [table, column, rel, held, retired]);
      assert.deepEqual(input, { error: null, markers, text: privateText, code: `'${privateCode}'`, classification: 'restricted', retired: false },
        'validated Compare input retains private values and the restricted table, but the retired table was deleted');
      console.log(`T-2 pre-filter: root, copied entity, copied attribute and relationship retained ${markers.join(', ')}.`);

      const preview = await previewRequest(), expected = [...shared, table, column].sort();
      const check = (bytes, label) => {
        assert.deepEqual(markerSet(bytes), expected, `${label} contains exactly the current permitted S markers`);
        assert.ok(!bytes.includes('zz_new'), `${label} contains no unknown keys`);
      };
      check(preview, 'preview');
      const reply = 'Synthetic model summary.';
      fake.script(answer(reply));
      await button('Send').click(); await chat.getByText(reply, { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      const wire = fake.requests[0].body;
      check(wire, 'provider body');
      assert.deepEqual(wire, Buffer.from(preview));
      console.log(`T-2 preview and provider: all four markers and zz_new absent.`);
      console.log(`T-1 before Compare: ${before.join(', ')}`);
      console.log(`T-1 after Compare: ${expected.join(', ')}; preview opened zero connections; one approved request matched all ${wire.length} preview bytes.`);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
