<p align="center">
  <img src="docs/images/img-logo.png" alt="Archos DataLabs logo: a flask holding three connected nodes" width="140">
</p>

<h1 align="center">Archos DataLabs</h1>

<p align="center">
  <b>Design, document and version your databases, on your own machine.</b><br>
  Conceptual, logical and physical models kept linked, SQL for 17 database families,<br>
  reverse engineering of live databases, compare and merge, a business glossary and lineage.
</p>

<p align="center">
  <a href="https://github.com/robertangeles/datalabs/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/robertangeles/datalabs?style=flat-square&label=release"></a>
  <a href="https://github.com/robertangeles/datalabs/actions/workflows/build.yml"><img alt="Build" src="https://img.shields.io/github/actions/workflow/status/robertangeles/datalabs/build.yml?branch=main&style=flat-square&label=build"></a>
  <img alt="Linux · Windows" src="https://img.shields.io/badge/Linux%20%C2%B7%20Windows-desktop-2f7bf5?style=flat-square">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-3a3a3a?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://discord.gg/ThT5ErBBW"><img alt="Join us on Discord" src="https://img.shields.io/badge/Join%20us%20on%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" height="36"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#databases">Databases</a> ·
  <a href="#download">Download</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#limits-stated-plainly">Limits</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="https://discord.gg/ThT5ErBBW">Discord</a>
</p>

<p align="center">
  <img src="docs/images/diagram.png" alt="The Order subject area of an 87-entity restaurant model: Guest Order, Channel, Order Item, Payment, Refund, Tax and other entities, keys only, in an orthogonal layout" width="100%">
  <br>
  <sub>The Order subject area of an 87-entity restaurant model, shown with keys only.</sub>
</p>

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>🧭 Three linked levels</h3>
      Business concepts, logical entities and physical tables stay connected, so any column can be traced back to the idea it serves.
    </td>
    <td width="25%" valign="top">
      <h3>🗄️ SQL for 17 databases</h3>
      PostgreSQL, MySQL, SQL Server, Oracle, Db2, SQLite, Databricks, Snowflake and nine more. You get a script to read and run yourself.
    </td>
    <td width="25%" valign="top">
      <h3>🔁 Read it back</h3>
      Turn a live database or a <code>.sql</code> file into a model, compare two versions, and get the change script between them.
    </td>
    <td width="25%" valign="top">
      <h3>🔒 Yours, offline</h3>
      Models are files on your own computer, versioned with git. There is no account and no cloud service.
    </td>
  </tr>
</table>

## Why model your data

AI now reads and writes much of our data, and its answers are only as sound as the structure and meaning behind them. A model is where that meaning is written down: what each table represents, how records relate, what a column means and where its values come from. The same definitions that help a person write a correct query help an AI assistant write one, and lineage is how you check where an answer came from.

## Features

Every screenshot here is the real app at work on the same restaurant model, rendered through the end-to-end test harness by [`test/screenshots.js`](test/screenshots.js).

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/entity-editor.png" alt="The Entity Editor on Guest Order, Attributes tab: attribute names, types, primary key and not-null flags, with tabs for keys, relationships, definition, constraints, naming standards, security, lineage and more" width="100%">
      <h3>Model at three levels</h3>
      Entities, attributes, keys, indexes and views; identifying, non-identifying and many-to-many relationships; subtypes; subject-area diagrams; IDEF1X or IE notation. The Entity Editor keeps the definition, constraints, naming standards, security classification and lineage of each entity in one place.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/physical-sql.png" alt="The physical model of the Order subject area with guest_order selected and the SQL pane showing its Databricks CREATE TABLE statement" width="100%">
      <h3>Generate SQL you can read</h3>
      The physical model writes the SQL for its database, and the SQL pane shows the statement for whatever you select as you work. The app never runs a script for you. Anything a server cannot express is written as a <code>-- MANUAL:</code> line with the reason, not as broken SQL.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/compare.png" alt="Compare and Merge, page 5 of 5: the current restaurant model against version 1, attribute by attribute, with Merge into Target and Merge into Current chosen on some rows" width="100%">
      <h3>Compare and merge</h3>
      Compare the model with another model, a SQL file or a live database, then choose per object which way each difference goes. Every row starts as Ignore, so nothing changes until you decide. Changes to a database come out as a script in a fixed order; the other side is never written to.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/glossary.png" alt="The Business Glossary listing 2,300 draft terms defined from the model's columns, with the number of columns that use each term" width="100%">
      <h3>A glossary tied to the columns</h3>
      Each column names its business term, and renaming a term renames it on every column that uses it. Start a glossary from the terms your columns already use, import or export it as CSV, and track each term from draft onward. Alongside it sit a data dictionary, naming standards and data lineage.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/automation.png" alt="The Automation Scripts window with the sample script that adds created_at and updated_at to every entity" width="100%">
      <h3>Automate with JavaScript</h3>
      Scripts edit a copy of the model in a sandbox with no files, no network and a 10-second limit. 21 sample scripts cover naming, keys, indexes, documentation, layout and checks.
    </td>
    <td width="50%" valign="top">
      <h3>Everything else in the box</h3>
      <ul>
        <li><b>Reverse engineer</b> a live PostgreSQL, MySQL, SQL Server, Oracle or Db2 database, a SQLite file or a <code>.sql</code> file.</li>
        <li><b>Version with git:</b> history, named versions, branches, a merge screen that resolves conflicts per object, and entity locks.</li>
        <li><b>Reports:</b> an HTML site, a single-file HTML page or RTF.</li>
        <li><b>Data lineage:</b> data flows and transfer rules from sources to model.</li>
        <li><b>Naming:</b> naming standards, conventions and find-and-replace across names.</li>
        <li><b>Diagrams:</b> circular, hierarchical, orthogonal, symmetrical and tree layouts, subject areas, a choice of detail per diagram, and export to PNG or SVG.</li>
      </ul>
      The full list, with the behaviour of each part, is in <a href="docs/FEATURES.md">docs/FEATURES.md</a>. In the app, the Help tab (F1) has a ten-step walk-through for a first model.
    </td>
  </tr>
</table>

A script from the samples, as it appears above:

```js
// Adds created_at and updated_at (TIMESTAMP, NOT NULL, default CURRENT_TIMESTAMP) to every entity that lacks them.
let n = 0;
for (const e of model.e) {
  for (const name of ['created_at', 'updated_at']) {
    if (e.a.some(a => a.n.toLowerCase() === name)) continue;
    tools.addAttribute(model, e.id, { n: name, t: 'TIMESTAMP', nn: true, def: 'CURRENT_TIMESTAMP' });
    n++;
  }
}
print('Added ' + n + ' column(s).');
```

## Databases

Eight databases have their own SQL writer. "Generated SQL runs" means the script was executed on a real server of that kind and the server enforced the keys. "Live reading" means Reverse Engineer and Compare were run against a real server. Only the versions in the last column were run; other versions of the same family are accepted with a warning and may work.

| Database | Generated SQL runs | Live reading | Versions actually run |
|---|---|---|---|
| SQLite | yes | yes (a file) | sql.js 1.x |
| PostgreSQL | yes | yes | 16, 18 |
| MySQL | yes | yes | 8.0.46, 8.4.13, 9.7.4 |
| SQL Server | yes | yes | 2017, 2019, 2022 |
| Oracle | yes | yes | Database Free 23.26 (lite image) |
| Db2 LUW | yes | yes, **experimental** | 12.1.5 |
| Databricks, Snowflake | **no** | not offered | none: written to each platform's documented syntax only |

The other nine (Amazon Redshift, Google BigQuery, Greenplum, Hive, Firebird, Teradata, Sybase SQL Anywhere, Sybase SQL Server System and Generic ODBC) are written through the PostgreSQL or SQL Server writer with that platform's own settings. None of the nine has been run on its platform.

## Download

Version 1.3.5:

| System | File |
|---|---|
| Windows, installer | [Archos-DataLabs-1.3.5_windows-client.exe](https://github.com/robertangeles/datalabs/releases/download/v1.3.5/Archos-DataLabs-1.3.5_windows-client.exe) |
| Windows, portable (runs without installing) | [Archos-DataLabs-1.3.5_windows-portable.exe](https://github.com/robertangeles/datalabs/releases/download/v1.3.5/Archos-DataLabs-1.3.5_windows-portable.exe) |
| Linux, Debian and Ubuntu | [Archos-DataLabs-1.3.5_linux-client.deb](https://github.com/robertangeles/datalabs/releases/download/v1.3.5/Archos-DataLabs-1.3.5_linux-client.deb) |
| Linux, other distributions | [Archos-DataLabs-1.3.5_linux-client.AppImage](https://github.com/robertangeles/datalabs/releases/download/v1.3.5/Archos-DataLabs-1.3.5_linux-client.AppImage) |

Older versions are on the [releases page](https://github.com/robertangeles/datalabs/releases). The Windows files are unsigned, so SmartScreen will warn: choose **More info**, then **Run anyway**.

On Ubuntu 24.04 the AppImage needs unprivileged user namespaces, which AppArmor can restrict. The `.deb` sets the sandbox helper's SUID bit only when user namespaces are unavailable.

## Safety

- Reverse engineering is read-only. Every Db2 statement ends `FOR READ ONLY WITH UR`.
- A database on another computer is connected with TLS and its certificate verified. If it offers none, the connection stops and tells you; plain text only happens if you tick "No encryption", and the import then says the connection was not encrypted.
- For verified MySQL and MariaDB TLS, connect using a DNS name listed in the server certificate. Ask your DBA to correct the certificate chain if it is not trusted. Verified TLS by IP address is refused before login because the driver cannot reliably verify the requested IP.
- Passwords are not written into models, logs or error messages. A remembered password is stored through the operating system's key store.
- Automation scripts run in a hidden window with no network, no files and no Node, and stop after 10 seconds. They can still rewrite your model (undoable).
- Opening a git repository that someone else made is refused if its configuration can run programs.
- Read a generated script before you run it. Expect to fix a statement now and then.

## Under the hood

- **Plain JavaScript on Electron 45**, with no build step and no front-end framework. `main.js` and `preload.js` are the only code with system access; the interface runs sandboxed.
- **Checked on every push:** ESLint and TypeScript type checking of the JavaScript (`// @ts-check` with JSDoc on the SQL generators, the type map and the main process), the unit suites, and the end-to-end suite on Linux, then the Windows and Linux packages are built.
- **Tested against hostile input:** every test run feeds 2,202 malformed and hostile cases to each file boundary (model files, SQL import, CSV imports, automation scripts); each must end in a model or a clear error, never a crash or a hang. Seeded round trips check model → SQL → model → SQL for PostgreSQL, MySQL, SQL Server, Oracle and SQLite.
- **End to end:** 447 rounds drive the real app in a window, from first model to compare, merge and git.

`model.js` holds the model and its validation, `ddl.js` the SQL generation, and `reverse.js`, `ddlparse.js` and `infer.js` the import. `compare.js` does diff and merge. `db.js`, `db-mssql.js`, `db-oracle.js` and `db-db2.js` are the live readers. `repo.js` and `git.js` are the git storage and its safe wrapper, `diagram.js` and `report.js` the rendering, and `app.js` and `index.html` the interface. Tests are in `test/`.

## Limits, stated plainly

The author is one person. Read this section before you point the app at anything that matters.

### Not built

- Reading triggers, procedures, sequences, users, roles or permissions from a live database. Reverse Engineer imports tables, views, keys, indexes and constraints; for Db2 it warns about what it skipped.
- Any connection to Databricks or Snowflake. They are SQL dialects here, not data sources.
- Db2 for z/OS and Db2 for i. Only Db2 for Linux, Unix and Windows is read.
- A way to trust a private certificate authority for Db2 over TLS. The certificate is always verified and there is no option to skip it, so a Db2 server with a certificate your computer does not trust cannot be reached over TLS.
- SQL Server Azure Active Directory sign-in. It is refused on purpose.
- Oracle by SID (service name only), and Oracle servers that require native network encryption (the thin driver cannot do it).
- A shared model server or a business-glossary server. The Repository tab is git. The entity editor's Glossary tab is greyed out for this reason.
- Automation scripts in other languages. They are JavaScript only.
- A macOS build. No macOS package is configured and the app has never been run on a Mac.
- Code signing. The Windows installer and portable .exe are unsigned, so Windows SmartScreen will warn.
- Table Reshaping (rollups, splits, combines) works on the physical model only, and a table it creates cannot be opened in the entity editor yet.
- A project website. The homepage link in the installer's uninstall entry is a placeholder.

### Not tested

Passing tests here means the checks ran and passed on the machines named. It does not mean a person used the feature and found it good.

- **Nobody has used it by hand on Windows.** The full end-to-end suite passes on a GitHub Actions Windows runner (431 passed, 4 skipped, 0 failed), and the installer's silent install, launch, file association, uninstall and custom-folder install ran there. The interactive installer pages, SmartScreen and a real desktop were not exercised. [docs/WINDOWS-CHECK.md](docs/WINDOWS-CHECK.md) is a 20-minute checklist for someone who has a Windows machine.
- **SQL Server sign-in with Windows (NTLM) was never run anywhere.** It is offered and labelled "not verified". SQL login is the tested path.
- **The "Remember password" feature was run on a stubbed keyring on Linux.** On Windows it ran on the runner against the real credential store. It has not run on a Linux desktop keyring or on macOS.
- **Servers outside the table above.** SQL Server 2016 and 2025, Oracle 19c, 21c and 12.1, MariaDB, MySQL 5.7, PostgreSQL 14, 15 and 17, Azure SQL and Synapse are not tested. They are read, with a warning at the top of the import.
- **Db2 is the least tested live reader.** Its driver, `@justybase/db2`, is an alpha release from a single maintainer and is pinned to one exact version. It was run against Db2 12.1.5 over plain TCP and TLS, and nothing else.
- **TLS with a real certificate on Oracle.** The refusal messages and a self-signed server were tested. A handshake against an Oracle listener with a real certificate was not.
- **Databricks and Snowflake output** has never run on either platform. It was checked against their documentation, against hand-written DDL, and by round trip (model to script to model to script is byte-identical).
- **The packaged apps** (`.deb`, AppImage) were driven against SQL Server and Oracle, but not installed with `dpkg -i`, not launched through FUSE, and not used through every wizard.
- **Large models.** There are caps (a catalog read stops at 1,000,000 rows or 200,000 tables), and hostile-input fuzzing ran, but there is no performance testing on big schemas.
- **Accessibility.** No screen reader or keyboard-only review was done.

Every claim above is backed by a command, a date and a result in [docs/V1-evidence.md](docs/V1-evidence.md), and the known limits are listed in [docs/V1.md](docs/V1.md).

## Build from source

```sh
npm ci
npm start                 # run the app
```

```sh
npm run lint              # ESLint
npm run typecheck         # TypeScript checking of the @ts-check files
npm test                  # unit and integration suites, fuzzing, hostile inputs
npm run test:e2e          # drives the real app in a window (Linux: run under xvfb-run -a)
npm run test:engines      # runs generated SQL in real engines
```

Run one shard with `E2E_SHARD=2/4 npm run test:e2e`. The shard index starts at 1. An optional round-name substring (`npm run test:e2e -- 'round0:'`) filters the rounds before they are split by sorted name. In the full four-shard run, the Databricks/Snowflake golden-thread round is pinned to shard 2 to balance runtime.

`test:engines` always runs SQLite and PostgreSQL. MySQL, SQL Server, Oracle and Db2 run only when you provide a server (`MYSQL_HOME`, `MSSQL_PODMAN=1`, `ORACLE_PODMAN=1`, `DB2_PODMAN=1`). A section without its server prints `UNVERIFIED`; it does not pass silently, and the run ends with `N verified, M unverified`. The end-to-end runner counts skipped rounds separately from passed ones in the same way. The full reproduction commands are at the end of [docs/V1.md](docs/V1.md).

To build the packages yourself (CI builds them with the `build` workflow):

```sh
npm run dist:linux                                         # .deb and AppImage in dist/
npx electron-builder --win nsis portable --publish never   # Windows installer and portable .exe
```

CI uses Node.js 22; Electron 45 is pinned in `package.json`.

## Local MCP transport preview (Linux, source checkout only)

In a preview launch (`ARCHOS_AI_PREVIEW=1 npm start`) with the AI Assistant on, choose **Help → Options → AI Assistant → MCP Server** (or Ctrl+K). It is off until you start it in each run, asks before accepting each client, and gives it five read-only tools for the open model, without excluded objects. **Options → AI Assistant → Shared with your AI client** shows the last five results exactly as DataLabs returned them; it is memory-only and clears when the client disconnects. **Allow change proposals** in that window, off at every start, adds one tool, `propose_changes`: at most one proposal a minute, each opens the normal review, and nothing changes unless you accept it. The client always gets the same receipt, never the outcome. Once your AI client has data, DataLabs cannot control where it goes. Turning the assistant off or quitting disconnects the client and removes the socket.

Point a local stdio client at `node /absolute/path/to/datalabs-mcp.js`. There is no HTTP port. If a crash leaves `~/.datalabs-mcp/rpc.sock` behind, close every DataLabs instance and delete that file.

## Clean-room implementation

Archos DataLabs is a clean-room implementation: all of its code was written from scratch, based on observation of a commercial data modeling tool the author has used in the past. It adopts the behaviour of the features and interfaces that make sense for today's data modelers.

Archos DataLabs is not made by, affiliated with or endorsed by the maker of any other data modeling product. Product names mentioned anywhere in this project belong to their owners.

## Join us

Archos DataLabs has been a one-person project so far, and there is plenty left to build. If you design databases, write code, test on platforms not covered yet, or just have opinions on what a modeling tool should do, come and help shape it on [Discord](https://discord.gg/ThT5ErBBW).

Issues and pull requests are welcome. Run `npm test`, `npm run lint` and `npm run typecheck` before sending one. New standalone suites named `test/<name>.pretest.js` run automatically before the existing `npm test` suites; no `package.json` edit is needed. If you can test on a platform or database listed under "Not tested", a report of what happened, good or bad, is the most useful contribution.

## License

Apache License 2.0, see [LICENSE](LICENSE). It lets you use, change and redistribute the code, commercially or not, and includes a patent grant. It does not give you the right to use the name "Archos DataLabs" or the logo as your own brand. Third-party packages keep their own licences (all permissive: MIT, BSD, ISC, Apache-2.0, 0BSD, and Oracle's dual Apache-2.0 or UPL-1.0 for `oracledb`); each ships its licence file inside the packages.
