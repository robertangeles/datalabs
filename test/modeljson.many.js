// run: node test/modeljson.many.js <folder of model.json files> — imports each, writes Databricks and Snowflake scripts, reads them back, compares, and runs the golden-thread checks.
const fs = require('fs'), path = require('path');
const MJ = require('../modeljson.js'), U = require('../usage.js'), d = require('../ddl.js'), P = require('../ddlparse.js'), R = require('../reverse.js'), C = require('../compare.js'), m = require('../model.js'), REPO = require('../repo.js');
const dir = process.argv[2], rows = []; let bad = 0;
for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
  const row = { file: f.replace('.json', '') }; const t0 = Date.now();
  try {
    const { model: M, report } = MJ.fromJson(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); row.ms = Date.now() - t0;
    Object.assign(row, { dom: report.domains, ent: M.e.length, attr: M.e.reduce((n, e) => n + e.a.length, 0), rel: M.r.length, met: (M.metrics || []).length, unres: report.unresolvedForeignKeys.length, warn: report.warnings.length });
    if (m.validate(M)) throw new Error('invalid: ' + m.validate(M));
    for (const t of ['databricks', 'snowflake']) {
      const sql = d.sql(M, t), back = R.schemaToModel(P.parseDDL(sql, t).schema, t), N = back.model;
      if (back.warnings.length) throw new Error(`${t}: ${back.warnings.length} warnings re-reading the script: ${back.warnings[0]}`);
      if (d.sql(N, t) !== sql) throw new Error(`${t}: script differs after a round trip`);
      const diff = C.diffSchemas(d.toSchema(M, t), d.toSchema(N, t), t, {}).items.length; if (diff) throw new Error(`${t}: ${diff} differences when comparing the model with its re-import`);
      row[t[0] + 'kb'] = Math.round(sql.length / 1024);
    }
    const files = REPO.toFiles(M), back = REPO.fromFiles(files).model; if (back.e.length !== M.e.length || (back.concepts || []).length !== (M.concepts || []).length) throw new Error('repository round trip lost objects');
    const chk = U.threadCheck(M); row.checks = `${chk.passed}/${chk.total}`; row.failing = chk.checks.filter(c => !c.ok).map(c => c.name.replace('Every ', '').replace(' has a', ': no')).join('; ');
    row.ok = true;
  } catch (e) { row.ok = false; row.err = e.message.slice(0, 160); bad++; }
  rows.push(row);
}
console.table(rows.map(r => ({ model: r.file, ok: r.ok ? 'OK' : 'FAIL', ms: r.ms, domains: r.dom, entities: r.ent, attributes: r.attr, relationships: r.rel, metrics: r.met, 'bad FKs': r.unres, notes: r.warn, 'dbx KB': r.dkb, 'snow KB': r.skb, thread: r.checks, 'not complete': r.failing || r.err })));
process.exit(bad ? 1 : 0);
