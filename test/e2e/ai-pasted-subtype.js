const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');
const { addSubtypes, validate } = require('../../model');

module.exports = test => {
  test('AI pasted subtype privacy DR-9/T-9a: cross-document paste retains subtype text locally', async () => {
    const ud = tmp(), fake = await createProvider();
    const definition = 'PASTED_SUBTYPE_DEFINITION_END', note = 'PASTED_SUBTYPE_NOTE_END';
    const typed = 'DESTINATION_TYPED_DESCRIPTION_END';
    let app;
    try {
      const fixture = { v: 2, target: 'postgres', views: [], r: [], e: [
        { id: 'plant', n: 'Plant', x: 80, y: 60, a: [{ id: 'plant_id', n: 'Plant Id', t: 'INTEGER', pk: true }] },
        { id: 'fern', n: 'Fern', x: 420, y: 200, a: [] },
      ] };
      const { sc } = addSubtypes(fixture, 'plant', ['fern'], { type: 'i', mem: 'x' });
      Object.assign(sc, { d: definition, note });
      assert.equal(validate(fixture), null);
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      const source = await page.evaluate(model => { load(model, null, true); return curDoc.id; }, fixture);
      await page.locator('#cv').focus();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Control+C');
      await cmd(page, 'new');
      const destination = await page.evaluate(() => curDoc.id);
      assert.notEqual(destination, source);
      assert.deepEqual(await page.evaluate(() => [docs.length, M.e.length, (M.sc || []).length]), [2, 0, 0]);
      await cmd(page, 'paste');
      const pasted = await page.evaluate(() => JSON.parse(snap()));
      assert.equal(validate(pasted), null);
      assert.deepEqual(pasted.e.map(e => e.n), ['Plant', 'Fern']);
      assert.equal(pasted.sc.length, 1);
      assert.notEqual(pasted.sc[0].id, sc.id, 'paste must create a new cluster');
      assert.deepEqual([pasted.sc[0].d, pasted.sc[0].note], [definition, note]);
      assert.deepEqual(pasted.r.map(r => [r.p, r.c, r.sc]), [[pasted.e[0].id, pasted.e[1].id, pasted.sc[0].id]]);
      console.log(`Cross-document Copy / New / Paste retained sc.d=${definition}, sc.note=${note} in a new cluster`);

      // Seed an eligible description after paste to prove the opt-in takes effect.
      await page.evaluate(d => { const plant = M.e[0]; plant.d = d; markTyped(plant); commit('description'); }, typed);
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      await chat.getByLabel('Question').fill('Describe the plant schema.');
      for (const optIn of [false, true]) {
        await capture(optIn ? { descriptions: true } : {});
        assert.equal(await page.evaluate(() => curDoc.id), destination);
        if (optIn) { await button('Send').click(); await card.waitFor(); }
        else await require('./support/preview-local')(page);
        const bytes = Buffer.from((await capture()).result.body);
        assert.ok(!bytes.includes(definition) && !bytes.includes(note), `pasted subtype text leaked with descriptions ${optIn}`);
        const user = JSON.parse(bytes).messages.find(m => m.role === 'user').content;
        const catalog = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
        assert.deepEqual(catalog.e.map(({ id, n }) => [id, n]), [['E1', 'Plant'], ['E2', 'Fern']]);
        assert.equal(catalog.e[0].a[0].pk, true);
        assert.equal(catalog.e[1].a[0].fk.ref, 'E1.1');
        assert.deepEqual(catalog.r.map(({ p, c }) => [p, c]), [['E1', 'E2']]);
        assert.deepEqual(catalog.sc.map(({ p, type, mem }) => [p, type, mem]), [['E1', 'i', 'x']]);
        assert.equal(catalog.e[0].d, optIn ? typed : undefined);
        assert.equal(bytes.includes(typed), optIn);
        if (optIn) { await button('Cancel').click(); await card.waitFor({ state: 'hidden' }); }
        console.log(`Descriptions ${optIn ? 'on' : 'off'}: ${bytes.length} exact request bytes; 0/2 pasted markers; both entities, PK/FK and subtype retained; typed control ${optIn ? 'present' : 'absent'}`);
      }
      assert.equal(fake.count, 0);
      assert.equal(fake.connections.length, 0);
      console.log('0 provider requests, 0 connections');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
