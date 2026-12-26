const assert = require('node:assert/strict');
const { test } = require('node:test');
const { addRel, aiView, detachRel, syncFks } = require('../model.js');
const { drop } = require('../attrmove.js');
const { build } = require('../ai-payload.js');
const { createMcpTools } = require('../mcp-tools.js');

const table = (id, n, key) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: key, t: 'INT', pk: true }] });

async function assertShared(model, name, key, visible) {
  const view = () => structuredClone(aiView(model));
  const payload = build(view(), null, {}).payload;
  const row = JSON.parse(payload.slice('<untrusted_data>\n'.length, -'\n</untrusted_data>'.length)).e.find(e => e.n === name);
  assert.ok(row, 'chat still shares the public table');
  const mcp = createMcpTools({ readModel: view, audit: async () => true });
  const answer = await mcp.call({ name: 'get_entity_structure', arguments: { entity: row.id } }, new AbortController().signal);
  assert.ok(answer.result, 'MCP returns the public table, not a refusal');
  const text = answer.result.content[0].text;
  assert.match(text, new RegExp(name));
  assert.equal(row.a.some(a => a.n === key), visible, 'chat visibility');
  assert.equal(text.includes(key), visible, 'MCP visibility');
}

for (const action of ['drag-copy FK', 'detach FK', 'drag-copy own column']) {
  for (const marked of [true, false]) {
    test(`logical ${action}: ${marked ? 'marked source stays private' : 'unmarked source stays visible'} in chat and MCP`, async () => {
      const parent = table('p', 'Source', 'SourceCanaryId'), child = table('c', 'Child', 'ChildId'), dest = table('d', 'Destination', 'DestinationId');
      const own = { id: 'own', n: 'DiagnosisCanaryCode', t: 'INT' };
      parent.a.push(own);
      if (marked) parent.sec = action === 'drag-copy own column' ? { cls: 'restricted' } : { pii: true };
      const M = { name: 'Logical', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [parent, child, dest] };
      assert.ok(addRel(M, parent.id, child.id)); syncFks(M);
      const fk = child.a.find(a => a.fk);
      assert.equal(fk.n, 'SourceCanaryId');
      await assertShared(M, child.n, fk.n, !marked);
      const src = action === 'drag-copy own column' ? own : fk;
      const target = action === 'detach FK' ? child : dest;
      if (action === 'detach FK') detachRel(M, M.r[0].id);
      else assert.ok(drop(M, src.id, target.id, { copy: true, area: 'nonkey' }).id);
      const reopened = JSON.parse(JSON.stringify(M));
      assert.ok(reopened.e.find(e => e.id === target.id).a.some(a => a.n === src.n && !a.fk), 'the native column survives locally');
      await assertShared(reopened, target.n, src.n, !marked);
      reopened.e[0].sec = marked ? undefined : { pii: true };
      await assertShared(reopened, target.n, src.n, marked);
    });
  }
}
