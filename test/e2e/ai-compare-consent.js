const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');
const { markTyped, descMark } = require('../../model');
const { build } = require('../../ai-payload');
const { redactQuestion } = require('../../ai-redact');

module.exports = test => {
  test('ai consent E6: DR-4 private metadata stays local; descriptions default off; DR-15 narrowing clears history only in that chat; DR-17 protects unsent descriptions', async () => {
    const ud = tmp(), dest = path.join(ud, 'dest.erm'), source = path.join(ud, 'source.erm'), other = path.join(ud, 'other.erm');
    const allowed = 'Orchard harvest schedule', denied = 'Hidden seed schedule', imported = 'Imported crop schedule';
    const entity = (id, cls, d) => {
      const n = `Fixture${id}`, key = `${id}_key`;
      const e = { id, n, pn: n, x: 0, y: 0, sec: { cls }, d, a: [{ id: key, n: key, pn: key, pk: true, t: 'INT' }] };
      markTyped(e); return e;
    };
    const base = entity('Harbor', 'public', '');
    const orchard = entity('Orchard', 'public', allowed), vault = entity('Vault', 'restricted', denied);
    const meadow = entity('Meadow', 'public', 'Meadow planting calendar');
    orchard.a[0].d = imported;
    const write = (file, e) => fs.writeFileSync(file, JSON.stringify({ name: 'Consent fixture', target: 'postgres', e, r: [],
      au: 'P_author', co: 'P_company', cr: 'P_creator', systems: [{ id: 'sys', n: 'Fixture', kind: 'database', conn: { host: 'X_host' } }] }));
    const privateMarkers = ['P_author', 'P_company', 'P_creator', 'P_owner', '2042-07-23', 'P_table', 'P_column', 'P_grantee', 'G_reference', 'X_host'];
    Object.assign(orchard, { steward: 'P_table', ref: 'G_reference', cmt: [{ t: 'Fixture', u: 'P_owner', d: '2042-07-23' }],
      gr: [{ id: 'grant', to: 'P_grantee', priv: ['SELECT'] }] });
    orchard.a[0].steward = 'P_column';
    write(dest, [base]); write(source, [base, orchard, vault]); write(other, [meadow]);
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      const command = id => page.evaluate(i => CMDS[i](), id);
      const open = async (file = dest) => {
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await command('open'); await until(page, f => cur === f, file);
        await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      };
      await open();
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [base.n]);
      await command('compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat');
      // Scenarios from the undocked Assistant still call this action Close.
      const button = name => chat.getByRole('button', { name: name === 'Close' ? 'Collapse' : name, exact: true });
      const showChat = async () => {
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        await require('../helpers').chooseLocal(chat, 'synthetic-model');
      };
      const tabs = page.locator('#doctabs').getByRole('tab');
      const switchChat = async file => {
        await tabs.filter({ hasText: path.basename(file) }).locator('.dtl').click();
        await until(page, f => cur === f, file);
        await showChat();
      };
      const openChat = async () => {
        const entities = await page.evaluate(() => M.e);
        for (const expected of [orchard, vault]) {
          const e = entities.find(item => item.n === expected.n);
          assert.equal(e.sec.cls, expected.sec.cls);
          assert.equal(e.d, expected.d); assert.equal(e.dtyp, descMark(e.d));
        }
        assert.equal(entities.find(e => e.n === orchard.n).a[0].d, imported);
        await showChat();
      };
      const audit = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      let sends = 0;
      const ask = async (optIn, question, reply, outcome = chat.getByText(reply, { exact: true }), table = orchard, card = optIn) => {
        await capture(optIn ? { descriptions: true } : {});
        await chat.getByLabel('Question').fill(question);
        fake.script(answer(reply));
        await button('Send').click();
        if (card) {
          await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
          assert.equal(fake.count, sends, 'preview sends nothing');
          await button('Send').click();
        }
        await outcome.waitFor();
        sends++;
        assert.equal(fake.count, sends);
        const preview = (await capture()).result.body;
        const wire = fake.requests.at(-1).body;
        assert.deepEqual(wire, Buffer.from(preview));
        assert.ok(wire.includes(question) && wire.includes(table.n) && wire.includes(table.a[0].n));
        assert.equal(wire.includes(table.d), optIn, 'typed public description follows preview scope');
        for (const marker of [vault.n, denied, imported]) assert.ok(!wire.includes(marker), `unexpected ${marker}`);
        if (sends === 1) {
          // K-NET-7 / K-UI-6: replay the actual Send before closing chat or changing documents.
          const { req } = audit().find(row => row.event === 'send');
          assert.ok(req);
          const replay = await page.evaluate(id => api.ai.send(curDoc.id, id), req);
          assert.deepEqual(replay, { error: 'Not sent. Send it again.' });
          assert.equal(fake.count, 1);
          assert.equal(fake.connections.length, 1);
          console.log(`Compare: ${wire.length} bytes matched preview; replay refused; ${fake.count} request, ${fake.connections.length} connection`);
        }
        return wire;
      };
      await openChat();
      const first = ['Describe this model.', 'First summary.'];
      const model = await page.evaluate(() => M);
      const copied = model.e.find(e => e.n === orchard.n);
      assert.deepEqual([model.au, model.co, model.cr, copied.cmt[0].u, copied.cmt[0].d, copied.steward,
        copied.a[0].steward, copied.gr[0].to, copied.ref, model.systems[0].conn.host], privateMarkers);
      // T-4's extra switches are fixture-only. Compare the full projection with the actual offline send.
      const { payload } = build(model, null, { freeText: true, item10: true, descriptions: true, redact: redactQuestion });
      const wire = await ask(true, ...first);
      assert.equal(JSON.parse(wire).messages.at(-1).content, `${payload}\n\n${first[0]}`);
      for (const marker of privateMarkers) assert.ok(!wire.includes(marker), `sent: ${marker}`);
      console.log(`DR-4: ${privateMarkers.length} markers present after Compare, zero P/G/X hits in ${wire.length} bytes; ${orchard.n} and typed description present`);

      await button('Close').click();
      await open(other);
      assert.equal(await tabs.count(), 2);
      assert.deepEqual(await page.evaluate(() => [M.e[0].d, M.e[0].dtyp]), [meadow.d, descMark(meadow.d)]);
      await showChat();
      const otherFirst = ['Which tables are in the meadow model?', 'Meadow catalog reply.'];
      const otherWire = await ask(true, ...otherFirst, undefined, meadow);
      for (const marker of [orchard.n, allowed, ...first]) assert.ok(!otherWire.includes(marker), `B initial request sent A marker: ${marker}`);
      await button('Close').click();
      await switchChat(dest);

      // DR-15: revoke only A while B stays open and opted in.
      const notice = chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.' });
      const drops = () => audit().filter(row => row.event === 'history_dropped').map(row => row.reason);
      assert.deepEqual(drops(), []);
      const second = ['Which tables are public?', 'The public tables are listed.'];
      const narrow = await ask(false, ...second);
      for (const marker of [...first, meadow.n, meadow.d, ...otherFirst]) assert.ok(!narrow.includes(marker), `A revoked request sent: ${marker}`);
      assert.deepEqual(JSON.parse(narrow).messages.map(m => m.role), ['system', 'user']);
      await notice.waitFor();
      assert.deepEqual(drops(), ['switch_off']);
      console.log('DR-15 A revoked: exact wire excludes both typed descriptions and earlier turns; restart visible; audit: switch_off');
      await button('Close').click();
      await switchChat(other);
      const otherFollowUp = await ask(true, 'What are the meadow keys?', 'Meadow keys reply.', undefined, meadow); // Explicit description sharing still reviews the request.
      assert.deepEqual(JSON.parse(otherFollowUp).messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
      for (const marker of otherFirst) assert.ok(otherFollowUp.includes(marker), `B follow-up lost ${marker}`);
      for (const marker of [orchard.n, allowed, ...first, ...second]) assert.ok(!otherFollowUp.includes(marker), `B follow-up sent A marker: ${marker}`);
      assert.equal(await notice.count(), 0);
      assert.deepEqual(drops(), ['switch_off']);
      console.log('DR-15 B untouched: exact follow-up wire retains its typed description and prior question and answer; no A markers or restart');
      await button('Close').click();
      await switchChat(dest);
      const wide = await ask(true, 'What are the keys?', 'Here are the keys.');
      for (const marker of second) assert.ok(wide.includes(marker), `missing permitted turn: ${marker}`);
      for (const marker of first) assert.ok(!wide.includes(marker), `restored withdrawn turn: ${marker}`);
      assert.equal(await notice.count(), 0);
      assert.deepEqual(drops(), ['switch_off']);
      console.log('DR-15 on: description and permitted question and answer present; withdrawn turn still absent; no new reset');
      await button('Collapse').click();
      await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
      await command('closeModel'); await until(page, f => !docs.some(d => d.path === f), dest);
      await open();
      await openChat();
      await ask(false, 'List the tables.', 'Reopened summary.');
      // DR-17: propose the same replacement twice on the copied public table.
      const state = () => page.evaluate(() => ({ bytes: snap(), hi, hist }));
      const before = await state(), review = page.locator('#ai-review');
      const replacement = 'Seasonal picking calendar', question = `Update the description of ${orchard.n} to ${replacement}.`;
      const proposal = JSON.stringify([{ op: 'setEntityDesc', e: 'E2', d: replacement }]);
      await ask(false, question, proposal, chat.getByText(/Not included: Description of FixtureOrchard: its current text was not sent/));
      assert.doesNotMatch(await chat.innerText(), /did not open Review/);
      assert.equal(await chat.getByLabel('Question').inputValue(), question);
      assert.equal(await review.isVisible(), false);
      assert.deepEqual(await state(), before);
      console.log('DR-17 off: original absent from request; replacement refused without review, model and history unchanged');

      await ask(true, question, proposal, review.getByRole('button', { name: 'Descriptions (1)', exact: true }));
      const cells = review.locator('tr.lvl3 td:visible');
      assert.deepEqual(await cells.allTextContents(), [allowed, replacement]);
      assert.deepEqual(await state(), before);
      await review.getByRole('button', { name: 'Reject' }).click();
      await chat.getByText('Rejected. Your model has not changed.').waitFor();
      assert.deepEqual(await state(), before);
      console.log(`DR-17 on: original sent; review showed ${allowed} -> ${replacement}; model and history unchanged through Reject`);

      const direct = `Add nullable recorded_on DATE to ${orchard.n}.`;
      const mixed = `C1: Describe ${orchard.n}.\nC2: ${direct}`;
      const add = JSON.stringify([{ op: 'addAttr', e: 'E2', ref: 'newDate', n: 'recorded_on', t: 'DATE', nn: false }]);
      await ask(false, 'What edits do you recommend?', mixed, chat.getByText(`C2: ${direct}`, { exact: true }));
      const clarify = chat.getByText(/These recommendations may depend on each other/);
      await ask(false, 'Apply C2 only.', add, clarify);
      assert.doesNotMatch(await chat.innerText(), /did not open Review/);
      assert.equal(await review.isVisible(), false);
      assert.deepEqual(await state(), before);
      const example = (await clarify.innerText()).split('for example: ')[1];
      assert.equal(example, direct);
      await ask(false, example, add, review.getByRole('button', { name: 'Reject' }));
      assert.match(await review.innerText(), /1 addition/);
      await review.getByRole('button', { name: 'Reject' }).click();
      assert.deepEqual(await state(), before);
      console.log('Mixed advice clarified; displayed example opened Review; Reject unchanged');

      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 720));
      const addition = { op: 'addAttr', e: 'E2', ref: 'pick', n: 'picked_on', t: 'DATE', nn: false };
      const describe = { op: 'setAttrDesc', a: 'E2.1', d: replacement }, column = `${orchard.n}.${orchard.a[0].n}`;
      const advice = `C1: Add nullable picked_on DATE to ${orchard.n}.\nC2: Describe ${column}: "${replacement}".`;
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      const dependency = 'C1 belongs in the model once the revised C2 definition is in place.';
      const refused = chat.getByText(/Not included: The other changes could not be separated safely/);
      await ask(false, 'What edits do you recommend?', `${advice}\n${dependency}`, chat.getByText(dependency, { exact: true }));
      await ask(false, 'Please apply your recommendations.', JSON.stringify([addition, describe]),
        refused.nth(0));
      assert.equal(await review.isVisible(), false);
      assert.deepEqual(await state(), before);
      const missing = { omitted: 'C2 was not provided.' };
      await ask(false, 'What edits do you recommend?', `${advice}\n${dependency}`, chat.getByText(dependency, { exact: true }).nth(1));
      await ask(false, 'Please apply your recommendations.', JSON.stringify([missing, addition]), refused.nth(1));
      assert.equal(await review.isVisible(), false);
      assert.deepEqual(await state(), before);

      const adviceRequest = 'What edits do you recommend?', numberedRequest = 'Apply C1 and C2.';
      const firstItem = chat.getByText(advice.split('\n')[0], { exact: true });
      await ask(false, adviceRequest, advice, firstItem.nth(await firstItem.count()));
      await ask(false, 'Please apply your recommendations.', JSON.stringify([{ omitted: dependency }, addition, describe]), refused.nth(2));
      assert.equal(await review.isVisible(), false);
      assert.deepEqual(await state(), before);

      const extra = 'C3: Consider a check rule.';
      await ask(false, adviceRequest, `${advice}\n${extra}`, chat.getByText(extra, { exact: true }));
      await ask(false, numberedRequest, JSON.stringify([{ ...addition, item: 'C1' }, { ...describe, item: 'C2' }]), clarify.nth(await clarify.count()));
      assert.equal(await review.isVisible(), false);
      assert.deepEqual(await state(), before);
      const keyAdvice = `C1: Rename ${orchard.n} to Fruit.\nNext, declare ${column} as an alternate key.\nC2: Add nullable picked_on DATE to ${orchard.n}.`;
      await ask(false, adviceRequest, keyAdvice, chat.getByText(keyAdvice.split('\n')[0], { exact: true }));
      const rename = { op: 'renameEntity', e: 'E2', n: 'Fruit', item: 'C1' };
      const picked = { ...addition, item: 'C2' };
      await ask(false, numberedRequest, JSON.stringify([rename, picked]), chat.getByText(/C2 was not opened for review\. Ask for it again without C1\. Describe the change directly\./));
      assert.equal(await review.isVisible(), false);
      assert.deepEqual(await state(), before);
      await ask(false, `Add nullable picked_on DATE to ${orchard.n}.`, JSON.stringify([addition]), accept);
      await review.getByRole('button', { name: 'Reject' }).click();
      assert.deepEqual(await state(), before);

      const notices = chat.getByText(/Not included: (?:C2: )?Description of FixtureOrchard\.Orchard_key/);
      const legacyNotices = await notices.allTextContents();
      assert.equal(legacyNotices.length, 3);
      const requestReview = async numbered => {
        const priorNotices = await notices.allTextContents();
        const shown = chat.getByText(`C1: Add nullable picked_on DATE to ${orchard.n}`, { exact: true });
        const wire = await ask(false, adviceRequest, JSON.stringify({ recommendations: [
          { operations: [addition], requires: [] }, { operations: [describe], requires: [] },
        ] }), shown.nth(await shown.count()));
        assert.match(wire.toString(), /recommendations.*requires/);
        await ask(false, numbered ? numberedRequest : 'Could yo uplease revise the model using your suggestions?', JSON.stringify([{ apply: ['C1', 'C2'] }]), accept);
        assert.equal((await capture()).request.mode, 'propose');
        assert.equal(await review.locator('#ai-review-counts').innerText(), '0 deletions · 0 renames · 0 changes · 1 addition · 0 descriptions');
        assert.match(await review.locator('.ai-omissions').innerText(), /Description of FixtureOrchard\.Orchard_key:.*not sent/);
        assert.deepEqual(await notices.allTextContents(), [...priorNotices, (await review.locator('.ai-omissions').innerText()).trim()]);
        assert.ok(!(await review.innerText()).includes(replacement));
        assert.deepEqual(await state(), before);
        if (process.env.AI_SHOTS) await review.screenshot({ path: path.join(process.env.AI_SHOTS, 'protected-review.png') });
      };
      await requestReview(false); await review.getByRole('button', { name: 'Reject' }).click();
      assert.deepEqual(await state(), before);
      await requestReview(true); await accept.click();
      await chat.getByText('Changes applied. One Undo restores the model.').waitFor();
      const finalNotices = await notices.allTextContents();
      assert.equal(finalNotices.length, legacyNotices.length + 2);
      assert.deepEqual(finalNotices.slice(0, legacyNotices.length), legacyNotices);
      const accepted = await state(), expected = JSON.parse(before.bytes);
      const added = JSON.parse(accepted.bytes).e.find(e => e.id === orchard.id).a.at(-1);
      expected.e.find(e => e.id === orchard.id).a.push({ id: added.id, n: 'picked_on', t: 'DATE', pk: false, nn: false });
      assert.equal(accepted.bytes, JSON.stringify(expected));
      assert.deepEqual(accepted.hist, [...before.hist, accepted.bytes]);
      await button('Collapse').click();
      const copy = path.join(ud, 'copy.erm');
      await stub(app, 'showSaveDialog', { canceled: false, filePath: copy });
      await command('saveAs'); await until(page, f => cur === f, copy);
      await page.keyboard.press('Control+z');
      assert.equal((await state()).bytes, before.bytes);
      await command('closeModel'); await until(page, f => !docs.some(d => d.path === f), copy);
      await open(copy);
      assert.deepEqual(JSON.parse((await state()).bytes), JSON.parse(accepted.bytes));
      console.log('Mixed follow-ups: unverified numbered refused; whole-plan Reject and validated numbered Accept; exact snapshot, saved copy, reopen and one Undo');
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
