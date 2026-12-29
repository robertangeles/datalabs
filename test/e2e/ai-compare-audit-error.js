const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, status, answer } = require('../ai-fakes/provider');
const { createAudit } = require('../../ai-audit');

const questionMarker = 'AUDIT_SYNTHETIC_QUESTION';
const prompt = `Summarize the compared tables ${questionMarker}`;
const providerModel = 'synthetic-model';
const requestRows = audit => audit.toString().trim().split('\n').map(JSON.parse).filter(row => row.req);

module.exports = test => {
  async function afterCompare(run, project = 'Compare audit fixture') {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const control = table('AuditHarbor'), copied = table('AuditOrchard');
    const model = e => JSON.stringify({ name: project, target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model([control])); fs.writeFileSync(source, model([control, copied]));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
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
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [control.n, copied.n]);

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const preview = async () => {
        await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
        return (await capture()).result.body;
      };
      await chat.getByLabel('Model name').fill(providerModel);
      await chat.getByLabel('Question').fill(prompt);
      const log = path.join(ud, 'ai-audit.jsonl');
      await run({ page, fake, chat, button, preview, capture, log, copied: copied.n });
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  }

  test('ai compare: T-27a validates every audit line; T-27b audits the selected AI model without project or chat content', () => {
    const project = 'T27B_Synthetic_Project', reply = 'T27B_SYNTHETIC_ANSWER';
    return afterCompare(async ({ page, fake, chat, button, preview, log, copied }) => {
      assert.equal(await page.evaluate(() => M.name), project, 'the compared document retains the project canary');
      fake.script(answer(reply));
      const reviewed = await preview();
      assert.equal(fake.count, 0, 'Preview did not transmit');
      await button('Send').click();
      await chat.getByText(reply, { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      const wire = fake.requests[0].body.toString();
      assert.equal(wire, reviewed);
      assert.equal(JSON.parse(wire).model, providerModel);
      assert.ok(wire.includes(questionMarker) && wire.includes(copied), 'the provider received the question and copied table');

      const audit = fs.readFileSync(log, 'utf8');
      const rows = audit.trim().split('\n').map(JSON.parse);
      // Prune revalidates every stored line and drops invalid ones. Use a copy, not the app's log.
      const userData = tmp(), copy = path.join(userData, path.basename(log));
      fs.writeFileSync(copy, audit, { mode: 0o600 });
      assert.deepEqual(createAudit({ userData, salt: Buffer.alloc(32) }).prune(), { ok: true });
      assert.ok(fs.readFileSync(copy, 'utf8') === audit, 'every Compare audit line must survive schema validation');
      console.log(`T-27a: all ${rows.length} records validated unchanged: ${rows.map(row => row.event).join(' → ')}.`);
      const request = rows.filter(row => row.req);
      assert.deepEqual(request.map(row => row.event), ['send', 'answer']);
      const [send, outcome] = request;
      assert.equal(send.model, providerModel, 'audit model must be the selected AI model ID');
      assert.equal(outcome.req, send.req);
      assert.equal(outcome.http, 200);
      for (const [kind, marker] of [['project', project], ['question', questionMarker], ['answer', reply]]) {
        assert.ok(!audit.includes(marker), `whole audit must omit the ${kind} canary`);
      }
      console.log(`T-27b: Compare → approved loopback send → HTTP ${outcome.http} answer; audit model=${send.model}; no project, question or answer canary in all ${rows.length} records.`);
    }, project);
  });

  test('ai compare: E8 error audit preserves distinct failure and retry records', () =>
    afterCompare(async ({ fake, chat, button, preview, capture, log, copied }) => {
      const diagnostic = 'AUDIT_SYNTHETIC_500_BODY', reply = 'AUDIT_SYNTHETIC_RETRY_ANSWER';
      const body = { error: { message: diagnostic } };
      fake.script(status(500, body), answer(reply));
      const readAudit = () => fs.readFileSync(log, 'utf8');
      const assertNoContent = audit => {
        for (const marker of [prompt, questionMarker, copied, diagnostic, reply]) {
          assert.ok(!audit.includes(marker), 'synthetic prompt, model and response markers must not be in the audit');
        }
      };
      const reviewed = await preview();
      assert.ok(reviewed.includes(prompt) && reviewed.includes(copied));
      assert.equal(fake.count, 0, 'Preview did not transmit');
      await button('Send').click();
      await chat.getByRole('status').filter({ hasText: /^HTTP 500/ }).waitFor();
      assert.equal(fake.count, 1, 'failure did not retry automatically');
      assert.equal(fake.requests[0].behaviour, 'status');
      assert.equal(fake.requests[0].body.toString(), reviewed);
      const failedAudit = readAudit();
      assertNoContent(failedAudit);
      const failed = requestRows(failedAudit);
      assert.deepEqual(failed.map(row => row.event), ['send', 'error']);
      const { v, ts, app: version, event, req, provider, model: modelName, ...detail } = failed[1];
      assert.equal(req, failed[0].req);
      assert.deepEqual(detail, { error: 'server', http: 500, bytes_in: Buffer.byteLength(JSON.stringify(body)) });
      console.log(`E8 audit before retry: send → error; class=${detail.error}, HTTP=${detail.http}, bytes_in=${detail.bytes_in}; no content markers.`);

      assert.equal(fake.count, 1, 'no resend before the user presses Send');
      await button('Send').click(); // same approved destination and content: one press sends once
      await chat.getByText(reply, { exact: true }).waitFor();
      assert.equal(fake.count, 2);
      assert.equal((await capture()).result.body, reviewed, 'retry holds the same model and prompt');
      assert.equal(fake.requests[1].body.toString(), reviewed);
      const finalAudit = readAudit();
      assertNoContent(finalAudit);
      assert.ok(finalAudit.startsWith(failedAudit), 'retry leaves original audit bytes intact');
      const rows = requestRows(finalAudit);
      assert.deepEqual(rows.map(row => row.event), ['send', 'error', 'send', 'answer']);
      assert.notEqual(rows[2].req, req);
      assert.equal(rows[3].req, rows[2].req);
      assert.equal(rows[3].http, 200);
      assert.equal(Object.hasOwn(rows[3], 'error'), false);
      console.log(`E8 audit after retry: ${rows.map(row => row.event).join(' → ')}; HTTP=${rows[3].http} on a distinct request; original rows intact; no content markers.`);
    }));

  test('ai compare: T-29 read-only audit warns without losing the answer', async () => {
    let originalRequest;
    for (const readOnly of [true, false]) {
      await afterCompare(async ({ page, fake, chat, button, preview, log, copied }) => {
        const reply = 'AUDIT_SYNTHETIC_SUCCESS_ANSWER';
        fake.script(answer(reply)); fake.pause();
        const reviewed = await preview();
        assert.ok(reviewed.includes(prompt) && reviewed.includes(copied));
        await button('Send').click();
        for (let i = 0; i < 160 && !fake.requests[0]?.body; i++) await page.waitForTimeout(50);
        assert.equal(fake.count, 1);
        assert.equal(fake.requests[0].behaviour, null, 'the answer has not been released');
        const wire = fake.requests[0].body;
        assert.deepEqual(wire, Buffer.from(reviewed));
        if (readOnly) originalRequest = wire;
        else assert.deepEqual(wire, originalRequest, 'both runs sent the same request bytes');

        const before = fs.readFileSync(log);
        const pending = requestRows(before);
        assert.deepEqual(pending.map(row => row.event), ['send']);
        // Initial audit failure would prevent transmission; fail only the answer append.
        if (readOnly) fs.chmodSync(log, 0o400);
        try {
          fake.resume();
          await chat.getByText(reply, { exact: true }).waitFor();
          await button('Send').waitFor(); // Send has finished updating its status.
          const warning = chat.getByRole('status').filter({ hasText: /log could not be updated/i });
          const after = fs.readFileSync(log);
          if (readOnly) {
            assert.equal(await warning.isVisible(), true, 'the logging warning must be visible');
            assert.deepEqual(after, before, 'read-only log bytes must be unchanged');
            console.log(`T-29 read-only: answer and warning visible; ${after.length} audit bytes unchanged.`);
          } else {
            assert.equal(await warning.count(), 0);
            assert.deepEqual(after.subarray(0, before.length), before);
            const rows = requestRows(after);
            assert.deepEqual(rows.map(row => row.event), ['send', 'answer']);
            assert.equal(rows[1].req, pending[0].req);
            assert.equal(rows[1].http, 200);
            console.log(`T-29 writable: same ${wire.length} request bytes; answer visible; HTTP 200 answer row appended; no warning.`);
          }
        } finally {
          if (readOnly) fs.chmodSync(log, 0o600);
        }
      });
    }
  });
};
