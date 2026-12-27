const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, openDrop, stub, tmp, until } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');

const slots = {
  COMMENT: 'XML comment', SCHEMA: 'schema documentation', APPINFO: 'schema appinfo',
  ENTITY: 'complex type documentation', ATTRIBUTE: 'element documentation', DEFAULT: 'element default',
};
const marker = slot => `XSDSOURCE_${slot}_END`;
const annotation = slot => `<xs:annotation><xs:documentation>${marker(slot)}</xs:documentation></xs:annotation>`;
const xsd = `<?xml version="1.0"?>
<!-- ${marker('COMMENT')} -->
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:annotation><xs:documentation>${marker('SCHEMA')}</xs:documentation><xs:appinfo>${marker('APPINFO')}</xs:appinfo></xs:annotation>
  <xs:complexType name="ExternalType">
    ${annotation('ENTITY')}
    <xs:sequence><xs:element name="Label" type="xs:string" default="${marker('DEFAULT')}">${annotation('ATTRIBUTE')}</xs:element></xs:sequence>
  </xs:complexType>
  <xs:element name="ExternalRoot" type="ExternalType"/>
</xs:schema>`;

module.exports = test => {
  test('AI XSD boundary DR-9/T-9b: export only, no XML in offline previews', async () => {
    const ud = tmp(), file = path.join(ud, 'external.xsd'), control = path.join(ud, 'control.erm');
    const markers = Object.keys(slots).map(marker);
    assert.deepEqual(xsd.match(/XSDSOURCE_[A-Z]+_END/g).sort(), [...markers].sort(), 'fixture marker inventory');
    fs.writeFileSync(file, xsd);
    fs.writeFileSync(control, JSON.stringify({ v: 2, name: 'Local inventory', target: 'postgres', r: [], e: [
      { id: 'stock', n: 'Stock', x: 0, y: 0, a: [{ id: 'sku', n: 'Sku', t: 'INTEGER', pk: true }] },
    ] }));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [control] });
      await cmd(page, 'open'); await until(page, f => cur === f, control);
      const state = () => page.evaluate(() => ({ model: snap(), current: cur, count: docs.length }));
      const before = await state();
      await openDrop(page, 'importFile');
      const imports = page.locator('.menu .mi .ml');
      await imports.first().waitFor();
      assert.equal((await imports.allTextContents()).join(' | '), 'From a SQL File… | From a JSON File… | From a Descriptions (CSV) File…');
      await page.keyboard.press('Escape');
      await cmd(page, 'exportXsd');
      await page.locator('#xw[open]').waitFor();
      await page.click('#xw-cancel');
      console.log('Exchange: XSD wizard opens under Export File; Import File offers SQL, JSON and CSV only.');

      // Bypass the chooser filter, not the loader: the actual file bytes must be rejected.
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      for (const [command, error] of [['open', /^Cannot read .*external\.xsd:/], ['importModelJson', /^Import failed:/]]) {
        await cmd(page, command);
        await page.locator('#toast:not([hidden])').getByText(error).waitFor();
        assert.deepEqual(await state(), before, `${command} must not change the active model or open an imported document`);
        console.log(`${command}: rejected XSD before creating a model; active document unchanged.`);
      }
      for (const [slot, field] of Object.entries(slots)) console.log(`${marker(slot)} (${field}): no model destination; file rejected.`);

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const share = chat.getByLabel('Send table and column descriptions typed in DataLabs');
      assert.equal(await share.isChecked(), false);
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('Describe the inventory schema.');
      async function preview(on) {
        await share.setChecked(on);
        assert.equal(await share.isChecked(), on);
        await button('Send').click(); await card.waitFor();
        const wire = await chat.getByLabel('Exact request').textContent();
        const user = JSON.parse(wire).messages.find(m => m.role === 'user').content;
        for (const token of [...markers, 'ExternalRoot', 'ExternalType']) {
          assert.ok(!wire.includes(token) && !user.includes(token), `${token} leaked with sharing ${on ? 'on' : 'off'}`);
        }
        const catalog = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
        assert.deepEqual(catalog.e.map(({ id, n, a }) => [id, n, a.map(c => [c.id, c.n, c.pk])]), [['E1', 'Stock', [['E1.1', 'Sku', true]]]]);
        await button('Cancel').click(); await card.waitFor({ state: 'hidden' });
        console.log(`Descriptions ${on ? 'on' : 'off'}: ${Buffer.byteLength(wire)} bytes; 0/${markers.length} XSD markers; control table, column and PK retained.`);
        return wire;
      }
      assert.equal(await preview(false), await preview(true), 'preview bytes must be identical');
      assert.equal(fake.count, 0);
      assert.equal(fake.connections.length, 0);
      console.log('Off/on request bytes identical; 0 provider requests, 0 connections.');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
