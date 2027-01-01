const assert = require('node:assert/strict'), https = require('node:https'), dns = require('node:dns/promises');
const { EventEmitter } = require('node:events');

// The real transport constructs the request. Stop at Node's HTTPS boundary; never use DNS or a network socket.
module.exports = reply => {
  const request = https.request, lookup = dns.lookup;
  const unexpected = [];
  dns.lookup = () => { unexpected.push('DNS'); throw Error('Isolated transport cannot use DNS'); };
  https.request = options => {
    try {
      assert.deepEqual([options.hostname, options.servername, options.port, options.method, options.socketPath, options.rejectUnauthorized],
        ['openrouter.ai', 'openrouter.ai', 443, 'POST', '/run/out/openrouter.sock', true]);
    } catch (error) { unexpected.push('wrong HTTPS destination'); throw error; }
    const req = new EventEmitter(), socket = new EventEmitter(), res = new EventEmitter();
    req.destroy = socket.destroy = res.destroy = () => {};
    socket.authorized = true;
    req.end = body => {
      const { status = 200, bodyText, type = 'application/json' } = reply(options, body);
      res.statusCode = status; res.headers = { 'content-type': type };
      req.emit('finish'); req.emit('response', res);
      res.emit('data', Buffer.from(bodyText)); res.emit('end');
    };
    queueMicrotask(() => { req.emit('socket', socket); socket.emit('secureConnect'); });
    return req;
  };
  return () => { https.request = request; dns.lookup = lookup; assert.deepEqual(unexpected, []); };
};
