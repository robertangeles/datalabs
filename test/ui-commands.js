// run: node test/ui-commands.js [git ref, default main] — a regroup or relabel moves ribbon commands, it never loses one:
// every command and drop-down id in RIBBON (shell.js) at the ref must still be here. Exit 1 lists what was lost; new ids are listed, not refused.
const cp = require('child_process'), fs = require('fs'), path = require('path');
const ids = src => { const s = src.indexOf('  const RIBBON = ['), r = src.slice(s, src.indexOf('\n  ];', s)); return new Set([...r.matchAll(/\b([BD])\('([A-Za-z]+)'|\['(dn[A-Za-z]+)', '/g)].map(m => (m[1] === 'D' ? 'drop:' : 'cmd:') + (m[2] || m[3]))); };
const ref = process.argv[2] || 'main';
const was = ids(cp.execFileSync('git', ['show', `${ref}:shell.js`], { cwd: path.join(__dirname, '..'), encoding: 'utf8' })), now = ids(fs.readFileSync(path.join(__dirname, '..', 'shell.js'), 'utf8'));
const lost = [...was].filter(i => !now.has(i)), added = [...now].filter(i => !was.has(i));
if (lost.length) { console.log('ribbon ids lost since', ref + ':', lost.join(' ')); process.exit(1); }
console.log(`ribbon ids: ${now.size}, none lost since ${ref}` + (added.length ? `; new: ${added.join(' ')}` : ''));
