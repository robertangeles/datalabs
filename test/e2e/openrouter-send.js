const fs = require('node:fs'), path = require('node:path'), net = require('node:net');

if (process.type === 'browser') {
  const { ER_USER_DATA: home, ER_ROUTER_PIN: issuerKey, ER_ROUTER_SHA: appDigest, ER_ROUTER_NODE: execPath } = process.env;
  const proof = (claims, signal) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const socket = net.createConnection({ path: path.join(home, 'proof.sock'), signal }, () => socket.end(JSON.stringify(claims)));
    let data = '';
    socket.setEncoding('utf8').on('error', reject).on('data', s => { data += s; });
    socket.on('end', () => { try { resolve(JSON.parse(data)); } catch (error) { reject(error); } });
  });
  require('../../build/openai-composer').bindStartup({ provider: 'openrouter', stage: path.join(home, 'stage'),
    issuerKey, appDigest, execPath, subject: 'offline', proof });
} else module.exports = test => {
  if (process.platform !== 'linux') return;
  test('OpenRouter protected Sales Send: advice, Apply C1, Accept and Undo', async () => {
    const assert = require('node:assert/strict'), https = require('node:https'), { once } = require('node:events');
    const { generateKeyPairSync, sign } = require('node:crypto');
    const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
    const home = tmp(), file = path.join(home, 'sales.erm'), key = path.join(home, 'test.key');
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const posts = [], approvals = [], model = 'deepseek/deepseek-v4.1-flash-1214';
    let app, tls, issuer;
    try {
      const { stage } = require('../../build/qa-openrouter').stageOpenRouter(path.join(home, 'stage'));
      const cert = path.join(stage, 'router.pem');
      require('node:child_process').execFileSync('openssl', ['req', '-config', '/dev/null', '-x509', '-newkey', 'ec',
        '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-noenc', '-days', '1', '-subj', '/CN=openrouter.ai',
        '-addext', 'subjectAltName=DNS:openrouter.ai', '-keyout', key, '-out', cert], { stdio: 'ignore' });
      tls = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        posts.push([req.method, req.headers.host, req.url, Buffer.concat(chunks)]);
        const add = { op: 'addAttr', e: 'E1', ref: 'rec', n: 'recorded_on', t: 'DATE', nn: false };
        const content = JSON.stringify(posts.length === 1 ? { recommendations: [{ operations: [add], requires: [] }] } : [{ apply: ['C1'] }]);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ provider: 'DeepSeek', choices: [{ message: { content } }] }));
      }).listen(path.join(home, 'router.sock'));
      await once(tls, 'listening');
      issuer = net.createServer({ allowHalfOpen: true }, socket => {
        let data = '';
        socket.setEncoding('utf8').on('data', s => { data += s; }).on('end', () => {
          const claims = JSON.parse(data);
          if (claims.purpose === 'consent' && approvals.push(claims) === 1) return socket.end('null');
          const payload = JSON.stringify({ ...claims, subject: 'offline', expiresAt: Date.now() + 25000 });
          socket.end(JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') }));
        });
      }).listen(path.join(home, 'proof.sock'));
      await once(issuer, 'listening');
      fs.writeFileSync(file, JSON.stringify({ name: 'Sales', target: 'postgres', r: [], e: [
        { id: 'sales', n: 'Sales', x: 0, y: 0, a: [{ id: 'sid', n: 'sale_id', t: 'INT', pk: true }] },
      ] }));
      const started = await launch(home, { preload: __filename, env: { HOME: home, DBUS_SESSION_BUS_ADDRESS: `unix:path=${home}/no-bus`,
        ARCHOS_AI_PREVIEW: '1', ER_ROUTER_NODE: process.execPath, ER_ROUTER_PIN: publicKey.export({ type: 'spki', format: 'pem' }),
        ER_ROUTER_SHA: require('../../build/qa-openai-owner').measureOfflineApp(stage) } });
      app = started.app; const { page } = started, capture = await trackAiPreviews(app);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'open'); await until(page, f => cur === f, file);
      await page.selectOption('#viewmode', 'logical');
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openrouter')), { ok: true });
      await page.evaluate(() => CMDS.askAssistant());
      const chat = page.locator('#ai-chat'), question = chat.getByLabel('Question'), review = page.locator('#ai-review');
      await chat.getByLabel('Provider').selectOption('openrouter');
      await chat.getByLabel('Model', { exact: true }).selectOption(model, { timeout: 4000 });
      const snapshot = () => page.evaluate(() => snap()), before = await snapshot();
      const field = page.locator('#cv g[data-e="sales"]').getByText('recorded_on', { exact: true });
      const submit = async text => { await question.fill(text); await question.press('Enter'); };
      const ask = 'What edits do you recommend?';
      await submit(ask); await chat.getByText(/HTTPS request refused/).waitFor({ timeout: 5000 });
      assert.equal(approvals.length, 1); assert.equal(posts.length, 0);
      await submit(ask);
      await chat.getByText('C1: Add nullable recorded_on DATE to Sales', { exact: true }).waitFor({ timeout: 7000 });
      const first = (await capture()).result.body;
      assert.equal(await snapshot(), before);
      await submit('Apply C1.');
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      await accept.waitFor({ timeout: 7000 });
      const previews = [first, (await capture()).result.body];
      assert.deepEqual(approvals.slice(1).map(a => a.preview), previews);
      const locked = previews.map(s => `${s.slice(0, -1)},"provider":{"only":["deepseek"],"allow_fallbacks":false}}`);
      assert.deepEqual(approvals.slice(1).map(a => a.body), locked);
      assert.deepEqual(posts, locked.map(s => ['POST', 'openrouter.ai', '/api/v1/chat/completions', Buffer.from(s)]));
      assert.equal(await snapshot(), before);
      assert.equal(await field.count(), 0);
      await accept.click(); await chat.getByText('Changes applied. One Undo restores the model.').waitFor();
      await field.waitFor({ state: 'visible', timeout: 5000 });
      assert.deepEqual(await page.evaluate(() => M.e[0].a.map(a => [a.n, a.t])), [['sale_id', 'INT'], ['recorded_on', 'DATE']]);
      await chat.getByRole('button', { name: 'Collapse', exact: true }).click();
      await page.keyboard.press('Control+z'); await until(page, b => snap() === b, before);
      assert.equal(await field.count(), 0);
      console.log('OpenRouter Sales: denied 0 POSTs, 2 exact DeepSeek-only TLS POSTs, Accept added recorded_on DATE, Undo restored baseline');
    } finally {
      await app?.close(); issuer?.close(); tls?.close(); fs.rmSync(home, { recursive: true });
    }
  });
};
