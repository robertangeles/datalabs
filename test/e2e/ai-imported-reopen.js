const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, editEntity, launch, stub, tmp, until } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');
const { descMark } = require('../../model');

module.exports = test => {
  test('ai imported reopen T-8: saved descriptions stay local until fresh consent', async () => {
    const ud = tmp(), sql = path.join(ud, 'orchard.sql'), file = path.join(ud, 'orchard.erm');
    const typed = 'TYPED_HARVEST_SCHEDULE_END', imported = 'IMPORTED_TREE_IDENTIFIER_END';
    fs.writeFileSync(sql, `CREATE TABLE orchard (tree_id INTEGER PRIMARY KEY);
COMMENT ON COLUMN orchard.tree_id IS '${imported}';`);
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      await cmd(page, 'importSql'); await page.selectOption('#isql-platform', 'postgres');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [sql] });
      await page.click('#isql-choose'); await until(page, () => $('isql-path').value);
      await page.click('#isql-ok'); await page.click('#isql-close');
      await page.selectOption('#viewmode', 'logical');
      const entity = () => page.evaluate(() => M.e.find(e => e.n === 'orchard'));
      assert.equal((await entity()).a[0].d, imported, 'the SQL importer retained the column description');
      await page.locator('g[data-e] .hd').click({ position: { x: 6, y: 6 } });
      await editEntity(page, 'def', () => page.fill('#ee [data-p=d]', typed));
      const checkLocal = e => assert.deepEqual([e.d, e.dtyp, e.a[0].d], [typed, descMark(typed), imported]);
      checkLocal(await entity());

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const share = chat.getByLabel('Send table and column descriptions typed in DataLabs');
      const openChat = async (expected = false) => {
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        assert.equal(await share.isChecked(), expected, 'sharing follows the open document');
        await chat.getByLabel('Model name').fill('synthetic-model');
        await chat.getByLabel('Question').fill('Describe this model.');
      };
      const preview = async expectedDescription => {
        await button('Send').click(); await card.waitFor();
        const body = await chat.getByLabel('Exact request').textContent();
        assert.equal(body.includes(typed), !!expectedDescription, 'typed description must follow consent');
        assert.ok(!body.includes(imported), 'imported description must stay local');
        const user = JSON.parse(body).messages.find(m => m.role === 'user').content;
        const catalog = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
        assert.deepEqual(catalog.e.map(e => [e.id, e.n, e.d, e.a.map(a => [a.id, a.n, a.pk, a.d])]),
          [['E1', 'orchard', expectedDescription, [['E1.1', 'tree_id', true, undefined]]]]);
        await button('Cancel').click(); await card.waitFor({ state: 'hidden' });
        return body;
      };
      await openChat();
      const defaults = await preview();
      await share.check();
      const optedIn = await preview(typed);
      console.log('Opted in: typed table description present; imported column description retained locally and absent from exact request.');
      await button('Collapse').click();
      await openChat(true); // Closing only the Assistant must not withdraw the document's consent.
      await button('Collapse').click();

      await stub(app, 'showSaveDialog', { canceled: false, filePath: file });
      await page.keyboard.press('Control+s'); await until(page, f => cur === f && !dirty, file);
      checkLocal(JSON.parse(fs.readFileSync(file, 'utf8')).e.find(e => e.n === 'orchard'));
      const oldId = await page.evaluate(() => curDoc.id);
      await cmd(page, 'closeModel'); await until(page, id => !docs.some(d => d.id === id), oldId);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'open'); await until(page, f => cur === f, file);
      assert.notEqual(await page.evaluate(() => curDoc.id), oldId);
      checkLocal(await entity());
      await openChat();
      assert.equal(await preview(), defaults, 'reopened request must match the default preview byte for byte');
      await share.check();
      assert.equal(await preview(typed), optedIn, 'fresh consent restores only the typed description');
      assert.equal(fake.count, 0);
      assert.equal(fake.connections.length, 0);
      console.log(`Reopened saved file: sharing off; both descriptions still local; ${Buffer.byteLength(defaults)} default request bytes match; zero provider requests and connections.`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
