// The Reverse Engineer form offers "No encryption" next to "Use TLS"; with neither ticked the connection is the default plan of db.js (see test/db.tls.test.js). Security review L6.
const assert = require('assert');
const { launch, stub, tmp, cmd } = require('../helpers');

module.exports = test => {
  test('dbtlsui1: Use TLS and No encryption exclude each other and reach the connection settings', async () => {
    const { app, page } = await launch(tmp()); await cmd(page, 'import'); await page.selectOption('#imp-kind', 'postgres');
    const conn = () => page.evaluate(() => { const c = impConn(); return { ssl: c.ssl, sslInsecure: c.sslInsecure, plain: c.plain }; });
    assert.deepStrictEqual(await conn(), { ssl: false, sslInsecure: false, plain: false }, 'nothing ticked: the default plan');
    const form = await page.textContent('#imp-db'); // (the default of a server that offers no TLS is a refusal, not a plain retry: the form says so and names the tick)
    assert.ok(/this computer is not encrypted/.test(form) && /a server that offers none stops the connection \(tick No encryption to connect without TLS/.test(form) && !/plain text only if it has none/.test(form), 'the form says what the default does: ' + form);
    await page.check('#imp-plain'); assert.deepStrictEqual(await conn(), { ssl: false, sslInsecure: false, plain: true });
    await page.check('#imp-ssl'); assert.strictEqual(await page.locator('#imp-plain').isDisabled(), true, 'TLS wins'); assert.deepStrictEqual(await conn(), { ssl: true, sslInsecure: false, plain: false });
    await page.uncheck('#imp-ssl'); assert.strictEqual(await page.locator('#imp-plain').isDisabled(), false);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
  // Security review of the connection step: a kind the wizard cannot read yet must never be sent to another protocol's reader, nor have its saved password fetched.
  test('dbkind1: db:reverse and db:schemas refuse a kind that has no reader or lister before any connection or saved-password lookup', async () => {
    const { app, page } = await launch(tmp());
    const reverse = kind => page.evaluate(k => api.reverseDb({ kind: k, host: '127.0.0.1', port: 1, user: 'u', password: 'pw-leak-check-1', database: 'd' }), kind);
    const schemas = kind => page.evaluate(k => api.listSchemas({ kind: k, host: '127.0.0.1', port: 1, user: 'u', password: 'pw-leak-check-1', database: 'd' }), kind);
    for (const kind of ['postgres', 'mysql', 'sqlserver', 'oracle', 'db2']) { const e = (await reverse(kind)).error; assert.ok(e && !/not available|unknown database kind/.test(e) && !e.includes('pw-leak-check-1'), `${kind} reaches its own reader and the refusal to connect says no password: ${e}`); }
    for (const kind of ['postgres', 'sqlserver', 'oracle', 'db2']) { const e = (await schemas(kind)).error; assert.ok(e && !/not available|unknown database kind/.test(e) && !e.includes('pw-leak-check-1'), `${kind} has a schema lister: ${e}`); }
    assert.ok(/Several schemas are not available for mysql in this build/.test((await schemas('mysql')).error), 'a kind with a reader but no lister');
    assert.ok(/unknown database kind/.test((await reverse('informix')).error) && /unknown database kind/.test((await schemas('informix')).error), 'a kind parseConn does not know');
    assert.ok(/unknown database kind/.test((await reverse('__proto__')).error) && /unknown database kind/.test((await schemas('__proto__')).error), 'nor an inherited name');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
