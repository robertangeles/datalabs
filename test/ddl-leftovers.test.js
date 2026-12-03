// run: node test/ddl-leftovers.test.js — DDL leftovers: users, roles and permissions, SQL Server rules / defaults / user datatypes as objects, check constraint names and
// table-level checks, PostgreSQL identity, multiple-file output, Capacity Planning.
const assert = require('assert');
const MD = require('../model.js'), D = require('../ddl.js'), X = require('../dictionary.js'), R = require('../repo.js'), C = require('../capacity.js');
const lines = s => s.split('\n');
const mk = () => ({ v: 2, e: [{ id: 'c', n: 'Customer', x: 0, y: 0, a: [{ id: 'c1', n: 'Customer Id', t: 'CHAR(10)', pk: true }] }], r: [] });
const full = () => {
  const M = mk(), df = X.add(M, 'default', { n: 'DefActive', x: "'A'" }), z = X.add(M, 'default', { n: 'Def Zero', x: '0' }), pr = X.add(M, 'rule', { n: 'PosRule', x: '@var > 0' }), sr = X.add(M, 'rule', { n: 'Status Rule', x: "@var IN ('A','I')" });
  const u = X.add(M, 'udt', { n: 'MoneyAmt', t: 'DECIMAL(12,2)', df: z.id, ru: pr.id }), dom = X.add(M, 'domain', { n: 'StatusDom', an: 'Status', cn: 'Status', t: 'CHAR(1)', df: df.id, ru: sr.id });
  M.e[0].a.push({ id: 'a2', n: 'Def Col', t: 'CHAR(1)', df: df.id }, { id: 'a3', n: 'Rule Col', t: 'INTEGER', ru: pr.id }, { id: 'a4', n: 'Amt', t: 'CHAR(1)', udt: u.id }, { id: 'a5', n: 'Status', t: 'CHAR(1)', dom: dom.id });
  return M;
};
const BIND = { ruleMode: 'bind', defMode: 'bind', ruleDrop: true, defDrop: true, udtDrop: true };

{ // SQL Server, sp_bindrule / sp_bindefault and every DROP ticked: drop type, defaults, rules, type, the table without defaults or checks, the binds, the verification
  const s = D.sql(full(), 'sqlserver', BIND), L = lines(s);
  assert.ok(s.startsWith('EXEC sp_droptype  MoneyAmt\ngo\n'), 'sp_droptype first, with two spaces');
  const dz = `IF OBJECT_ID('"Def Zero"') IS NOT NULL\nBEGIN\n    DROP DEFAULT "Def Zero"\n    PRINT 'Dropped default "Def Zero"'\nEND\ngo\nCREATE DEFAULT "Def Zero" AS 0\ngo`;
  assert.ok(s.includes(dz), 'DROP guard, then CREATE DEFAULT, a name with a space double-quoted');
  assert.ok(s.indexOf('CREATE DEFAULT "Def Zero"') < s.indexOf('CREATE DEFAULT DefActive') && s.indexOf('CREATE DEFAULT DefActive') < s.indexOf('CREATE RULE PosRule') && s.indexOf('CREATE RULE "Status Rule" AS @var IN (\'A\',\'I\')') < s.indexOf('CREATE TYPE MoneyAmt FROM decimal(12,2) NOT NULL\ngo') && s.indexOf('CREATE TYPE') < s.indexOf('CREATE TABLE'), 'defaults alphabetically, then rules, then the type, then the table; @var is left as written');
  const t = s.slice(s.indexOf('CREATE TABLE')), tab = t.slice(0, t.indexOf('go'));
  assert.ok(!/DEFAULT|CHECK/.test(tab) && /\[Def Col\] +char\(1\) +NULL,/.test(tab) && /Amt +MoneyAmt +NOT NULL,/.test(tab), 'no inline default or check in the columns');
  const binds = ['EXEC sp_bindefault DefActive, "Customer.[Def Col]"', 'EXEC sp_bindefault "Def Zero", "Customer.Amt"', 'EXEC sp_bindefault DefActive, "Customer.Status"', 'EXEC sp_bindrule PosRule, "Customer.[Rule Col]"', 'EXEC sp_bindrule PosRule, "Customer.Amt"', 'EXEC sp_bindrule "Status Rule", "Customer.Status"'];
  assert.ok(s.includes(binds.map(b => b + '\ngo').join('\n')), 'all defaults first, then all rules, column order within each'); assert.ok(s.indexOf(binds[5]) < s.indexOf("IF OBJECT_ID('Customer')"), 'the binds come before the verification code');
  assert.ok(!/sp_bind\w+ [^\n]*MoneyAmt/.test(s), 'the type itself is not bound: its default and rule bind to the column');
  // inline mode (the defaults): only CREATE TYPE is an object
  const i = D.sql(full(), 'sqlserver'); assert.ok(!/CREATE (DEFAULT|RULE)|sp_bind|sp_droptype/.test(i) && /Amt +MoneyAmt +DEFAULT 0 NOT NULL\n +CHECK \(Amt > 0\),/.test(i));
  // the options: no rules / no defaults / no user datatypes
  const nr = D.sql(full(), 'sqlserver', { rules: false }); assert.ok(!/CHECK/.test(nr) && /DEFAULT 'A'/.test(nr), 'Generate Rules off: no rule is written');
  const nd = D.sql(full(), 'sqlserver', { defaults: false }); assert.ok(!/DEFAULT/.test(nd) && /CHECK/.test(nd));
  const nu = D.sql(full(), 'sqlserver', { udts: false }); assert.ok(!/CREATE TYPE/.test(nu) && /Amt +decimal\(12, 2\) +DEFAULT 0 NOT NULL/.test(nu), 'without the user datatype the column carries the base type, default, rule and NOT NULL');
  // only SQL Server has these switches: elsewhere every default and rule stays inline whatever the options say
  for (const d of D.DIALECTS.filter(x => x !== 'sqlserver')) assert.strictEqual(D.sql(full(), d, BIND), D.sql(full(), d), d + ': inline');
}

{ // check constraint NAME and the table-level layout
  const M = full(); M.e[0].a.push({ id: 'a6', n: 'Age', t: 'INTEGER', def: '5', rt: '@var < 200', rn: 'ckAge' }); assert.strictEqual(MD.validate(M), null);
  const s = D.sql(M, 'sqlserver'); assert.match(s, /Age +int +DEFAULT 5 NULL\n +CONSTRAINT ckAge CHECK \(Age < 200\),/, 'DEFAULT before NULL; the named check on its own line');
  assert.ok(!/ckAge/.test(D.sql(M, 'sqlserver', { colConName: false })) && /CHECK \(Age < 200\)/.test(D.sql(M, 'sqlserver', { colConName: false })), 'Generate Column Constraint Name off');
  assert.ok(!/CHECK/.test(D.sql(M, 'sqlserver', { colConstraint: false })), 'Generate Column Constraint off');
  const T = D.sql(M, 'sqlserver', { tableCheck: true }), a = T.indexOf('CHECK ([Rule Col] > 0),'), b = T.indexOf('CHECK (Amt > 0),'), c = T.indexOf("CHECK (Status IN ('A','I')),"), d = T.indexOf('CONSTRAINT ckAge CHECK (Age < 200),'), p = T.indexOf('CONSTRAINT PK1');
  assert.ok(a > 0 && a < b && b < c && c < d && d < p, 'the column checks become table lines in column order, a named one keeps its name, then the key');
  assert.ok(!/\n +CHECK \(Amt/.test(T.slice(0, T.indexOf('CONSTRAINT PK1')).split('\n').filter(l => /^ {19}/.test(l)).join('\n')), 'nothing is left under the columns');
  M.e[0].ck = [{ id: 'k1', n: 'CK Seq', x: '"Customer Id" > 0' }]; const E = D.sql(M, 'oracle', { tableCheck: true }); assert.ok(E.indexOf('CONSTRAINT "CK Seq" CHECK') < E.indexOf('CHECK ("Rule Col" > 0)'), 'the table\'s own checks come before the columns\'');
  assert.ok(/CONSTRAINT ckAge CHECK \(Age < 200\)/.test(D.tableDdl(M, 'c', 'sqlserver')), 'the Table Editor DDL tab writes the checks at table level');
  for (const d of ['db2', 'snowflake']) assert.match(D.sql(M, d, { tableCheck: true }), /CONSTRAINT ckAge CHECK/);
  assert.ok(/ALTER TABLE Customer ADD \n +CONSTRAINT ckAge CHECK \(Age < 200\)/.test(D.sql(M, 'databricks', { tableCheck: true })), 'Databricks: ALTER TABLE ... ADD');
  M.e[0].a[5].rn = 'a b'; assert.match(D.sql(M, 'sqlserver'), /CONSTRAINT \[a b\] CHECK/); M.e[0].a[5].rn = 'x\nDROP'; assert.ok(MD.validate(M)); assert.throws(() => D.sql(M, 'sqlserver'), /control character/);
}

{ // PostgreSQL identity
  const M = mk(); M.e[0].a.push({ id: 'i', n: 'Age', t: 'INTEGER', ai: true, seed: 100, inc: 5 });
  assert.match(D.sql(M, 'postgres'), /"Age" +integer +GENERATED ALWAYS AS IDENTITY \(START WITH 100 INCREMENT BY 5\),\n/, 'ALWAYS, START WITH / INCREMENT BY, no NOT NULL');
  M.e[0].a[1].gbd = true; assert.match(D.sql(M, 'postgres'), /GENERATED BY DEFAULT AS IDENTITY \(START WITH 100 INCREMENT BY 5\),/); assert.ok(!/BY DEFAULT/.test(D.sql(M, 'oracle')), 'Generated by Default is PostgreSQL only');
  M.e[0].a[1].gbd = 'yes'; assert.ok(MD.validate(M), 'bad gbd refused');
}

{ // the foreign key of the SQL Server script: three lines, `go` right under it, the action clause on the REFERENCES line; the other platforms stay on one line
  const M = { v: 2, target: 'sqlserver', e: [{ id: 'p', n: 'Cust', x: 0, y: 0, a: [{ id: 'p1', n: 'Cust Id', t: 'CHAR(10)', pk: true }] }, { id: 'c', n: 'Ord3', x: 0, y: 0, a: [{ id: 'c1', n: 'Ord Id', t: 'CHAR(10)', pk: true }] }], r: [] }; MD.addRel(M, 'p', 'c', {}); M.r[0].trg = { p: { u: 'C', d: 'SN' } };
  assert.ok(D.sql(M, 'sqlserver').includes('ALTER TABLE Ord3 ADD CONSTRAINT RefCust1 \n    FOREIGN KEY ([Cust Id])\n    REFERENCES Cust([Cust Id]) ON UPDATE CASCADE ON DELETE SET NULL\ngo'));
  assert.ok(D.sql(M, 'postgres').includes('ALTER TABLE "Ord3" ADD CONSTRAINT "RefCust1" \n    FOREIGN KEY ("Cust Id")\n    REFERENCES "Cust"("Cust Id") ON DELETE SET NULL ON UPDATE CASCADE\n;'));
}

// ---- users, roles and permissions
const sec = () => { const M = full(); Object.assign(M, { dbusers: [{ id: 'u1', n: 'Report User', login: 'rep_login', pw: 'pw1' }], dbroles: [{ id: 'r1', n: 'Data Writers', ni: true }] });
  M.e[0].gr = [{ id: 'g1', to: 'Report User', priv: ['INSERT', 'SELECT', 'DELETE'] }, { id: 'g2', to: 'Data Writers', priv: ['DELETE', 'UPDATE'], rv: ['SELECT'] }]; assert.strictEqual(MD.validate(M), null); return M; };
const ALL = { perms: true, users: ['u1'], roles: ['r1'] };
{
  const M = sec(), ms = D.sql(M, 'sqlserver', ALL);
  assert.ok(ms.includes('/* Role: Data_Writers */\nCREATE ROLE "Data Writers"\ngo') && ms.includes('/* User: Report_User */\nCREATE USER Report_User FOR LOGIN rep_login\ngo'), 'SQL Server: names with _ in the headers and CREATE USER, the role double-quoted');
  assert.ok(ms.indexOf('Role: Data_Writers') < ms.indexOf('User: Report_User') && ms.indexOf('User: Report_User') < ms.indexOf('Table: Customer') && ms.indexOf('CREATE TYPE') < ms.indexOf('Role:'), 'type, role, user, then the tables');
  const g = ['GRANT DELETE ON Customer TO Report_User', 'GRANT INSERT ON Customer TO Report_User', 'GRANT SELECT ON Customer TO Report_User', 'GRANT DELETE ON Customer TO [Data Writers]', 'REVOKE SELECT ON Customer FROM [Data Writers]', 'GRANT UPDATE ON Customer TO [Data Writers]'];
  assert.ok(ms.endsWith(g.map(x => x + '\ngo').join('\n') + '\n'), 'at the very end, users first, privileges alphabetical with the REVOKE in place, one statement each, the grantee quoted');
  assert.ok(ms.indexOf(g[0]) > ms.indexOf('Could not create table Customer'), 'after the verification block');
  assert.ok(!/Role: |User: /.test(D.sql(M, 'sqlserver', { perms: true })) && !/GRANT/.test(D.sql(M, 'sqlserver', { users: ['u1'], roles: ['r1'] })), 'nothing is written unless ticked / Generate object permission is on');
  const o = D.sql(M, 'oracle', ALL);
  assert.ok(o.indexOf('Role: Data_Writers') < o.indexOf('User: Report_User') && o.includes('CREATE ROLE "Data Writers" NOT IDENTIFIED\n;') && o.includes("CREATE USER Report_User IDENTIFIED BY 'pw1'\n;"), 'Oracle: roles before users, the password a literal');
  // the Oracle user options of the User Wizard: authentication kind, Account Locked, Password Encrypted / Expired, tablespaces and profile
  const uo = JSON.parse(JSON.stringify(M)); Object.assign(uo.dbusers[0], { dts: 'users_ts', tts: 'temp_ts', prof: 'app_profile', lock: true, expire: true, penc: true });
  assert.strictEqual(MD.validate(uo), null); assert.ok(D.sql(uo, 'oracle', ALL).includes('CREATE USER Report_User IDENTIFIED BY "pw1"\n    DEFAULT TABLESPACE users_ts\n    TEMPORARY TABLESPACE temp_ts\n    PROFILE app_profile\n    PASSWORD EXPIRE\n    ACCOUNT LOCK\n;'), 'Oracle: one indented line per clause, PASSWORD EXPIRE before ACCOUNT LOCK, Password Encrypted = a double-quoted literal');
  { const o2 = (u) => D.oracleUser({ n: 'usr1', pw: 'pw1', ...u }); // the three texts of the DDL page
    assert.strictEqual(o2({}), "CREATE USER usr1 IDENTIFIED BY 'pw1'"); assert.strictEqual(o2({ lock: true, expire: true }), "CREATE USER usr1 IDENTIFIED BY 'pw1'\n    PASSWORD EXPIRE\n    ACCOUNT LOCK"); assert.strictEqual(o2({ lock: true, expire: true, penc: true }), 'CREATE USER usr1 IDENTIFIED BY "pw1"\n    PASSWORD EXPIRE\n    ACCOUNT LOCK'); }
  uo.dbusers[0].pwk = 'external'; assert.ok(D.sql(uo, 'oracle', ALL).includes('CREATE USER Report_User IDENTIFIED EXTERNALLY\n    DEFAULT TABLESPACE'), 'Externally'); uo.dbusers[0].pwk = 'global'; assert.ok(D.sql(uo, 'oracle', ALL).includes("IDENTIFIED GLOBALLY AS ''\n    DEFAULT"), 'Globally');
  uo.dbusers[0].pwk = 'bogus'; assert.ok(MD.validate(uo), 'a bad kind is refused'); uo.dbusers[0].pwk = 'external'; uo.dbusers[0].dts = 'x"; DROP TABLE y; --'; assert.ok(MD.validate(uo), 'a tablespace name is checked like a user name');
  const og = ['GRANT DELETE ON Customer TO Report_User', 'GRANT INSERT ON Customer TO Report_User', 'GRANT SELECT ON Customer TO Report_User', 'GRANT DELETE ON Customer TO "Data Writers"', 'REVOKE SELECT ON Customer FROM "Data Writers"', 'GRANT UPDATE ON Customer TO "Data Writers"'];
  assert.ok(o.includes('\n\n\n\n' + og.map(x => x + '\n;').join('\n')), 'Oracle: after the table, three blank lines, no blank line between statements');
  M.e[0].gr[0].priv.push('ALTER'); assert.ok(D.sql(M, 'oracle', ALL).includes('GRANT ALTER ON Customer TO Report_User\n;\nGRANT DELETE'), 'ALTER is first, and Oracle\'s'); assert.ok(!/ALTER ON/.test(D.sql(M, 'sqlserver', ALL)), 'ALTER and INDEX are Oracle privileges only');
  for (const d of ['postgres', 'mysql', 'db2', 'snowflake', 'databricks', 'sqlite']) { const x = D.sql(M, d, ALL); assert.ok(!/CREATE (USER|ROLE)/.test(x), d + ': users and roles are SQL Server and Oracle only'); }
  // the comment order on Oracle: column comments, the permissions, then the table comment
  M.e[0].d = 'A customer.'; M.e[0].a[1].d = 'Id'; const oc = D.sql(M, 'oracle', { ...ALL, comments: true, colComments: true }); assert.ok(oc.indexOf('COMMENT ON COLUMN') < oc.indexOf('GRANT ALTER') && oc.indexOf('GRANT ALTER') < oc.indexOf('COMMENT ON TABLE'));
  assert.ok(!/GRANT|REVOKE/.test(D.sql(M, 'oracle')), 'permissions are off unless asked for'); assert.ok(D.lint(M, 'postgres').some(l => /ALTER and INDEX are Oracle privileges/.test(l.msg)) && !D.lint(M, 'oracle').some(l => /ALTER and INDEX/.test(l.msg)) && D.lint(M, 'postgres').some(l => /Users and roles are written for SQL Server and Oracle only/.test(l.msg)) && D.lint(M, 'oracle').some(l => /password is written/.test(l.msg)));
}

{ // hostile names, passwords and logins: refused by validation, quoted or escaped by the exporter, never a second statement (all 8 dialects)
  const strip = t => t.replace(/\/\*[\s\S]*?\*\/|--[^\n]*|'(?:[^']|'')*'|"(?:[^"]|"")*"|\[(?:[^\]]|\]\])*\]|`(?:[^`]|``)*`/g, ' '); // one pass: the first token that starts wins
  const hostile = ['x"; DROP TABLE y; --', "x'; DROP TABLE y; --", 'x] ; DROP TABLE y; [', 'x`; DROP TABLE y; `', 'x*/ DROP TABLE y; /*', 'x;DROP TABLE y', 'x\nDROP TABLE y'];
  for (const h of hostile) for (const [f, set] of [['dbusers', u => ({ ...u, n: h })], ['dbusers', u => ({ ...u, login: h })], ['dbroles', r => ({ ...r, n: h })]]) {
    const M = sec(); M[f] = M[f].map(set); assert.ok(MD.validate(M), `${f}: ${JSON.stringify(h)} is refused`);
    for (const d of D.DIALECTS) { let out; try { out = D.sql(M, d, ALL); } catch (e) { assert.match(e.message, /Refusing to export/); continue; } assert.ok(!/DROP TABLE y/.test(strip(out)), `${d}: the exporter quotes ${JSON.stringify(h)} (${f})`); }
  }
  const M = sec(); M.dbusers[0].pw = "p'w\\'; DROP TABLE y; --"; assert.strictEqual(MD.validate(M), null, 'a password is data: any text without control characters');
  for (const d of D.DIALECTS) assert.ok(!/DROP TABLE y/.test(strip(D.sql(M, d, ALL))), d + ': the password is an escaped literal');
  M.dbusers[0].pw = 'a\nb'; assert.ok(MD.validate(M), 'a control character in a password is refused');
  for (const h of hostile) { const G = sec(); G.e[0].gr[0].to = h; assert.ok(MD.validate(G), `a grantee ${JSON.stringify(h)} is refused`); for (const d of D.DIALECTS) { let out; try { out = D.sql(G, d, ALL); } catch (e) { assert.match(e.message, /Refusing to export/); continue; } assert.ok(!/DROP TABLE y/.test(strip(out)), `${d}: grantee ${JSON.stringify(h)} quoted`); } }
  { const G = sec(); G.e[0].gr[0].priv = ['SELECT; DROP TABLE y']; assert.ok(MD.validate(G), 'a privilege is one of the known words'); G.e[0].gr[0] = { id: 'g', to: 'a', priv: ['SELECT'], rv: ['SELECT'] }; assert.ok(MD.validate(G), 'granted and revoked at once is refused'); }
  // dictionary object names are written in double quotes (and string literals) on SQL Server: a hostile one stays inside them
  for (const h of ['x"; DROP TABLE y; --', "x'; DROP TABLE y; --", 'x] ; DROP TABLE y; [', 'x*/ DROP TABLE y; /*']) {
    const F = full(); F.defaults[0].n = h; F.rules[1].n = h + '2'; F.udts[0].n = h + '3'; assert.strictEqual(MD.validate(F), null);
    const out = D.sql(F, 'sqlserver', BIND); assert.ok(!/DROP TABLE y/.test(strip(out)), `bind mode: ${JSON.stringify(h)} stays quoted\n${out}`);
    assert.strictEqual(strip(out).split('\n').filter(l => /^\s*go\s*$/.test(l)).length, D.sql(full(), 'sqlserver', BIND).split('\n').filter(l => /^go$/.test(l)).length, 'the same number of batches');
  }
}

{ // multiple files: Header.sql, then a folder per kind of object, one file per object named after it
  const M = sec(), f = D.sqlFiles(M, 'sqlserver', { ...BIND, ...ALL, banner: { project: 'P', when: 'now' } }), by = Object.fromEntries(f.map(x => [x.name, x.text]));
  assert.deepStrictEqual(f.map(x => x.name).sort(), ['Datatypes/MoneyAmt.sql', 'Defaults/Def Zero.sql', 'Defaults/DefActive.sql', 'Header.sql', 'Roles/Data_Writers.sql', 'Rules/PosRule.sql', 'Rules/Status Rule.sql', 'Tables/Customer.sql', 'Users/Report_User.sql']);
  assert.ok(by['Header.sql'].includes('Platform: Microsoft SQL Server 2022') && by['Header.sql'].includes('EXEC sp_droptype  MoneyAmt\ngo'), 'the header file repeats the banner and the dropped types');
  assert.ok(by['Datatypes/MoneyAmt.sql'].startsWith('EXEC sp_droptype  MoneyAmt\ngo') && by['Datatypes/MoneyAmt.sql'].includes('CREATE TYPE MoneyAmt'), 'DROP then CREATE TYPE');
  assert.ok(by['Tables/Customer.sql'].includes('CREATE TABLE Customer(') && by['Tables/Customer.sql'].includes('EXEC sp_bindrule PosRule, "Customer.Amt"') && by['Tables/Customer.sql'].includes('GRANT DELETE ON Customer TO Report_User'), 'the table, its binds and its permissions in one file');
  // file names are plain: nothing a path or a file system reads as more than a name; repeated names are told apart
  const H = mk(); H.e = ['../../etc/passwd', 'a/b', 'CON:x', '..', 'a?b', 'dup', 'DUP'].map((n, i) => ({ id: 'e' + i, n, x: 0, y: 0, a: [{ id: 'k' + i, n: 'Id', t: 'CHAR(1)', pk: true }] }));
  const fh = D.sqlFiles(H, 'postgres', {}); for (const x of fh) assert.ok(/^(Header\.sql|[A-Za-z ]+\/[^/\\:*?"<>|\u0000-\u001f]+\.sql)$/.test(x.name) && !/(^|\/)\.\.?(\/|$)/.test(x.name), 'safe file name: ' + x.name);
  assert.strictEqual(new Set(fh.map(x => x.name.toLowerCase())).size, fh.length, 'no two files share a name');
}

{ // the model file keeps users, roles and column details; old files without them open unchanged
  const M = sec(); M.e[0].a[1].gbd = true; M.e[0].a[2].cap = { aw: 12, pn: 5 }; M.e[0].cap = { rows: 1000, dyn: true, grow: 10, unit: 'percent', per: 'day', max: 5000 };
  const back = R.fromFiles(R.toFiles(M)).model; assert.deepStrictEqual(back.dbusers, M.dbusers); assert.deepStrictEqual(back.dbroles, M.dbroles); assert.deepStrictEqual(back.e[0].cap, M.e[0].cap); assert.strictEqual(back.e[0].a[1].gbd, true); assert.deepStrictEqual(back.e[0].a[2].cap, { aw: 12, pn: 5 });
  assert.strictEqual(MD.validate(mk()), null);
  const bad = (f, re) => { const x = sec(); f(x); const p = MD.validate(x); assert.ok(p && re.test(p), `${re}: ${p}`); };
  bad(x => { x.dbusers.push({ id: 'u2', n: 'report user' }); }, /same name/); bad(x => { x.dbroles[0].n = 'report user'; }, /same name/); bad(x => { x.dbusers[0].id = 'a b'; }, /bad database user/); bad(x => { x.dbroles[0].extra = 1; }, /bad database role/);
  bad(x => { x.e[0].cap = { rows: -1 }; }, /bad capacity/); bad(x => { x.e[0].cap = { per: 'decade' }; }, /bad capacity/); bad(x => { x.e[0].a[1].cap = { aw: 'x' }; }, /bad attribute/);
}

// ---- Capacity Planning
const cust = (d, rows, cap) => { const M = { v: 2, e: [{ id: 'c', n: 'Customer', x: 0, y: 0, a: [] }], r: [] }, A = M.e[0].a;
  if (d === 'sqlserver') { const u = X.add(M, 'udt', { n: 'MoneyAmt', t: 'DECIMAL(12,2)' }); A.push({ id: 'a1', n: 'Customer Id', t: 'CHAR(10)', pk: true }, { id: 'a2', n: 'Def Col', t: 'CHAR(1)' }, { id: 'a3', n: 'Rule Col', t: 'INTEGER' }, { id: 'a4', n: 'Age', t: 'INTEGER' }, { id: 'a5', n: 'Stat', t: 'CHAR(1)' }, { id: 'a6', n: 'Amt', t: 'CHAR(1)', udt: u.id }, { id: 'a7', n: 'Status', t: 'CHAR(1)' }); }
  else A.push({ id: 'a1', n: 'cust_id', t: 'INTEGER', pk: true }, { id: 'a2', n: 'cust_name', t: 'VARCHAR(80)' });
  M.target = d; M.e[0].cap = { rows, ...cap }; assert.strictEqual(MD.validate(M), null); return M; };
{
  assert.deepStrictEqual([['char(10)', 'sqlserver', 10], ['char(1)', 'sqlserver', 1], ['int', 'sqlserver', 4], ['decimal(12,2)', 'sqlserver', 9], ['int4', 'postgres', 4], ['date', 'postgres', 4], ['varchar(10)', 'postgres', 14], ['varchar(50)', 'postgres', 54], ['numeric(10,2)', 'postgres', 12]].map(([t, d]) => C.allocWidth(t, d)), [10, 1, 4, 9, 4, 4, 14, 54, 12], 'the widths');
  { // the Customer table: every width on PostgreSQL and Oracle, and Oracle's Average Row Size 389
    const T = (d, last) => ({ v: 2, target: d, e: [{ id: 'c', n: 'Customer', x: 0, y: 0, a: [{ id: 'a1', n: 'Customer Id', t: 'INTEGER', pk: true }, { id: 'a2', n: 'Customer Name', t: 'VARCHAR(100)', nn: true }, { id: 'a3', n: 'Email', t: 'VARCHAR(255)' }, { id: 'a4', n: 'Balance', t: 'DECIMAL(12,2)' }, { id: 'a5', n: 'Joined', t: last }] }], r: [] });
    const pg = T('postgres', 'TIME'), or = T('oracle', 'TIMESTAMP');
    assert.deepStrictEqual(C.columns(pg, pg.e[0], 'postgres').map(c => c.alloc), [4, 104, 259, 14, 6], 'PostgreSQL: integer 4, varchar(100) 104, varchar(255) 259, decimal(12,2) 14, time 6');
    assert.deepStrictEqual(['NUMBER(1,0)', 'NUMBER(10,2)', 'NUMBER(38,0)', 'CLOB', 'NCLOB'].map(t => C.allocWidth(t, 'oracle')), [1, 6, 20, 2048, 2048], 'Oracle widths');
    assert.deepStrictEqual(C.columns(or, or.e[0], 'oracle').map(c => c.alloc), [20, 100, 255, 7, 7], 'Oracle: NUMBER(38,0) 20, VARCHAR2(100) 100, VARCHAR2(255) 255, NUMBER(12,2) 7, TIMESTAMP(6) 7');
    assert.strictEqual(C.estimate(or, or.e[0], 'oracle').row, 389);
    assert.deepStrictEqual(['time(6) without time zone', 'time without time zone', 'timestamp(6)'].map((t, i) => C.allocWidth(t, i < 2 ? 'postgres' : 'oracle')), [6, 6, 7]);
  }
  const M = cust('sqlserver', 1000), e = M.e[0], x = C.estimate(M, e, 'sqlserver');
  assert.strictEqual(x.row, 30, 'Average Row Size = 10+1+4+4+1+9+1'); assert.strictEqual(C.fmt(x.initial.table), '29.3K'); assert.strictEqual(C.fmt(x.initial.index), '9.8K', 'the PK index: rows x 10 / 1024');
  e.cap.rows = 100000; const y = C.estimate(M, e, 'sqlserver'); assert.strictEqual(C.fmt(y.initial.table), '2.9M'); assert.strictEqual(C.fmt(y.initial.index), '976.6K'); assert.strictEqual(C.fmt(C.estimate(M, e, 'sqlserver').p3.table), C.fmt(y.initial.table), 'static: the projections equal the start');
  e.cap = { rows: 1000, dyn: true, grow: 10, unit: 'percent', per: 'day' }; const g = C.estimate(M, e, 'sqlserver'); assert.strictEqual(C.fmt(g.p3.table), '152.0M', 'percent compounds: 1000 x 1.1^90'); assert.strictEqual(C.fmt(g.p3.index), '50.7M'); assert.strictEqual(C.fmt(g.p6.table), '788.7G'); assert.strictEqual(C.fmt(g.p6.index), '262.9G');
  e.cap = { rows: 1000, dyn: true, grow: 100, unit: 'rows', per: 'month' }; const m = C.estimate(M, e, 'sqlserver'); assert.deepStrictEqual([m.p3, m.p6, m.p12].map(v => C.fmt(v.table)), ['38.0K', '46.6K', '64.5K']); assert.deepStrictEqual([m.p3, m.p6, m.p12].map(v => C.fmt(v.index)), ['12.7K', '15.5K', '21.5K'], 'rows grow linearly, a month is 365/12 days');
  e.cap = { rows: 1000, dyn: true, grow: 100, unit: 'rows', per: 'week' }; const w = C.estimate(M, e, 'sqlserver'); assert.deepStrictEqual([w.p3, w.p6, w.p12].map(v => C.fmt(v.table)), ['67.0K', '104.6K', '182.1K']); assert.strictEqual(C.fmt(w.p1.table), '41.9K', 'Growth Analysis: 1 month = 30 days');
  e.a = e.a; e.a[0].cap = { aw: 20 }; assert.strictEqual(C.estimate(M, e, 'sqlserver').row, 40, 'an Avg. Width the user sets replaces the allocated one');
  const P = cust('postgres', 1000), p = C.estimate(P, P.e[0], 'postgres'); assert.strictEqual(p.row, 88); assert.strictEqual(C.fmt(p.initial.table), '0.0K', 'PostgreSQL: the table size is always 0.0K'); assert.strictEqual(C.fmt(p.initial.index), '3.9K');
  P.e[0].cap.rows = 100000; assert.strictEqual(C.fmt(C.estimate(P, P.e[0], 'postgres').initial.index), '390.6K');
  const A = C.analysis(M, 'sqlserver', { months: 1 }); assert.strictEqual(A.rows.length, 1); assert.strictEqual(A.total.name, 'Total'); assert.ok(A.total.maximum === null, 'no Maximum Size without Maximum Size (Rows)');
  const cols = C.columns(M, e, 'sqlserver'); assert.deepStrictEqual(cols.map(c => [c.name, c.nulls, c.alloc, c.pn]).slice(0, 3), [['Customer Id', 'NOT NULL', 10, null], ['Def Col', 'NULL', 1, 0], ['Rule Col', 'NULL', 4, 0]], 'Percent Null is -- for a NOT NULL column');
}
{ // column and table checks (b) and (c)
  // (c) a column check constraint named with a space: QUOTED for Oracle (CONSTRAINT "CK Balance" CHECK ...) and bracketed for SQL Server (no invalid SQL)
  const M = mk(); M.e[0].a.push({ id: 'b1', n: 'Balance', t: 'INTEGER', rt: '@var > 5', rn: 'CK Balance' }); assert.strictEqual(MD.validate(M), null);
  assert.match(D.sql(M, 'oracle'), /CONSTRAINT "CK Balance" CHECK \(/); assert.match(D.sql(M, 'sqlserver'), /CONSTRAINT \[CK Balance\] CHECK \(/);
  // (b) a TABLE-level check (Constraints tab) shows in the Table Editor's DDL tab but is NOT written by Generate Database (Generate Table Check Constraint is off by default); a column-level check is written.
  const T = mk(); T.e[0].ck = [{ id: 'k1', n: 'ck_tbl', x: '"Customer Id" > 0' }]; assert.strictEqual(MD.validate(T), null);
  assert.ok(!D.sql(T, 'oracle').includes('ck_tbl'), 'not in the script'); assert.ok(D.tableDdl(T, 'c', 'oracle').includes('ck_tbl'), 'in the DDL tab'); assert.ok(D.sql(M, 'oracle').includes('CK Balance'), 'a column check is written');
}
console.log('ddl-leftovers ok');
