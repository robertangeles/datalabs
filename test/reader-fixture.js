// Synthetic scenarios selected by trusted test argv, never production IPC.
const { serve } = require('../reader-child');
const mode = process.argv[2];
serve(async signal => {
  if (mode === 'stubborn') { process.on('SIGTERM', () => {}); await new Promise(() => {}); }
  if (mode === 'loop') { for (;;) { /* Block this synthetic reader's event loop. */ } }
  if (mode === 'crash') process.exit(7);
  if (mode === 'fail') throw new Error('private diagnostic');
  if (mode === 'active' || mode === 'cancel') await new Promise(resolve => signal.addEventListener('abort', resolve));
  if (mode === 'cancel') { await new Promise(r => setTimeout(r, 20)); process.send({ t: 'hb', phase: 'close', n: 1, plain: false }); }
}, { heartbeatMs: 100 });
