const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, status, huge, hang, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare: E8 provider 429 recovers only after an explicit resend', () => run('rate'));
  test('ai compare: E8 oversized reply preserves unsaved edits and allows retry', () => run('oversize'));
  test('ai compare: E8 provider 500 preserves unsaved edits and allows retry', () => run('server'));
  test('ai compare: K-ERR-1 oversized error body shows only local advice before explicit retry', () => run('largeError'));
  test('ai compare: E8 silent provider timeout allows retry without changing the model', () => run('timeout'));

  async function run(scenario) {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const control = table('FixtureHarbor'), copied = table('FixtureOrchard');
    const model = e => JSON.stringify({ name: 'Compare rate limit fixture', target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model([control])); fs.writeFileSync(source, model([control, copied]));
    const diskBefore = fs.readFileSync(dest);
    const advice = 'Rate limit reached. Wait a minute and send it again.', marker = 'E8_PROVIDER_DIAGNOSTIC';
    // Short enough to parse, but with a diagnostic past the display cap. The advice comes from the fake provider.
    const response = { error: { message: `${advice} ${'quota '.repeat(60)}${marker}` } };
    const fake = await createProvider();
    let app;
    try {
      const limit = 4 * 1024 * 1024, retry = 'Both tables have a primary key.';
      const silent = scenario === 'timeout', largeError = scenario === 'largeError', server = scenario === 'server' || largeError;
      // Valid JSON one byte over the limit, with the diagnostic inside the first 300 characters.
      const errorBody = JSON.stringify({ error: { message: marker }, padding: 'é'.repeat(900) });
      const oversized = errorBody + ' '.repeat(2049 - Buffer.byteLength(errorBody));
      if (silent) fake.script(hang(), answer(retry));
      else if (largeError) fake.script(status(500, oversized), answer(retry));
      else if (scenario === 'oversize') fake.script(huge(limit + 1), answer(retry));
      else if (server) fake.script(status(500, { error: { message: `${'busy '.repeat(80)}${marker}` } }), answer(retry));
      else fake.script(status(429, response), answer(retry));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      // Shorten only the local provider deadline in this disposable app.
      if (silent) await app.evaluate(() => {
        const real = global.setTimeout;
        global.setTimeout = (run, wait, ...rest) => real(run, wait === 600_000 ? 2000 : wait, ...rest);
      });
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, file => cur === file, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [control.n]);
      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      const modelState = () => page.evaluate(() => ({ bytes: snap(), dirty: document.title.includes('*'), path: cur }));
      const before = await modelState();
      assert.deepEqual(JSON.parse(before.bytes).e.map(e => e.n), [control.n, copied.n]);
      assert.equal(before.dirty, true, 'Compare left an unsaved edit');

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Model name').fill('synthetic-model');
      const question = 'Describe the compared model';
      await chat.getByLabel('Question').fill(question);
      await button('Send').click(); await button('Send').waitFor();
      const preview = await chat.getByLabel('Exact request').textContent();
      assert.ok(preview.includes(copied.n), 'preview includes the Compare copy');
      assert.equal(fake.count, 0, 'preview does not transmit');
      await button('Send').click();
      if (scenario !== 'rate') {
        if (silent) await button('Stop').waitFor();
        const message = chat.getByRole('status').filter({ hasText: silent ? /^HTTP request timed out/ : server ? /^HTTP 500/ : /^Response exceeds/ });
        await message.waitFor();
        const displayed = await message.textContent();
        if (silent) {
          assert.equal(displayed, 'HTTP request timed out. Preview and send again.');
          assert.equal(fake.requests[0].behaviour, 'hang');
        } else if (server) {
          assert.match(displayed, /^HTTP 500: Server error\. Wait a moment and send it again\./);
          assert.ok(displayed.length <= 300);
          assert.ok(!(await chat.textContent()).includes(marker));
          if (largeError) {
            assert.equal(displayed, 'HTTP 500: Server error. Wait a moment and send it again.');
            assert.doesNotMatch(await chat.textContent(), /rawHeaders|_header|content-type|content-length|application\/json/i);
          }
        } else {
          assert.equal(displayed, 'Response exceeds 4 MiB. Ask for a shorter answer and send it again.');
          assert.ok(fake.requests[0].bytesSent > limit);
        }
        assert.equal(fake.count, 1);
        assert.deepEqual(fake.requests[0].body, Buffer.from(preview));
        assert.deepEqual(await modelState(), before);
        assert.deepEqual(fs.readFileSync(dest), diskBefore);
        if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `e8-${scenario}.png`) });

        if (silent) assert.equal(await chat.getByLabel('Question').inputValue(), 'Describe the compared model');
        else if (!server) await chat.getByLabel('Question').fill('Describe the compared model in one sentence');
        assert.equal(fake.count, 1, 'no resend before the user presses Send');
        await button('Send').click(); // same approved destination and content: one press sends once
        await chat.getByText(retry, { exact: true }).waitFor();
        assert.equal(fake.count, 2);
        await button('What was sent').click();
        const second = await chat.getByLabel('Exact request').textContent();
        if (silent || server) assert.equal(second, preview);
        assert.deepEqual(fake.requests[1].body, Buffer.from(second));
        await button('Collapse').click(); await chat.waitFor({ state: 'hidden' });
        const design = page.locator('#bar .rp.on[data-tab=design]');
        assert.equal(await design.count(), 0, 'Design ribbon is not the active ribbon yet');
        await page.click('#rtabs [data-tab=design]'); await design.waitFor();
        assert.equal(fake.count, 2);
        assert.deepEqual(await modelState(), before);
        assert.deepEqual(fs.readFileSync(dest), diskBefore);
        const rows = fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(row => row.req);
        assert.deepEqual(rows.map(row => row.event), ['send', 'error', 'send', 'answer']);
        assert.equal(rows[1].error, silent ? 'timeout' : server ? 'server' : 'toolarge');
        assert.equal(rows[1].req, rows[0].req);
        assert.equal(rows[3].req, rows[2].req);
        assert.notEqual(rows[0].req, rows[2].req);
        if (server) assert.equal(rows[1].http, 500);
        if (largeError) {
          assert.equal(rows[1].bytes_in, 2049);
          console.log(`K-ERR-1: ${rows[1].bytes_in} error bytes; no raw headers; one request before explicit resend, ${fake.count} total.`);
        }
        console.log(`E8: ${silent ? 'silent loopback provider' : server ? 'HTTP 500' : fake.requests[0].bytesSent + ' padding bytes'}; correlated audit error=${rows[1].error}; ${displayed.length} characters: ${displayed} Retry displayed: ${retry} Design ribbon responded; unsaved snapshot and file unchanged throughout.`);
        return;
      }
      const message = chat.getByRole('status').filter({ hasText: /^HTTP 429:/ });
      await message.waitFor();
      const displayed = await message.textContent();
      assert.ok(displayed.startsWith(`HTTP 429: ${advice}`));
      assert.ok(displayed.length <= 300, 'rate-limit status is capped at 300 characters');
      assert.ok(!(await chat.textContent()).includes(marker), 'no diagnostic marker in the panel');
      assert.ok(await button('Send').isEnabled(), 'the user can send again');
      assert.equal(fake.count, 1, 'no automatic retry');
      assert.equal(fake.requests[0].behaviour, 'status');
      assert.deepEqual(fake.requests[0].body, Buffer.from(preview));
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e8-provider-429.png') });

      await button('Collapse').click(); await chat.waitFor({ state: 'hidden' });
      const design = page.locator('#bar .rp.on[data-tab=design]');
      assert.equal(await design.count(), 0, 'Design ribbon is not the active ribbon yet');
      await page.click('#rtabs [data-tab=design]'); await design.waitFor();
      assert.equal(fake.count, 1, 'returning to the model did not retry');
      assert.deepEqual(await modelState(), before, 'same model, exact snapshot bytes and unsaved edit');
      assert.deepEqual(fs.readFileSync(dest), diskBefore, 'destination file bytes unchanged');
      const readAudit = () => {
        const audit = fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8');
        for (const text of [question, marker, advice, 'quota quota', retry]) {
          assert.ok(!audit.includes(text), 'audit must exclude question and provider text');
        }
        return audit.trim().split('\n').map(line => JSON.parse(line)).filter(row => row.req);
      };
      const events = readAudit();
      assert.deepEqual(events.map(row => row.event), ['send', 'error']);
      const [send, { v, ts, app: version, event, req, provider, model: modelName, ...detail }] = events;
      assert.equal(req, send.req);
      assert.deepEqual(detail, { error: 'rate', http: 429, bytes_in: Buffer.byteLength(JSON.stringify(response)) });

      await page.keyboard.press('F1'); await page.click('#ai-ask');
      await chat.waitFor();
      assert.equal(await chat.getByLabel('Question').inputValue(), question, 'the failed question remains available');
      const visibleAnswer = chat.getByText(retry, { exact: true });
      assert.equal(await visibleAnswer.count(), 0);
      assert.equal(fake.count, 1, 'reopening did not resend');
      await button('Send').click(); // one press sends once
      await visibleAnswer.waitFor();
      await button('Send').waitFor();
      await button('What was sent').click();
      assert.equal(await chat.getByLabel('Exact request').textContent(), preview);
      assert.equal(await visibleAnswer.count(), 1);
      assert.equal(fake.count, 2, 'one explicit resend');
      assert.deepEqual(fake.requests[1].body, Buffer.from(preview));
      const after = readAudit();
      assert.deepEqual(after.map(row => row.event), ['send', 'error', 'send', 'answer']);
      assert.notEqual(after[2].req, send.req);
      assert.equal(after[3].req, after[2].req);
      assert.deepEqual(await modelState(), before);
      assert.deepEqual(fs.readFileSync(dest), diskBefore);
      console.log(`E8: one loopback 429 before explicit resend; ${displayed.length}-character recovery status; Design ribbon responded. Audit error=rate, http=429; no question or provider text. One approved resend: ${fake.count} total requests, one visible answer, model and file unchanged.`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  }
};
