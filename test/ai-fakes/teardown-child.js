// A pending scripted response must not keep the test process alive after teardown.
const http = require('http');
const { setTimeout: delay } = require('timers/promises');
const { createProvider, slow } = require('./provider');

(async () => {
  const p = await createProvider();
  p.script(slow(60000));
  const req = http.get(p.url + '/v1/messages');
  req.on('error', () => {}); // close() deliberately destroys the active socket.
  while (p.requests[0]?.behaviour !== 'slow') await delay(10);
  await p.close();
  console.log('closed with a slow response pending');
})().catch(e => { console.error(e); process.exit(1); });