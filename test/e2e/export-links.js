// A shared project can carry links in exports/: no export writes outside the project through one. A normal export and a file picked elsewhere still save.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');

const SAVES = {
  'file:export': () => window.api.exportText({ name: 'a.sql', text: 'x' }),
  'report:save': () => window.api.saveReport({ html: '<p>x</p>', kind: 'html' }),
  'image:save': () => window.api.saveImage({ kind: 'svg', data: '<svg></svg>', name: 'a' }),
};
const WRITES = { 'sql:write': ['SQL', 'a.sql', a => window.api.sqlWrite(a)], 'rdf:write': ['RDF', 'a.ttl', a => window.api.rdfWrite(a)] };

async function project() {
  const { app, page } = await launch(tmp()), dir = tmp();
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] });
  const r = await page.evaluate(() => window.api.projectNew({ model: M }));
  assert.ok(r && !r.error, JSON.stringify(r));
  const exports = path.join(dir, 'exports');
  return { app, page, exports, reset: () => fs.rmSync(exports, { recursive: true, force: true }) };
}

module.exports = test => {
  for (const [channel, save] of Object.entries(SAVES)) {
    test(`exportlinks ${channel}: a linked exports/ or file is refused; a normal or outside save works`, async () => {
      const { app, page, exports, reset } = await project(), out = tmp();
      const to = async file => { await stub(app, 'showSaveDialog', { canceled: false, filePath: file }); return page.evaluate(save); };
      reset(); fs.symlinkSync(out, exports);
      assert.ok((await to(path.join(exports, 'a.out'))).error, 'linked folder'); assert.deepStrictEqual(fs.readdirSync(out), []);
      reset(); fs.mkdirSync(exports); fs.symlinkSync(path.join(out, 'gone'), path.join(exports, 'a.out'));
      assert.ok((await to(path.join(exports, 'a.out'))).error, 'link that leads nowhere'); assert.deepStrictEqual(fs.readdirSync(out), []);
      for (const file of [path.join(exports, 'ok.out'), path.join(out, 'picked.out')]) { assert.ok(!(await to(file)).error, file); assert.ok(fs.existsSync(file)); }
      await app.close();
    });
  }
  for (const [channel, [sub, name, write]] of Object.entries(WRITES)) {
    test(`exportlinks ${channel}: a linked exports/ gets no folder made behind it`, async () => {
      const { app, page, exports, reset } = await project(), out = tmp(), file = path.join(exports, sub, name);
      reset(); fs.symlinkSync(out, exports);
      assert.ok((await page.evaluate(write, { path: file, text: 'x' })).error); assert.deepStrictEqual(fs.readdirSync(out), []);
      reset();
      assert.ok(!(await page.evaluate(write, { path: file, text: 'x' })).error); assert.ok(fs.existsSync(file));
      await app.close();
    });
  }
};
