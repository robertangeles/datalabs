// node test/win/make-project.js <folder>: a project folder (git repository + model + .adlproj file) for the Windows double-click check; prints the .adlproj path.
const fs = require('fs'), path = require('path'), git = require('../../git.js'), REPO = require('../../repo.js');
const { sample } = require('../fixtures');
(async () => {
  const dir = path.resolve(process.argv[2]); fs.mkdirSync(dir, { recursive: true });
  const M = sample(); M.name = 'DoubleClickShop';
  await git.init(dir);
  for (const [name, text] of REPO.toFiles(M)) { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  await git.commit(dir, REPO.toFiles(M), 'start', { name: 'CI', email: 'ci@example.com' });
  const f = path.join(dir, path.basename(dir) + '.adlproj');
  fs.writeFileSync(f, JSON.stringify({ kind: 'project', format: 1, app: 'Archos DataLabs' }) + '\n');
  console.log(f);
})().catch(e => { console.error(e); process.exit(1); });
