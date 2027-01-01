const fs = require('node:fs'), net = require('node:net'), path = require('node:path');
// This module is also preloaded by the synthetic launch, before the real main.js.
if (process.type === 'browser') {
  const lab = process.env.ER_OPENAI_LAB;
  const ask = request => new Promise((resolve, reject) => {
    const socket = net.createConnection(path.join(lab, 'issuer.sock'), () => socket.end(JSON.stringify(request)));
    let reply = '';
    socket.setEncoding('utf8').on('data', chunk => { reply += chunk; });
    socket.on('error', reject).on('end', () => { try { resolve(JSON.parse(reply)); } catch (error) { reject(error); } });
  });
  require('../../build/openai-composer').bindStartup({
    stage: path.join(lab, 'stage'), appDigest: process.env.ER_OPENAI_DIGEST, issuerKey: process.env.ER_OPENAI_ISSUER,
    execPath: process.env.ER_OPENAI_NODE, subject: 'synthetic-qa', issue: claims => ask({ claims }), lookup: slot => ask({ slot }),
  });
} else module.exports = test => {
  if (process.platform !== 'linux') return;
  test('ai isolated OpenAI: approved Sales Send reaches TLS and Accept changes the field', async () => {
    const assert = require('node:assert/strict'), https = require('node:https');
    const { once } = require('node:events'), { execFileSync } = require('node:child_process');
    const { generateKeyPairSync, sign } = require('node:crypto');
    const { OFFLINE_FILES, measureOfflineApp } = require('../../build/qa-openai-owner');
    const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
    const lab = tmp(), stage = path.join(lab, 'stage'), file = path.join(lab, 'sales.erm');
    const host = 'api.openai.com', cert = path.join(stage, 'openai-relay.pem');
    const key = path.join(lab, 'synthetic-tls.key'), posts = [], approved = [];
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    let app, tls, issuer, deny = true, subject = 'different-qa';
    try {
      for (const name of OFFLINE_FILES) {
        const dest = path.join(stage, name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(__dirname, '../..', name), dest);
      }
      execFileSync('openssl', ['req', '-config', '/dev/null', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-noenc', '-days', '1',
        '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`, '-keyout', key, '-out', cert], { stdio: 'ignore' });
      tls = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        posts.push([req.method, req.headers.host, req.url, Buffer.concat(chunks)]);
        const addition = { op: 'addAttr', e: 'E1', ref: 'added', n: 'recorded_on', t: 'DATE', nn: false };
        const content = JSON.stringify(posts.length === 1 ? { recommendations: [{ operations: [addition], requires: [] }] } : { operations: [{ apply: ['C1'] }] });
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content } }] }));
      }).listen(path.join(lab, 'openai.sock'));
      await once(tls, 'listening');
      issuer = net.createServer({ allowHalfOpen: true }, socket => {
        let buffer = '';
        socket.setEncoding('utf8').on('data', chunk => { buffer += chunk; });
        socket.on('end', () => {
          const { claims, slot } = JSON.parse(buffer);
          if (!claims) return socket.end(JSON.stringify(slot === 'ai:openai' ? 'b'.repeat(64) : null));
          if (claims.purpose === 'consent') { approved.push(claims); if (deny) return socket.end('null'); }
          const payload = JSON.stringify({ ...claims, subject, expiresAt: Date.now() + 60_000 });
          socket.end(JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') }));
        });
      }).listen(path.join(lab, 'issuer.sock'));
      await once(issuer, 'listening');
      fs.writeFileSync(file, JSON.stringify({ name: 'Sales', target: 'postgres', r: [], e: [
        { id: 'sales', n: 'Sales', x: 0, y: 0, a: [{ id: 'sid', n: 'sale_id', t: 'INT', pk: true }] },
      ] }));
      const started = await launch(lab, { preload: __filename, msgbox: [1], env: { HOME: lab, DBUS_SESSION_BUS_ADDRESS: `unix:path=${lab}/no-bus`,
        ARCHOS_AI_PREVIEW: '1', ER_OPENAI_LAB: lab, ER_OPENAI_NODE: process.execPath, ER_OPENAI_DIGEST: measureOfflineApp(stage),
        ER_OPENAI_ISSUER: publicKey.export({ type: 'spki', format: 'pem' }),
      } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'open'); await until(page, f => cur === f, file);
      await page.selectOption('#viewmode', 'logical');
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openai')), { ok: true });
      await page.evaluate(() => CMDS.askAssistant());
      const chat = page.locator('#ai-chat'), question = chat.getByLabel('Question'), review = page.locator('#ai-review');
      const diagnostic = async () => assert.fail(`Missing reply (${posts.length} POSTs, ${approved.length} approvals): ${await chat.getByRole('status', { includeHidden: true }).allTextContents()}`);
      await require('../helpers').chooseProvider(chat, 'openai');
      const submit = async text => {
        await question.fill(text);
        await chat.getByRole('button', { name: 'Send', exact: true }).click();
      };
      const before = await page.evaluate(() => snap());
      const ask = 'What edits do you recommend?';
      await submit(ask); await chat.getByText(/QA access refused/).waitFor({ timeout: 5000 });
      assert.deepEqual([approved.length, posts.length], [0, 0], 'wrong signed subject cannot request consent or send');
      subject = 'synthetic-qa';
      await submit(ask); await chat.getByText(/QA access refused/).waitFor({ timeout: 5000 });
      assert.deepEqual([posts.length, await page.evaluate(() => snap())], [0, before]);
      deny = false;
      await submit(ask);
      await chat.getByText('C1: Add nullable recorded_on DATE to Sales', { exact: true }).waitFor({ timeout: 7000 }).catch(diagnostic);
      const first = (await capture()).result.body;
      assert.equal(await page.evaluate(() => snap()), before);
      await submit('Apply C1.');
      await review.getByRole('button', { name: 'Accept all (one undo step)', exact: true }).waitFor({ timeout: 7000 }).catch(diagnostic);
      const body = (await capture()).result.body;
      assert.deepEqual(approved.slice(1).map(claims => claims.body), [first, body]);
      assert.deepEqual(posts, [first, body].map(body => ['POST', host, '/v1/chat/completions', Buffer.from(body)]));
      assert.equal(await page.evaluate(() => snap()), before);
      await review.getByRole('button', { name: 'Accept all (one undo step)', exact: true }).click();
      assert.deepEqual(await page.evaluate(() => M.e[0].a.map(({ n, t, nn }) => [n, t, !!nn])), [['sale_id', 'INT', false], ['recorded_on', 'DATE', false]]);
      await chat.getByRole('button', { name: 'Collapse', exact: true }).click();
      await page.keyboard.press('Control+z'); await until(page, b => snap() === b, before);
      console.log('OpenAI Sales: wrong QA and denial 0 POSTs; recommendation + apply 2 exact TLS POSTs; Review unchanged; Accept added recorded_on DATE; Undo restored baseline');
    } finally {
      await app?.close(); tls?.closeAllConnections(); tls?.close(); issuer?.close();
      fs.rmSync(lab, { recursive: true, force: true });
    }
  });
};
