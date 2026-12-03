// run: node test/reverse.test.js  — DDL parser + schema->model, no database needed.
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), { parseDDL } = require('../ddlparse.js'), rv = require('../reverse.js');
const { sample } = require('./fixtures');
const imp = (text, d) => { const p = parseDDL(text, d); return { ...rv.schemaToModel(p.schema, d), parseWarnings: p.warnings, schema: p.schema }; };
const T = (M, n) => M.e.find(e => e.n === n);
const A = (e, n) => e.a.find(a => a.n === n);

// ---- two tables of one name in two schemas: the neutral schema keys a table by its bare name, so the second is skipped LOUDLY (a warning naming both schemas and the table), never merged into or over the first
{
  const two = d => { const M = { v: 2, target: d, r: [], e: ['sales', 'hr'].map((sc, i) => ({ id: 'e' + i, n: 'Thing', sc, x: 0, y: 0, a: [{ id: 'k' + i, n: 'Id', t: 'INTEGER', pk: true }, { id: 'c' + i, n: ['OnlyA', 'OnlyB'][i], t: 'INTEGER', pk: false }], idx: [{ id: 'i' + i, n: 'ix_' + i, cols: ['c' + i], uq: false }], d: 'the ' + sc + ' one' })) }; assert.strictEqual(m.validate(M), null); return ddl.sql(M, d, { header: false, owner: true, comments: true }); }; // (the scripts the app itself writes, hr first)
  for (const d of ['sqlserver', 'postgres']) {
    const p = parseDDL(two(d), d), t = p.schema.tables;
    assert.deepStrictEqual(t.map(x => [x.name, x.owner, x.columns.map(c => c.name), x.indexes.map(i => i.name), x.comment]), [['Thing', 'hr', ['Id', 'OnlyB'], ['ix_1'], 'the hr one']], d + ': one table, its own columns, index and description (nothing of the other schema)');
    assert.deepStrictEqual(p.warnings, ['Table Thing is defined in two schemas (hr and sales); only hr.Thing is imported, and sales.Thing is skipped with its indexes, keys and descriptions.'], d);
    assert.deepStrictEqual(p.order, [{ table: 'Thing' }, { index: 'ix_1', table: 'Thing' }], d + ': the import log has one CREATE TABLE and the one index');
    assert.strictEqual(m.validate(rv.schemaToModel(p.schema, d).model), null, d + ': the model that comes back is valid');
  }
  // an entity named Owner.Table: the part before the dot is the owner, so with Generate Owner off the script (and a script read back) has only "Items": lint says so; with the owner on the script keeps it
  const dotted = d => ({ v: 2, target: d, r: [], e: [{ id: 'o', n: 'Order.Items', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true }] }] });
  for (const d of ['postgres', 'sqlserver']) {
    const D = dotted(d), W = M => ddl.lint(M, d).filter(x => /Generate Owner is off/.test(x.msg));
    assert.deepStrictEqual(W(D).map(x => [x.level, x.msg]), [['warn', 'Order.Items: the part before the last dot of "Order.Items" is the owner, and Generate Owner is off, so the script writes the table as "Items" and a script read back has no "Order".']], d);
    assert.deepStrictEqual(parseDDL(ddl.sql(D, d, { header: false }), d).schema.tables.map(x => [x.name, x.owner]), [['Items', undefined]], d + ': what the warning says');
    assert.deepStrictEqual(parseDDL(ddl.sql(D, d, { header: false, owner: true }), d).schema.tables.map(x => [x.name, x.owner]), [['Items', 'Order']], d + ': with the owner on it is kept');
    assert.deepStrictEqual(W({ ...D, gen: { owner: true } }), [], d + ': silent with Generate Owner on'); assert.deepStrictEqual(W({ ...D, e: [{ ...D.e[0], n: 'Items' }] }), [], d + ': silent without a dot');
  }
  // SQL Server's existence checks (the CREATED / FAILED CREATING tests after each table and index) hand the name to OBJECT_ID, which parses it as a quoted name: [ ] and " must be bracket-quoted (] doubled), or the check says FAILED for a table that exists (seen on SQL Server 2022); the parser reads the same names back
  {
    const names = ['a[b', 'c]d', 'e[f]g', 'h"i', "j'k", 'Plain Name'], M = { v: 2, target: 'sqlserver', r: [], e: names.map((n, i) => ({ id: 'e' + i, n, x: 0, y: 0, d: 'the ' + n, a: [{ id: 'k' + i, n: 'Id', t: 'INTEGER', pk: true }, { id: 'c' + i, n: 'col' + n, t: 'INTEGER', pk: false, d: 'col ' + n }], idx: [{ id: 'i' + i, n: 'ix_' + i, cols: ['c' + i], uq: false }] })) };
    assert.strictEqual(m.validate(M), null);
    for (const owner of [false, true]) {
      M.e.forEach(e => { if (owner) e.sc = 'dbo'; else delete e.sc; });
      const sql = ddl.sql(M, 'sqlserver', { header: false, owner, comments: true, colComments: true }), o = owner ? 'dbo.' : '', ids = [...sql.matchAll(/OBJECT_ID\('((?:[^']|'')*)'\)/g)].map(x => x[1]);
      const want = [`${o}[a[b]`, `${o}[c]]d]`, `${o}[e[f]]g]`, `${o}[h"i]`, `${o}j''k`, `${o}Plain Name`]; // (in the tables' alphabetical order: a table's check, then each index's check)
      assert.deepStrictEqual(ids, [...want, ...want], 'owner ' + owner);
      const p = parseDDL(sql, 'sqlserver'); assert.deepStrictEqual(p.warnings, [], 'owner ' + owner);
      assert.deepStrictEqual(p.schema.tables.map(t => [t.name, t.comment, t.columns[1].name, t.columns[1].comment, t.indexes.map(i => i.name)]).sort(), names.map((n, i) => [n, 'the ' + n, 'col' + n, 'col ' + n, ['ix_' + names.indexOf(n)]]).sort(), 'the parser reads the odd names back (owner ' + owner + ')');
    }
  }
  // referential actions the platform's script cannot write (SQL Server: no ON DELETE SET DEFAULT, no ON UPDATE SET NULL / SET DEFAULT): the import keeps them and says so, lint warns on a model that carries one; PostgreSQL writes all four
  {
    const S = acts => ({ has: {}, tables: [{ name: 'a', columns: [{ name: 'id', type: 'int', nullable: false }], pk: ['id'], uniques: [], fks: [], indexes: [] }, { name: 'b', columns: [{ name: 'id', type: 'int', nullable: false }, { name: 'aid', type: 'int', nullable: true }], pk: ['id'], uniques: [], indexes: [], fks: [{ name: 'fk_b', cols: ['aid'], refTable: 'a', refCols: ['id'], ...acts }] }], views: [] });
    const acts = { onDelete: 'SET DEFAULT', onUpdate: 'SET NULL' };
    assert.deepStrictEqual(rv.schemaToModel(S(acts), 'sqlserver').warnings, ['Foreign key b(aid) -> a: ON DELETE SET DEFAULT, ON UPDATE SET NULL is imported but the Microsoft SQL Server 2022 script this tool writes cannot express it.']);
    assert.deepStrictEqual(rv.schemaToModel(S({ onDelete: 'CASCADE', onUpdate: 'CASCADE' }), 'sqlserver').warnings, [], 'what it writes is not reported');
    assert.deepStrictEqual(rv.schemaToModel(S(acts), 'postgres').warnings, [], 'PostgreSQL writes all four');
    const L = (M, d) => ddl.lint(M, d).filter(x => /cannot express it/.test(x.msg)).map(x => [x.level, x.msg]), M = rv.schemaToModel(S(acts), 'sqlserver').model;
    assert.deepStrictEqual(L(M, 'sqlserver'), [['warn', 'Relationship a -> b: ON DELETE SET DEFAULT is set, but the Microsoft SQL Server 2022 script this tool writes cannot express it; the foreign key is written without it.'], ['warn', 'Relationship a -> b: ON UPDATE SET NULL is set, but the Microsoft SQL Server 2022 script this tool writes cannot express it; the foreign key is written without it.']]);
    assert.ok(!/SET DEFAULT|SET NULL/.test(ddl.sql(M, 'sqlserver')), 'the script stays as written');
    assert.deepStrictEqual(L(M, 'postgres'), []); M.r[0].dng = true; assert.deepStrictEqual(L(M, 'sqlserver'), [], 'a relationship that is not generated has no clause to lose');
  }
  // a foreign key INTO the skipped table is dropped with a warning (it must not link to the table that was kept); one into the kept table stays; statements for the skipped table never reach the kept one
  const s = parseDDL(`CREATE TABLE [a].[t] ([id] int NOT NULL, [x] int, CONSTRAINT [pk_a] PRIMARY KEY ([id]));
CREATE TABLE [b].[t] ([id] int NOT NULL, [y] int, CONSTRAINT [pk_b] PRIMARY KEY ([id]));
CREATE TABLE [b].[u] ([id] int, [t_id] int);
CREATE TABLE [a].[w] ([id] int, [t_id] int);
ALTER TABLE [b].[u] ADD CONSTRAINT [fk_u] FOREIGN KEY ([t_id]) REFERENCES [b].[t]([id]);
ALTER TABLE [a].[w] ADD CONSTRAINT [fk_w] FOREIGN KEY ([t_id]) REFERENCES [a].[t]([id]);
ALTER TABLE [b].[t] ADD [z] int;
CREATE INDEX [ix_y] ON [b].[t]([y]);
EXEC sp_addextendedproperty N'MS_Description', N'bees', N'SCHEMA', N'b', N'TABLE', N't';`, 'sqlserver'), tt = n => s.schema.tables.find(x => x.name === n);
  assert.deepStrictEqual([tt('t').columns.map(c => c.name), tt('t').indexes, tt('t').comment, tt('u').fks, tt('w').fks.map(f => f.refOwner + '.' + f.refTable)], [['id', 'x'], [], undefined, [], ['a.t']]);
  assert.deepStrictEqual(s.warnings, ['Table t is defined in two schemas (a and b); only a.t is imported, and b.t is skipped with its indexes, keys and descriptions.', 'Foreign key on u references b.t, which is skipped (two schemas define t); the key is not imported.']);
  // the same table written twice in ONE schema (or once unqualified) is still one table with no warning; only a second SCHEMA's table of the name is reported
  assert.deepStrictEqual(parseDDL('CREATE TABLE a.t (id int); CREATE TABLE a.t (id int, y int); CREATE TABLE t (id int); CREATE TABLE b.u (id int); CREATE TABLE a.u (id int);', 'postgres').warnings, ['Table u is defined in two schemas (b and a); only b.u is imported, and a.u is skipped with its indexes, keys and descriptions.']);
}

// ---- toLogical: physical -> logical, with pt only when the logical type would not regenerate the physical one
{
  const L = (t, d) => rv.toLogical(t, d);
  assert.deepStrictEqual(L('integer', 'postgres'), { t: 'INTEGER' });
  assert.deepStrictEqual(L('character varying(120)', 'postgres'), { t: 'VARCHAR(120)' });
  assert.deepStrictEqual(L('timestamp with time zone', 'postgres'), { t: 'TIMESTAMP', pt: { postgres: 'timestamp with time zone' } });
  assert.deepStrictEqual(L('tinyint(1)', 'mysql'), { t: 'BIT', pt: { mysql: 'tinyint(1)' } }, 'BIT is written as BIT(1) on MySQL, so tinyint(1) is kept exactly');
  assert.deepStrictEqual(L('int(11)', 'mysql'), { t: 'INTEGER', pt: { mysql: 'int(11)' } });
  assert.deepStrictEqual(L('decimal(10,2)', 'mysql'), { t: 'NUMERIC(10,2)' });
  assert.deepStrictEqual(L('VARCHAR(10)', 'sqlite'), { t: 'VARCHAR(10)', pt: { sqlite: 'VARCHAR(10)' } });
  assert.deepStrictEqual(L('ltree', 'postgres'), { t: 'ltree' }, 'unknown types are kept verbatim');
  assert.deepStrictEqual(L('geometry(Point,4326)', 'postgres'), { t: 'geometry(Point,4326)', pt: { postgres: 'geometry(Point,4326)' } }, 'GEOMETRY is a logical type that PostgreSQL writes as point, so the exact type is kept');
  assert.deepStrictEqual(L('', 'sqlite'), { t: '' });
  for (const [t, d] of [['double precision', 'postgres'], ['bytea', 'postgres'], ['jsonb', 'postgres'], ['datetime', 'mysql'], ['longtext', 'mysql']]) {
    const r = L(t, d); assert.strictEqual((r.pt && r.pt[d]) || ddl.mapType(r.t, d), t.toUpperCase() === ddl.mapType(r.t, d).toUpperCase() ? ddl.mapType(r.t, d) : t, `exact physical type kept for ${t}`);
  }
}

// ---- a pg_dump excerpt
const PG = `
--
-- PostgreSQL database dump
--
SET statement_timeout = 0;
SET client_encoding = 'UTF8';
CREATE TABLE public.customers (
    id integer NOT NULL,
    email character varying(120) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'new'::text,
    note text DEFAULT 'a;b'::text,
    balance numeric(10,2) DEFAULT 0,
    CONSTRAINT balance_ok CHECK ((balance >= (0)::numeric))
);
ALTER TABLE public.customers OWNER TO postgres;
CREATE SEQUENCE public.customers_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.customers_id_seq OWNED BY public.customers.id;
ALTER TABLE ONLY public.customers ALTER COLUMN id SET DEFAULT nextval('public.customers_id_seq'::regclass);
COPY public.customers (id, email) FROM stdin;
1	it's;a 'trap'
2	b@x
\\.
CREATE TABLE public."Order Lines" (
    order_id integer NOT NULL,
    line_no integer NOT NULL,
    customer_id integer,
    qty integer DEFAULT 1 NOT NULL
);
ALTER TABLE ONLY public.customers ADD CONSTRAINT customers_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public."Order Lines" ADD CONSTRAINT lines_pkey PRIMARY KEY (order_id, line_no);
CREATE UNIQUE INDEX customers_email_key ON public.customers USING btree (email);
CREATE INDEX ix_lines_customer ON public."Order Lines" USING btree (customer_id);
CREATE INDEX ix_expr ON public.customers USING btree (lower((email)::text));
CREATE INDEX ix_part ON public.customers USING btree (status) WHERE (status = 'x'::text);
ALTER TABLE ONLY public."Order Lines" ADD CONSTRAINT lines_cust_fk FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;
COMMENT ON TABLE public.customers IS 'The people (it''s a ; test)';
COMMENT ON COLUMN public.customers.email IS 'Login address';
COMMENT ON COLUMN public."Order Lines".qty IS NULL;
CREATE VIEW public.big_lines AS
 SELECT "Order Lines".order_id FROM public."Order Lines" WHERE ("Order Lines".qty > 10);
CREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
CREATE TRIGGER trg BEFORE INSERT ON public.customers FOR EACH ROW EXECUTE FUNCTION public.f();
`;
{
  const { model: M, parseWarnings, warnings } = imp(PG, 'postgres');
  assert.strictEqual(m.validate(M), null);
  const c = T(M, 'customers'), l = T(M, 'Order Lines');
  assert.ok(c && l, 'schema-qualified names resolve; quoted name keeps its case');
  assert.strictEqual(l.pn, undefined, 'no explicit physical name needed: the derived one is the source name'); assert.strictEqual(ddl.tname(l), 'Order Lines', 'exact physical name kept');
  assert.strictEqual(A(c, 'id').ai, true, 'nextval default => auto-increment'); assert.strictEqual(A(c, 'id').def, undefined);
  assert.strictEqual(A(c, 'id').pk, true);
  assert.strictEqual(A(c, 'email').nn, true); assert.strictEqual(A(c, 'email').pt, undefined);
  assert.deepStrictEqual(A(c, 'created_at').pt, { postgres: 'timestamp with time zone' }); assert.strictEqual(A(c, 'created_at').def, 'now()');
  assert.strictEqual(A(c, 'status').def, "'new'::text"); assert.strictEqual(A(c, 'note').def, "'a;b'::text");
  assert.deepStrictEqual(l.a.filter(a => a.pk).map(a => a.n), ['order_id', 'line_no']);
  assert.strictEqual(A(l, 'qty').def, '1');
  assert.deepStrictEqual(M.r.map(r => [r.card, r.ident, r.opt]), [['1:N', false, true]], 'nullable FK => optional parent');
  assert.strictEqual(A(l, 'customer_id').fk.ref, A(c, 'id').id);
  assert.deepStrictEqual(l.idx.map(i => [i.n, i.uq]), [['ix_lines_customer', false]]);
  assert.strictEqual(A(c, 'email').uq, undefined, 'unique INDEX stays an index (not a constraint)');
  assert.deepStrictEqual(c.idx.map(i => [i.n, i.uq]), [['customers_email_key', true]]);
  assert.strictEqual(c.d, "The people (it's a ; test)"); assert.strictEqual(A(c, 'email').d, 'Login address'); assert.strictEqual(A(l, 'qty').d, undefined, 'COMMENT ... IS NULL clears');
  assert.strictEqual(M.views[0].n, 'big_lines'); assert.ok(/SELECT "Order Lines"\.order_id/.test(M.views[0].sql));
  const w = parseWarnings.join('\n');
  // The SQL import reads CHECK constraints, functions and triggers: they are imported now, not warned about; what it does not model is still reported
  assert.ok(!/CHECK constraints|CREATE FUNCTION|CREATE TRIGGER/.test(w) && /expression indexes/.test(w) && /partial indexes/.test(w) && /Data rows/.test(w), w);
  assert.deepStrictEqual(c.ck.map(k => [k.n, k.x]), [['balance_ok', '(balance >= (0)::numeric)']], 'the named CHECK constraint is an entity constraint, name verbatim');
  assert.ok((M.procs || []).some(p => p.kind === 'trigger' && p.e === c.id), 'a trigger becomes a procedure object bound to its table');
  assert.ok(!(M.procs || []).some(p => p.kind === 'function') && warnings.some(x => /function f: .*\$\.\.\.\$ quoting.*skipped/.test(x)), 'a function body in $$ quoting breaks the raw-SQL rules: reported, not imported');
  assert.ok(!/OWNER|SET /.test(w), 'benign statements are not reported');
  // exported again for the same dialect, the original names/types/defaults survive
  const out = ddl.sql(M, 'postgres');
  for (const frag of ['CREATE TABLE customers(', 'CREATE TABLE "Order Lines"(', /created_at +timestamp with time zone +DEFAULT now\(\) NOT NULL/, /id +integer GENERATED BY DEFAULT AS IDENTITY \(START WITH 1 INCREMENT BY 1\),/, "DEFAULT 'a;b'::text", 'PRIMARY KEY (order_id, line_no)', 'CREATE UNIQUE INDEX customers_email_key', 'REFERENCES customers(id)']) // columns are aligned, so a column is matched with a pattern
    assert.ok(frag instanceof RegExp ? frag.test(out) : out.includes(frag), 'missing in regenerated DDL: ' + frag + '\n' + out);
}

// ---- a mysqldump excerpt
const MY = `
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
DROP TABLE IF EXISTS \`customers\`;
CREATE TABLE \`customers\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`email\` varchar(120) COLLATE utf8mb4_0900_ai_ci NOT NULL COMMENT 'it\\'s the login',
  \`active\` tinyint(1) NOT NULL DEFAULT '1',
  \`joined\` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  \`bio\` text,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`email\` (\`email\`),
  KEY \`ix_joined\` (\`joined\`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Customer table';
INSERT INTO \`customers\` VALUES (1,'it\\'s; fine',1,NULL,NULL),(2,'b',1,NULL,'x');
CREATE TABLE \`orders\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`customer_id\` int NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`customer_id\` (\`customer_id\`),
  CONSTRAINT \`orders_ibfk_1\` FOREIGN KEY (\`customer_id\`) REFERENCES \`customers\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE ALGORITHM=UNDEFINED DEFINER=\`root\`@\`localhost\` SQL SECURITY DEFINER VIEW \`v_orders\` AS select \`orders\`.\`id\` AS \`id\` from \`orders\`;
`;
{
  const { model: M, parseWarnings } = imp(MY, 'mysql');
  const c = T(M, 'customers'), o = T(M, 'orders');
  assert.ok(c && o);
  assert.strictEqual(A(c, 'id').ai, true); assert.strictEqual(A(c, 'email').uq, undefined); assert.deepStrictEqual(c.ak.map(k => [k.n, k.uc, k.cols.length]), [['email', true, 1]], 'a named UNIQUE KEY is an alternate key that keeps its name');
  assert.deepStrictEqual(A(c, 'active').pt, { mysql: 'tinyint(1)' }, 'BIT maps to BIT(1) on MySQL, so the source type is kept'); assert.strictEqual(A(c, 'active').t, 'BIT'); assert.strictEqual(A(c, 'active').def, "'1'");
  assert.strictEqual(A(c, 'joined').def, 'CURRENT_TIMESTAMP'); assert.strictEqual(A(c, 'joined').t, 'TIMESTAMP');
  assert.strictEqual(A(c, 'email').t, 'VARCHAR(120)', 'COLLATE is skipped');
  assert.strictEqual(A(c, 'email').d, "it's the login", 'inline COMMENT with a backslash-escaped quote'); assert.strictEqual(c.d, 'Customer table', 'COMMENT= table option');
  assert.deepStrictEqual(c.idx.map(i => i.n), ['ix_joined']);
  assert.deepStrictEqual(M.r.map(r => [r.card, r.ident, r.opt]), [['1:N', false, false]]);
  assert.strictEqual(M.views[0].n, 'v_orders'); assert.ok(/^select/i.test(M.views[0].sql));
  assert.strictEqual(M.target, 'mysql');
  assert.ok(parseWarnings.every(w => !/CREATE TABLE|customers/.test(w)), 'the INSERT with \\\' did not derail parsing: ' + parseWarnings);
  const out = ddl.sql(M, 'mysql');
  assert.ok(/\bid +INT AUTO_INCREMENT,/.test(out) && /active +tinyint\(1\) +DEFAULT '1' NOT NULL/.test(out) && !out.includes('CREATE VIEW'), out); // MySQL has no views: the imported view stays in the model but the script has none (it was written before) // an identity column is written without NOT NULL on MySQL
}

// ---- SQLite style
{
  const { model: M } = imp(`CREATE TABLE IF NOT EXISTS "parent" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "code" TEXT NOT NULL UNIQUE, loose);
CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id), p2 INT, FOREIGN KEY (p2) REFERENCES parent);
CREATE INDEX ix_c ON child (parent_id DESC);`, 'sqlite');
  const p = T(M, 'parent'), c = T(M, 'child');
  assert.strictEqual(A(p, 'id').ai, true); assert.strictEqual(A(p, 'id').pk, true); assert.strictEqual(A(p, 'code').uq, true);
  assert.strictEqual(A(p, 'loose').t, '', 'typeless SQLite column'); assert.deepStrictEqual(M.r.length, 2);
  assert.strictEqual(A(c, 'p2').fk.ref, A(p, 'id').id, 'REFERENCES t without columns => its primary key');
  assert.deepStrictEqual(c.idx.map(i => i.cols.length), [1]);
  assert.ok(!ddl.lint(M, 'sqlite').some(x => /no data type/.test(x.msg)), 'typeless is legal in SQLite');
  assert.ok(/loose\s*,|loose\n/.test(ddl.sql(M, 'sqlite')), 'typeless column regenerated without a type');
}

// ---- hostile / odd input
{
  assert.deepStrictEqual(parseDDL('', 'postgres').schema, { tables: [], views: [], has: { names: true, comments: true, checks: true } });
  assert.doesNotThrow(() => parseDDL('CREATE TABLE (', 'postgres'));
  assert.doesNotThrow(() => parseDDL("CREATE TABLE t (a int DEFAULT 'unterminated", 'sqlite'));
  const w = imp('CREATE TABLE a (id int primary key, b int references nowhere(id));', 'postgres');
  assert.ok(w.warnings.some(x => /not in the imported schema/.test(x)) && w.model.r.length === 0, 'FK to an unknown table is skipped with a warning');
  assert.throws(() => imp("CREATE TABLE a (id int primary key, d text DEFAULT 'x'); DROP TABLE a; CREATE TABLE z (v varchar(5) DEFAULT 1);".replace("DEFAULT 'x'", "DEFAULT (1; DROP TABLE b)"), 'postgres'), /./, 'unparseable default does not become exported SQL');
  // a view body that tries to smuggle a statement is rejected, with a clear message
  assert.throws(() => rv.schemaToModel({ tables: [], views: [{ name: 'v', sql: 'SELECT 1; DROP TABLE x' }] }, 'postgres'), /Import rejected: unsafe SQL/);
}

// ---- layout: no overlaps, parents left of children
{
  const M = sample(); rv.autoLayout(M);
  const H = e => 28 + Math.max(1, e.a.length) * 20 + 4;
  for (const r of M.r) if (r.p !== r.c) assert.ok(M.e.find(e => e.id === r.p).x < M.e.find(e => e.id === r.c).x, 'parent left of child');
  for (const a of M.e) for (const b of M.e) if (a !== b) assert.ok(a.x + 180 <= b.x || b.x + 180 <= a.x || a.y + H(a) <= b.y || b.y + H(b) <= a.y, `${a.n} overlaps ${b.n}`);
}

// ---- export -> parse -> import -> export is stable; the imported schema equals the exported one
const norm = S => ({
  tables: S.tables.map(t => ({
    name: t.name, cm: t.comment || null, pk: [...t.pk].sort(),
    cols: t.columns.map(c => ({ n: c.name, cm: c.comment || null, type: c.type.toLowerCase().replace(/\s+/g, ''), nn: !c.nullable, ai: !!c.ai, def: c.def || null,
      uq: t.uniques.some(u => u.cols.length === 1 && u.cols[0] === c.name) })),
    fks: t.fks.map(f => `${f.cols}>${f.refTable}(${f.refCols})`).sort(),
    idx: t.indexes.map(i => `${i.name}:${i.unique}:${i.cols}`).sort(),
  })), views: S.views.map(v => v.name).sort(),
});
for (const d of ['postgres', 'mysql', 'sqlite']) {
  const M0 = sample(), sql1 = ddl.sql(M0, d);
  const p1 = parseDDL(sql1, d), { model: M1 } = rv.schemaToModel(p1.schema, d), sql2 = ddl.sql(M1, d), p2 = parseDDL(sql2, d);
  assert.deepStrictEqual(norm(p2.schema), norm(p1.schema), `${d}: re-exported schema differs from the first export`);
  const sql3 = ddl.sql(rv.schemaToModel(p2.schema, d).model, d);
  assert.strictEqual(sql3, sql2, `${d}: export is not stable after one import`);
  assert.deepStrictEqual(p1.warnings, [], `${d}: our own DDL parses without warnings`);
  assert.strictEqual(M1.e.length, M0.e.length + 1, `${d}: all tables (incl. auto junction) imported`);
}

// ---- connection settings are validated in the main process (the page is not trusted)
{
  const pc = require('../db.js').parseConn;
  const ok = { kind: 'postgres', host: 'db.example.com', user: 'u', database: 'd' };
  assert.deepStrictEqual([pc(ok).port, pc(ok).schema, pc({ ...ok, kind: 'mysql' }).port], [5432, 'public', 3306], 'defaults');
  assert.strictEqual(pc({ ...ok, ssl: false, sslInsecure: true }).sslInsecure, false, 'insecure TLS needs TLS on');
  assert.strictEqual(pc({ ...ok, ssl: true, sslInsecure: true }).sslInsecure, true);
  for (const [bad, re] of [[null, /missing/], [{ ...ok, kind: 'informix' }, /unknown database/], [{ ...ok, port: 0 }, /port/], [{ ...ok, port: 70000 }, /port/], [{ ...ok, port: 'x' }, /port/],
    [{ ...ok, host: 'a b; rm -rf' }, /host/], [{ ...ok, host: '' }, /host is required/], [{ ...ok, user: 5 }, /user is not valid/], [{ ...ok, database: 'a\0b' }, /database is not valid/],
    [{ ...ok, host: 'x'.repeat(300) }, /host is not valid/], [{ ...ok, password: {} }, /password is not valid/]])
    assert.throws(() => pc(bad), re, JSON.stringify(bad).slice(0, 60));
  const sc = require('../db.js').scrub;
  assert.strictEqual(sc(new Error('auth failed for pw-123 at host'), 'pw-123'), 'auth failed for *** at host');
  assert.strictEqual(sc(new Error('plain'), undefined), 'plain');
}
// ---- what a reverse-engineered PostgreSQL catalog row means (rows copied from an invented database: schemas crm and shop)
{
  const db = require('../db.js');
  const col = (name, type, extra) => ({ name, type, notnull: false, identity: '', generated: '', def: null, comment: null, owned: false, ...extra });
  const serial = db.pgColumn(col('note_id', 'integer', { notnull: true, def: "nextval('crm.contact_note_note_id_seq'::regclass)", owned: true }));
  assert.deepStrictEqual([serial.type, serial.ai, serial.gbd, serial.def], ['serial', false, undefined, undefined], 'a serial (the sequence is owned by the column) stays a serial type: not an identity, no default text');
  const free = db.pgColumn(col('invoice_no', 'bigint', { def: "nextval('shop.invoice_seq'::regclass)" }));
  assert.deepStrictEqual([free.ai, free.gbd, free.def], [false, undefined, "nextval('shop.invoice_seq'::regclass)"], 'a default nextval() of a free sequence stays a plain default expression');
  assert.deepStrictEqual([db.pgColumn(col('customer_id', 'integer', { identity: 'a' })).ai, db.pgColumn(col('customer_id', 'integer', { identity: 'a' })).gbd], [true, undefined], 'GENERATED ALWAYS identity');
  assert.strictEqual(db.pgColumn(col('log_id', 'bigint', { identity: 'd' })).gbd, true, 'GENERATED BY DEFAULT identity');
  const free2 = rv.schemaToModel({ tables: [{ name: 'orders', pk: [], uniques: [], fks: [], indexes: [], columns: [free] }], views: [] }, 'postgres').model.e[0].a[0];
  assert.strictEqual(free2.ai, undefined); assert.strictEqual(free2.def, "nextval('shop.invoice_seq'::regclass)");
  assert.ok(/DEFAULT nextval\('shop\.invoice_seq'::regclass\)/.test(ddl.sql(rv.schemaToModel({ tables: [{ name: 'orders', pk: [], uniques: [], fks: [], indexes: [], columns: [free] }], views: [] }, 'postgres').model, 'postgres')), 'the default is written back, not an identity clause');

  // foreign keys: actions are imported, what the model cannot hold is named in a note
  const T = (name, schema, extra = {}) => ({ name, ...(schema ? { schema } : {}), pk: ['id'], uniques: [], fks: [], indexes: [], columns: [{ name: 'id', type: 'integer', nullable: false }, { name: 'ref_id', type: 'integer', nullable: true }, { name: 'must_id', type: 'integer', nullable: false }], ...extra });
  const row = o => ({ name: 'fk1', confdeltype: 'a', confupdtype: 'a', confmatchtype: 's', condeferrable: false, condeferred: false, convalidated: true, ...o });
  const ref = { name: 'region', schema: 'crm' };
  const f1 = db.pgForeignKey(row({ confdeltype: 'n', confupdtype: 'c' }), 'customer', ['ref_id'], ref, ['id'], false);
  assert.deepStrictEqual([f1.fk.onDelete, f1.fk.onUpdate, f1.fk.refSchema, f1.notes], ['SET NULL', 'CASCADE', undefined, []]);
  const f2 = db.pgForeignKey(row({ name: 'order_line_product_fk', condeferrable: true, condeferred: true, convalidated: false, confmatchtype: 'f' }), 'order_line', ['ref_id'], ref, ['id'], true);
  assert.deepStrictEqual([f2.fk.onDelete, f2.fk.onUpdate, f2.fk.refSchema], [undefined, undefined, 'crm'], 'NO ACTION is the default: nothing to hold');
  assert.strictEqual(f2.notes.length, 1); assert.ok(/order_line_product_fk on order_line: DEFERRABLE INITIALLY DEFERRED, NOT VALID, MATCH FULL not imported/.test(f2.notes[0]), f2.notes[0]);
  const run = (fk, tables) => { const S = { tables: tables || [T('region', 'crm'), T('customer', 'crm', { fks: [fk] })], views: [] }; return rv.schemaToModel(S, 'postgres'); };
  const trgOf = (fk, ...rest) => { const r = run({ cols: ['ref_id'], refTable: 'region', refSchema: 'crm', refCols: ['id'], ...fk }, ...rest); return { r, rel: r.model.r[0] }; };
  assert.deepStrictEqual(trgOf({ onDelete: 'CASCADE', onUpdate: 'RESTRICT' }).rel.trg, { p: { d: 'C', u: 'R' } });
  assert.deepStrictEqual(trgOf({ onDelete: 'SET NULL' }).rel.trg, { p: { d: 'SN' } }, 'ON DELETE SET NULL on an optional foreign key');
  assert.deepStrictEqual(trgOf({ onDelete: 'SET DEFAULT' }).rel.trg, { p: { d: 'SD' } });
  assert.strictEqual(trgOf({}).rel.trg, undefined, 'no action: no Trigger-tab entry');
  const mand = trgOf({ cols: ['must_id'], onDelete: 'SET NULL', onUpdate: 'CASCADE' }); // a mandatory key cannot be Set Null in this model
  assert.deepStrictEqual(mand.rel.trg, { p: { u: 'C' } }); assert.ok(mand.r.warnings.some(w => /ON DELETE SET NULL not imported/.test(w)), mand.r.warnings.join('|'));
  assert.strictEqual(m.validate(trgOf({ onDelete: 'CASCADE' }).r.model), null);
  assert.ok(/ON DELETE CASCADE/.test(ddl.sql(trgOf({ onDelete: 'CASCADE' }).r.model, 'postgres')), 'the imported action is written by Generate Database');
  const rel = ddl.sql(trgOf({ onDelete: 'CASCADE', onUpdate: 'SET NULL' }).r.model, 'postgres'); assert.ok(/ON DELETE CASCADE ON UPDATE SET NULL/.test(rel), rel);

  // CHECK constraints are kept in the entity and written only when Table Check Constraint is on (the default leaves them out)
  const withCk = rv.schemaToModel({ tables: [T('region', 'crm', { checks: [{ name: 'region_code_chk', x: 'id > 0' }] })], views: [] }, 'postgres').model;
  assert.strictEqual(withCk.e[0].ck[0].n, 'region_code_chk');
  assert.ok(!/region_code_chk/.test(ddl.sql(withCk, 'postgres')), 'default: no CHECK in the script');
  assert.ok(/CONSTRAINT region_code_chk CHECK \(id > 0\)/.test(ddl.sql(withCk, 'postgres', { tableCheck: true })), ddl.sql(withCk, 'postgres', { tableCheck: true }));

  // several schemas in one run: the schema is the table's owner, a key between schemas is kept, and two schemas may use one table name
  const S = { tables: [T('region', 'crm'), T('customer', 'crm'), T('orders', 'shop', { fks: [{ cols: ['ref_id'], refTable: 'customer', refSchema: 'crm', refCols: ['id'], onDelete: 'CASCADE' }] }), T('region', 'shop')], views: [{ name: 'v', schema: 'shop', sql: 'SELECT 1' }] };
  const mm = rv.schemaToModel(S, 'postgres').model;
  assert.deepStrictEqual(mm.e.map(e => `${e.sc}.${e.n}`), ['crm.region', 'crm.customer', 'shop.orders', 'shop.region']); assert.strictEqual(mm.views[0].sc, 'shop');
  assert.strictEqual(mm.r.length, 1); assert.strictEqual(mm.e.find(e => e.id === mm.r[0].p).sc, 'crm', 'orders -> crm.customer is kept'); assert.strictEqual(m.validate(mm), null);
  assert.deepStrictEqual(rv.qname(S.tables[2]), 'shop.orders'); assert.strictEqual(rv.qname({ name: 'x' }), 'x', 'a single-schema run keeps plain names and no owner');
  assert.strictEqual(rv.schemaToModel({ tables: [T('region'), T('customer', undefined, { fks: [{ cols: ['ref_id'], refTable: 'region', refCols: ['id'] }] })], views: [] }, 'postgres').model.e[0].sc, undefined, 'default: no owner stored');
  const kept = rv.restrictSchema(S, { tables: ['shop.orders', 'crm.customer'], views: [] }).schema.tables.map(rv.qname);
  assert.deepStrictEqual(kept, ['crm.customer', 'shop.orders'], 'the wizard selects by schema.name');
  // connection settings: several schemas
  const pc = db.parseConn, ok = { kind: 'postgres', host: 'h', user: 'u', database: 'd' };
  assert.deepStrictEqual(pc({ ...ok, schemas: ['crm', 'shop', 'crm'] }).schemas, ['crm', 'shop']);
  assert.strictEqual(pc({ ...ok, schemas: ['shop'] }).schema, 'shop'); assert.strictEqual(pc({ ...ok, schemas: ['shop'] }).schemas, undefined, 'one picked schema is the single-schema run');
  assert.strictEqual(pc({ ...ok, schemas: [] }).schema, 'public'); assert.throws(() => pc({ ...ok, schemas: ['a\0b', 'c'] }), /schema is not valid/); assert.throws(() => pc({ ...ok, schemas: 'crm' }), /schemas is not valid/);
}

// ---- what is kept of a PostgreSQL 16 catalog (rows from an invented database: crm, shop, t25)
{
  const db = require('../db.js');
  const col = (name, type, extra) => ({ name, type, notnull: true, identity: '', generated: '', def: null, comment: null, owned: false, ...extra });
  const nv = (seq, extra) => ({ def: `nextval('${seq}'::regclass)`, owned: true, ...extra });
  // serial / bigserial / smallserial keep their type; only attidentity makes an identity
  assert.deepStrictEqual(['integer', 'bigint', 'smallint'].map(t => db.pgColumn(col('c', t, nv('s_seq'))).type), ['serial', 'bigserial', 'smallserial']);
  const ident = db.pgColumn(col('log_id', 'bigint', { identity: 'a' }));
  assert.deepStrictEqual([ident.type, ident.ai], ['bigint', true], 'an identity column stays an identity');
  assert.strictEqual(db.pgColumn(col('n', 'numeric', nv('s_seq'))).def, "nextval('s_seq'::regclass)", 'an owned sequence on a column that cannot be a serial stays a default');
  const T = (name, schema, columns, extra = {}) => ({ name, ...(schema ? { schema } : {}), pk: ['id'], uniques: [], fks: [], indexes: [], columns, ...extra });
  const id = type => ({ name: 'id', type, nullable: false });
  const S = { tables: [T('contact_note', 'crm', [id('serial'), { name: 'customer_id', type: 'integer', nullable: false }]), T('product', 'shop', [id('bigserial'), { name: 'sku', type: 'character varying(12)', nullable: false }, { name: 'alt', type: 'integer', nullable: true }],
    { uniques: [{ name: 'product_sku_uq', cols: ['sku'] }, { name: 'product_alt_sku_key', cols: ['alt', 'sku'] }] }), T('ord', 'shop', [id('smallserial'), { name: 'product_id', type: 'bigint', nullable: true }, { name: 'sku', type: 'character varying(12)', nullable: true }],
    { fks: [{ name: 'ord_product_fk', cols: ['product_id'], refSchema: 'shop', refTable: 'product', refCols: ['id'] }, { name: 'ord_sku_fk', cols: ['sku'], refSchema: 'shop', refTable: 'product', refCols: ['sku'] }] })], views: [] };
  const { model, warnings } = rv.schemaToModel(S, 'postgres'), E = n => model.e.find(e => e.n === n), A = (e, n) => E(e).a.find(a => a.n === n);
  assert.strictEqual(m.validate(model), null); assert.deepStrictEqual(warnings, []);
  assert.deepStrictEqual([A('contact_note', 'id').t, A('contact_note', 'id').ai, A('product', 'id').t, A('product', 'id').pt, A('ord', 'id').pt], ['SERIAL', undefined, 'BIGINT', { postgres: 'bigserial' }, { postgres: 'smallserial' }]);
  const sql = ddl.sql(model, 'postgres');
  assert.ok(/\n\s+id\s+serial\s+NOT NULL/.test(sql) && /id\s+bigserial\s+NOT NULL/.test(sql) && /id\s+smallserial\s+NOT NULL/.test(sql), 'the script writes serial, bigserial, smallserial:\n' + sql);
  assert.ok(!/IDENTITY/.test(sql), 'a serial is not turned into an identity');
  assert.ok(/product_id\s+bigint,/.test(sql) && !/product_id\s+bigserial/.test(sql), 'the foreign key column of a serial parent is a plain integer type');
  const par = rv.schemaToModel({ tables: [T('par', 'crm', [id('serial')]), T('chi', 'crm', [id('integer'), { name: 'par_id', type: 'integer', nullable: true }], { fks: [{ cols: ['par_id'], refSchema: 'crm', refTable: 'par', refCols: ['id'] }] })], views: [] }, 'postgres').model;
  assert.ok(/par_id\s+integer,/.test(ddl.sql(par, 'postgres')), 'a SERIAL parent: the child column is integer');
  assert.ok(!/par_id\s+int IDENTITY/.test(ddl.sql(par, 'sqlserver')), 'and never an IDENTITY on SQL Server');

  // a unique constraint keeps its NAME as an alternate key, single column or composite, and is written back as a constraint
  assert.deepStrictEqual(E('product').ak.map(k => [k.n, k.uc, k.cols.length]), [['product_sku_uq', true, 1], ['product_alt_sku_key', true, 2]]);
  assert.strictEqual(A('product', 'sku').uq, undefined, 'the name is not lost into a bare flag');
  assert.ok(/CONSTRAINT product_sku_uq UNIQUE \(sku\)/.test(sql) && /CONSTRAINT product_alt_sku_key UNIQUE \(alt, sku\)/.test(sql), sql);
  assert.ok(!/CREATE UNIQUE INDEX/.test(ddl.sql(model, 'postgres', { akIdx: true })), 'a constraint is not also written as an index');
  assert.ok(!/CONSTRAINT product_sku_uq/.test(ddl.sql(model, 'postgres', { ukName: false })) && /UNIQUE \(sku\)/.test(ddl.sql(model, 'postgres', { ukName: false })), 'Generate Constraint Name off: no name');
  assert.ok(/ADD CONSTRAINT product_sku_uq UNIQUE \(sku\)/.test(ddl.sql(model, 'postgres', { ukAlter: true })), 'by ALTER TABLE with its name');
  // a foreign key to a unique column (not the primary key) is kept and written with its target column
  const fkS = model.r.find(r => r.cname === 'ord_sku_fk'); assert.ok(fkS, 'ord_sku_fk is imported'); assert.strictEqual(fkS.pkey, E('product').ak[0].id, 'the relationship uses the alternate key');
  assert.ok(/ADD CONSTRAINT ord_sku_fk\s+FOREIGN KEY \(sku\)\s+REFERENCES product\(sku\)/.test(sql), 'the key to the unique column is in the script:\n' + sql);
  assert.ok(/ADD CONSTRAINT ord_product_fk\s+FOREIGN KEY \(product_id\)\s+REFERENCES product\(id\)/.test(sql));
  // a key to an unnamed unique column (a SQL file) makes it a named key; a key to a column that is no key is skipped with a note
  const U = rv.schemaToModel({ tables: [T('a', undefined, [id('integer'), { name: 'code', type: 'integer', nullable: true }], { uniques: [{ cols: ['code'] }] }), T('b', undefined, [id('integer'), { name: 'code', type: 'integer', nullable: true }, { name: 'other', type: 'integer', nullable: true }],
    { fks: [{ cols: ['code'], refTable: 'a', refCols: ['code'] }, { name: 'bad_fk', cols: ['other'], refTable: 'a', refCols: ['id', 'code'] }] })], views: [] }, 'postgres');
  assert.strictEqual(U.model.r.length, 1); assert.ok(/REFERENCES a\(code\)/.test(ddl.sql(U.model, 'postgres')));
  assert.strictEqual(U.model.e[0].a[1].uq, undefined, 'the flag became the key'); assert.strictEqual(U.model.e[0].ak.length, 1);
  assert.ok(U.warnings.some(w => /bad_fk|columns do not resolve/.test(w)), U.warnings.join('|'));
  const NK = rv.schemaToModel({ tables: [T('a', undefined, [id('integer'), { name: 'code', type: 'integer', nullable: true }]), T('b', undefined, [id('integer'), { name: 'code', type: 'integer', nullable: true }], { fks: [{ name: 'b_code_fk', cols: ['code'], refTable: 'a', refCols: ['code'] }] })], views: [] }, 'postgres');
  assert.strictEqual(NK.model.r.length, 0); assert.ok(NK.warnings.some(w => /Foreign key b\(code\) -> a: it references columns that are not the primary key or a unique key of a; skipped/.test(w)), NK.warnings.join('|'));

  // View Dependencies: what a kept view reads (from the source's own dependency list) is added with the reason; the same table name in two schemas is not mixed up
  const dup = { tables: [T('dup', 'public', [id('integer')]), T('dup', 't25', [id('integer')], { dep: true }), T('par', 'crm', [id('integer')])], views: [{ name: 'v', schema: 'public', sql: 'SELECT id FROM dup', deps: ['t25.dup'] }, { name: 'w', schema: 'public', sql: 'SELECT 1', deps: [] }] };
  const rs = rv.restrictSchema(dup, { tables: ['public.dup'], views: ['public.v'], deps: true });
  assert.deepStrictEqual([rs.added, rs.why, rs.schema.tables.map(rv.qname)], [['t25.dup'], [['public.v', 't25.dup']], ['public.dup', 't25.dup']], 'the view reads t25.dup (not public.dup, which has the same name)');
  assert.deepStrictEqual(rv.restrictSchema(dup, { tables: ['public.dup'], views: ['public.w'], deps: true }).added, [], 'a view that reads nothing adds nothing');
  assert.deepStrictEqual(rv.restrictSchema(dup, { tables: ['public.dup'], views: ['public.v'], deps: false }).added, [], 'View Dependencies off: nothing added');
  assert.deepStrictEqual(rv.restrictSchema({ tables: [T('customer', 'crm', [id('integer')])], views: [{ name: 'v', schema: 'shop', sql: 'SELECT c.id FROM (crm.customer c)' }] }, { tables: [], views: ['shop.v'], deps: true }).added, ['crm.customer'], 'a source without a dependency list: the view text is scanned');
  // several schemas: the same table name in two schemas stays two entities with their owners, and each key finds its own parent
  const twin = rv.schemaToModel({ tables: [T('dup', 'public', [id('integer')]), T('dup', 't25', [id('integer')]), T('kid', 't25', [id('integer'), { name: 'dup_id', type: 'integer', nullable: true }], { fks: [{ cols: ['dup_id'], refSchema: 't25', refTable: 'dup', refCols: ['id'] }] })], views: [] }, 'postgres').model;
  assert.deepStrictEqual(twin.e.map(e => `${e.sc}.${e.n}`), ['public.dup', 't25.dup', 't25.kid']); assert.strictEqual(twin.e.find(e => e.id === twin.r[0].p).sc, 't25', 'the key goes to the dup of its own schema'); assert.strictEqual(m.validate(twin), null);
}

// ---- the SQLite and MySQL mappings (a real SQLite database; MySQL rows are checked as values, no MySQL server here)
(async () => {
  const db = require('../db.js'), SQL = await require('sql.js')();
  const make = text => { const d = new SQL.Database(); d.exec(text); const b = d.export(); d.close(); return b; };
  const { schema, warnings } = await db.introspectSqlite(make(`
    CREATE TABLE note (id INTEGER PRIMARY KEY, -- not autoincrement
      body TEXT);
    CREATE TABLE tick (id INTEGER PRIMARY KEY AUTOINCREMENT, n INTEGER CHECK (n > 0));
    CREATE TABLE "autoincrement" (k INTEGER PRIMARY KEY, v TEXT);
    CREATE TABLE child (id INTEGER PRIMARY KEY, note_id INTEGER REFERENCES note(id) ON DELETE CASCADE ON UPDATE SET NULL, tick_id INTEGER REFERENCES tick(id));
    CREATE TRIGGER tg AFTER INSERT ON note BEGIN SELECT 1; END;`));
  const T = n => schema.tables.find(t => t.name === n);
  assert.deepStrictEqual([T('note').columns[0].ai, T('tick').columns[0].ai, T('autoincrement').columns[0].ai], [false, true, false], 'AUTOINCREMENT is read from the keyword, not from a comment or a name');
  const fkTo = n => T('child').fks.find(f => f.refTable === n);
  assert.deepStrictEqual([fkTo('note').onDelete, fkTo('note').onUpdate, fkTo('tick').onDelete], ['CASCADE', 'SET NULL', undefined]);
  assert.deepStrictEqual(warnings, ['CHECK constraints of 1 table(s) are not imported.', '1 trigger(s) not imported.'], 'only what exists is reported; no blanket sentence about comments or sequences');
  assert.deepStrictEqual((await db.introspectSqlite(make('CREATE TABLE a (id INTEGER PRIMARY KEY);'))).warnings, [], 'a plain database has no notes');
  assert.deepStrictEqual([db.riWord('NO ACTION'), db.riWord('SET NULL'), db.riWord('RESTRICT'), db.riWord('CASCADE'), db.riWord('SET DEFAULT'), db.riWord(null)], [undefined, 'SET NULL', 'RESTRICT', 'CASCADE', 'SET DEFAULT', undefined], 'MySQL DELETE_RULE / UPDATE_RULE words');
  console.log('reverse db ok');
})();
console.log('reverse ok');
