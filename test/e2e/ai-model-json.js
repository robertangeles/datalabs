const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, trackAiPreviews, until, cmd } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');
const { REGISTER } = require('../../ai-payload');
const { descMark, validate } = require('../../model');

const marker = /JSONIMPORT_[A-Z_]+_END/g;
const tag = slot => `JSONIMPORT_${slot}_END`;
function placements(value, kind = 'M', loc = 'M', cls) {
  const hits = text => (text.match(marker) || []).map(token => `${token}: ${loc} (${cls ?? 'unregistered'})`);
  if (typeof value === 'string') return hits(value);
  if (Array.isArray(value)) return value.flatMap((item, i) => placements(item, kind.replace(/\[\]$/, ''), `${loc}[${i}]`, cls));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const field = kind === '*' ? { shape: '*', cls } : REGISTER[kind]?.[key];
    return placements(key, '', `${loc}.${key} (key)`, field?.cls)
      .concat(placements(item, field?.shape ?? '', `${loc}.${key}`, field?.cls));
  });
}

module.exports = test => {
  test('AI model JSON provenance DR-9/T-9b: import and preview without sending', async () => {
    const ud = tmp(), file = path.join(ud, 'model.json');
    const source = JSON.stringify({ model_requirements: { data_model_scopes: tag('SCOPE') }, model: {
      name: 'Inventory', description: tag('MODEL'), domains: [{
        name: 'supply', description: tag('DOMAIN'), division: tag('DIVISION'),
        tags: `annotation=${tag('DOMAIN_TAG')}`,
        subdomains: [{ name: 'core', description: tag('SUBDOMAIN'), steward: tag('STEWARD') }],
        products: [{
          name: 'product', primary_key: 'id', subdomain: 'core', reference: tag('REFERENCE'),
          description: tag('TABLE'), dtyp: descMark(tag('TABLE')),
          tags: `annotation=${tag('TABLE_TAG')},${tag('FREE_TAG')}`,
          attributes: [{ name: 'id', type: 'INT' }, {
            name: 'status', description: tag('COLUMN'), dtyp: tag('PROVENANCE'), value_regex: `^${tag('PATTERN')}$`,
            default: tag('DEFAULT'), tag_set: [
              { source: 'explicit', key: tag('TAG_KEY'), value: tag('COLUMN_TAG') },
              { source: 'derived', key: 'derived', value: tag('DERIVED_TAG') },
            ], tags: `ignored=${tag('SHADOWED_TAG')}`,
          }],
        }, { name: 'stock', attributes: [{ name: 'product_id', type: 'INT', foreign_key_to: 'product.id' }] }],
      }],
      metric_views: [{ view_name: 'stock_metric', description: tag('METRIC_DESC'),
        owner_domain: tag('METRIC_DOMAIN'), owner_product: tag('METRIC_PRODUCT'),
        sql: `/* ${tag('SQL_WRAPPER')} */ CREATE VIEW supply.stock_metric WITH METRICS LANGUAGE YAML AS $$\ncomment: ${tag('YAML')}\n$$` }],
    } });
    // Names, types and glossary labels are structural inputs, not prose/code slots.
    const retained = {
      MODEL: ['M.desc (I)'], DOMAIN: ['M.schemas[0].d (I)'], DIVISION: ['M.schemas[0].tags.dbx_division (I)'],
      DOMAIN_TAG: ['M.schemas[0].tags.annotation (I)'], TABLE: ['M.e[0].d (I)', 'M.concepts[0].d (I)'],
      TABLE_TAG: ['M.e[0].tags.annotation (I)'], COLUMN: ['M.e[0].a[1].d (I)'], PATTERN: ['M.e[0].a[1].rx (C)'],
      TAG_KEY: [`M.e[0].a[1].tags.${tag('TAG_KEY')} (key) (I)`], COLUMN_TAG: [`M.e[0].a[1].tags.${tag('TAG_KEY')} (I)`],
      METRIC_DOMAIN: ['M.metrics[0].d (I)'], METRIC_PRODUCT: ['M.metrics[0].d (I)'], YAML: ['M.metrics[0].yaml (C)'],
    };
    // Representative excluded metadata is not reclassified as imported prose/code.
    const metadata = { SCOPE: ['M.props.model_scope (X)'], REFERENCE: ['M.e[0].ref (G)'], STEWARD: ['M.e[0].steward (P)'] };
    const discarded = ['SUBDOMAIN', 'FREE_TAG', 'PROVENANCE', 'DEFAULT', 'DERIVED_TAG', 'SHADOWED_TAG', 'METRIC_DESC', 'SQL_WRAPPER'];
    assert.deepEqual(source.match(marker).sort(), [...Object.keys(retained), ...Object.keys(metadata), ...discarded].map(tag).sort());
    fs.writeFileSync(file, source);

    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'importModelJson');
      await page.locator('#info-title').getByText('Imported Inventory', { exact: true }).waitFor();
      await page.click('#info-ok');
      const model = await page.evaluate(() => JSON.parse(snap()));
      assert.equal(validate(model), null);
      const expected = Object.entries({ ...retained, ...metadata }).flatMap(([slot, fields]) => fields.map(field => `${tag(slot)}: ${field}`));
      assert.deepEqual(placements(model).sort(), expected.sort(), 'exact imported marker destinations and classes');
      assert.equal(model.e[0].dtyp, undefined, 'source cannot forge table description provenance');
      assert.equal(model.e[0].a[1].dtyp, undefined, 'source cannot set column description provenance');
      for (const row of expected) console.log(row);
      console.log(`Discarded: ${discarded.map(tag).join(', ')}`);

      // DR-9/T-9b: RDF is export-only. rdf-ui.js calls RDF.turtle → rdfWrite;
      // main.js exposes rdf:dir, rdf:pick (Save) and rdf:write, no Turtle reader.
      // Use the real JSON import above. Export must not make its descriptions locally typed.
      const turtle = await page.evaluate(() => RDF.turtle(M));
      assert.deepEqual(turtle.match(marker), [tag('TABLE'), tag('COLUMN')]);
      for (const slot of ['TABLE', 'COLUMN']) assert.ok(turtle.includes(`dcterms:description """${tag(slot)}"""`));
      assert.deepEqual(await page.evaluate(() => JSON.parse(snap())), model);
      console.log('RDF export only: table and column markers retained in Turtle descriptions; model unchanged.');

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      await chat.getByLabel('Question').fill('Summarize the inventory schema.');
      const local = 'Locally entered replenishment notes.';
      const preview = async (optIn, typed) => {
        await capture(optIn ? { descriptions: true } : {});
        if (optIn) { await button('Send').click(); await card.waitFor(); }
        else await require('./support/preview-local')(page);
        const bytes = Buffer.from((await capture()).result.body);
        assert.doesNotMatch(bytes.toString(), marker);
        assert.equal(bytes.includes(local), typed === local);
        const user = JSON.parse(bytes).messages.find(message => message.role === 'user').content;
        assert.doesNotMatch(user, marker);
        const catalog = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
        const [product, stock] = catalog.e;
        assert.deepEqual(catalog.schemas, [{ n: 'supply' }]);
        assert.deepEqual(catalog.e.map(({ id, n, pn }) => [id, n, pn]), [['E1', 'Product', 'product'], ['E2', 'Stock', 'stock']]);
        assert.deepEqual(product.a.map(({ id, pn, pk }) => [id, pn, pk]), [['E1.1', 'id', true], ['E1.2', 'status', false]]);
        assert.equal(stock.a[0].fk.ref, 'E1.1');
        assert.deepEqual(catalog.r.map(({ p, c }) => [p, c]), [['E1', 'E2']]);
        assert.equal(stock.d, typed);
        assert.equal(product.d, undefined);
        assert.equal(product.a[1].d, undefined);
        assert.equal(fake.connections.length, 0);
        if (optIn) { await button('Cancel').click(); await card.waitFor({ state: 'hidden' }); }
        return bytes;
      };
      const off = await preview(false);
      assert.deepEqual(await preview(true), off, 'opt-in cannot release imported descriptions');
      await button('Collapse').click();
      await page.selectOption('#viewmode', 'logical');
      await page.evaluate(() => openEe(M.e[1].id, 'def'));
      await page.locator('#ee textarea[data-p="d"]').fill(local);
      await page.click('#ee-ok'); await page.locator('#ee').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => [M.e[1].d, M.e[1].dtyp]), [local, descMark(local)]);
      await page.click('#ai-chat-reopen');
      assert.deepEqual(await preview(false), off, 'the locally entered description is absent with opt-in off');
      const on = await preview(true, local);
      assert.equal(fake.count, 0);
      assert.equal(fake.connections.length, 0);
      console.log(`Preview bytes: imported off/on ${off.length} (identical); edited off ${off.length}, edited on ${on.length} (only local description eligible); 0 requests, 0 connections.`);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
