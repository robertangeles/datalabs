// Reads a SQL file into a schema and a model in a worker thread (main.js ddl:import), so a big file never freezes the app's main process.
// The file is read here, not sent over; parseDDL's budget makes a file it cannot read in time fail with a clear message.
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const { parseDDL } = require('./ddlparse.js');
const { schemaToModel } = require('./reverse.js');

try {
  const { file, dialect, budgetMs, coRe } = workerData;
  const p = parseDDL(fs.readFileSync(file, 'utf8'), dialect, { budgetMs });
  const reply = !p.schema.tables.length && !p.schema.views.length ? { error: 'No CREATE TABLE or CREATE VIEW statements found in this file.', warnings: p.warnings }
    : (r => ({ model: r.model, schema: p.schema, warnings: [...p.warnings, ...r.warnings], read: p.warnings, source: file, statements: p.statements, order: p.order }))(schemaToModel(p.schema, dialect, coRe)); // (the shape finishImport gives the other imports)
  parentPort.postMessage({ ok: true, reply });
} catch (e) { parentPort.postMessage({ ok: false, error: String((e && e.message) || e) }); }
