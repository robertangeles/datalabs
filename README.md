<p align="center">
  <img src="docs/images/img-logo.png" alt="Archos DataLabs logo: a flask holding three connected nodes" width="160">
</p>

# Archos DataLabs

Archos DataLabs is a desktop tool for designing and documenting databases.

A model lives at three levels: the business concepts, the logical entities with their keys and relationships, and the physical tables of a particular database. The levels stay linked, so any column can be traced back to the business idea it serves. From the physical model it writes the SQL for 17 database families. It can also read a live PostgreSQL, MySQL, SQL Server, Oracle or Db2 database (or a SQL script) back into a model, and it compares two versions to produce the change script between them. Alongside the design sit a data dictionary, a business glossary tied to columns, naming conventions, data lineage, reports and JavaScript automation. Models are files on your own machine, versioned with git.

Data modeling matters more now that AI reads and writes so much of our data. An AI system's answers are only as sound as the structure and meaning of the data behind them. A model is where that meaning is written down: what each table represents, how records relate, what a column means and where its values come from. The same definitions that help a person write a correct query help an AI assistant write one, and lineage is how you check where an answer came from.

It is an Electron app written in plain JavaScript, with no build step and no front-end framework. It runs on Linux and Windows. How it was made is described under [Clean-room implementation](#clean-room-implementation).

Version 1.3.4. The author is one person; read "What has not been tested" before you point it at anything that matters.

## Clean-room implementation

Archos DataLabs is a clean-room implementation: all of its code was written from scratch, based on observation of a commercial data modeling tool the author has used in the past. It adopts the behaviour of the features and interfaces that make sense for today's data modelers.

Archos DataLabs is not made by, affiliated with or endorsed by the maker of any other data modeling product. Product names mentioned anywhere in this project belong to their owners.

## What it does

- **Model** at three levels (conceptual, logical, physical) with entities, attributes, keys, indexes, views, identifying, non-identifying and many-to-many relationships, subtypes, sub models, and IDEF1X or IE notation.
- **Generate SQL** for PostgreSQL, MySQL, SQLite, Oracle, SQL Server, IBM Db2, Databricks and Snowflake. You get a script to read and run yourself. The app never executes it for you.
- **Reverse engineer** a live PostgreSQL, MySQL, SQL Server, Oracle or Db2 database, a SQLite file, or a `.sql` file, into a model.
- **Compare and merge** the model against another model, a SQL file or a live database. It produces a change script in a fixed order and never writes to the other side.
- **Document**: data dictionary, naming standards, business glossary, data lineage, and generated reports (HTML site, single-file HTML, RTF).
- **Version** a model with git: history, named versions, branches, merge with a per-object conflict screen, and entity locks.
- **Automate** with JavaScript scripts that edit a copy of the model, run in a sandbox.

The full list, with the behaviour of each part, is in [docs/FEATURES.md](docs/FEATURES.md). Open the Help tab (F1) in the app for a ten-step first-model walk-through.

## Databases

"Generated SQL runs" means the script was executed on a real server of that kind and the server enforced the keys. "Live reading" means Reverse Engineer and Compare were run against a real server. Only the versions in the last column were run; other versions of the same family are accepted with a warning and may work.

| Database | Generated SQL runs | Live reading | Versions actually run |
|---|---|---|---|
| SQLite | yes | yes (a file) | sql.js 1.x |
| PostgreSQL | yes | yes | 16, 18 |
| MySQL | yes | yes | 8.0.46, 8.4.13, 9.7.4 |
| SQL Server | yes | yes | 2017, 2019, 2022 |
| Oracle | yes | yes | Database Free 23.26 (lite image) |
| Db2 LUW | yes | yes, **experimental** | 12.1.5 |
| Databricks, Snowflake | **no** | not offered | none: written to each platform's documented syntax only |

## What has not been built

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

## What has not been tested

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

## Download

Version 1.3.4:

| System | File |
|---|---|
| Windows, installer | [Archos-DataLabs-1.3.4_windows-client.exe](https://github.com/robertangeles/datalabs/releases/download/v1.3.4/Archos-DataLabs-1.3.4_windows-client.exe) |
| Windows, portable (runs without installing) | [Archos-DataLabs-1.3.4_windows-portable.exe](https://github.com/robertangeles/datalabs/releases/download/v1.3.4/Archos-DataLabs-1.3.4_windows-portable.exe) |
| Linux, Debian and Ubuntu | [Archos-DataLabs-1.3.4_linux-client.deb](https://github.com/robertangeles/datalabs/releases/download/v1.3.4/Archos-DataLabs-1.3.4_linux-client.deb) |
| Linux, other distributions | [Archos-DataLabs-1.3.4_linux-client.AppImage](https://github.com/robertangeles/datalabs/releases/download/v1.3.4/Archos-DataLabs-1.3.4_linux-client.AppImage) |

Older versions are on the [releases page](https://github.com/robertangeles/datalabs/releases). The Windows files are unsigned, so SmartScreen will warn: choose **More info**, then **Run anyway**.

## Install

Builds are made by the `build` workflow on GitHub Actions. To build them yourself:

```
npm ci
npm run dist:linux                                 # .deb and AppImage in dist/
npx electron-builder --win nsis portable --publish never   # Windows installer and portable .exe
```

On Ubuntu 24.04 the AppImage needs unprivileged user namespaces, which AppArmor can restrict. The `.deb` sets the sandbox helper's SUID bit only when user namespaces are unavailable.

## Run from source

```
npm ci
npm start
```

Node.js 24 is what CI uses; Electron 45 is pinned in `package.json`.

## Tests

```
npm test                  # unit and integration suites, fuzzing, hostile inputs
npm run test:e2e          # drives the real app in a window (Linux: run under xvfb-run -a)
npm run test:engines      # runs generated SQL in real engines
```

`test:engines` always runs SQLite and PostgreSQL. MySQL, SQL Server, Oracle and Db2 run only when you provide a server (`MYSQL_HOME`, `MSSQL_PODMAN=1`, `ORACLE_PODMAN=1`, `DB2_PODMAN=1`). A section without its server prints `UNVERIFIED`; it does not pass silently, and the run ends with `N verified, M unverified`. The end-to-end runner counts skipped rounds separately from passed ones in the same way. The full reproduction commands are at the end of [docs/V1.md](docs/V1.md).

## Safety notes

- Reverse engineering is read-only. Every Db2 statement ends `FOR READ ONLY WITH UR`.
- A database on another computer is connected with TLS and its certificate verified. If it offers none, the connection stops and tells you; plain text only happens if you tick "No encryption", and the import then says the connection was not encrypted.
- Some MySQL password logins that worked without TLS in v1.3.4 now stop, even on localhost. Select **Use TLS** and leave certificate verification on. Enter a DNS name listed in the server certificate. If the certificate is not trusted, ask your DBA to check the chain and configure the trusted CA in your system's certificate store.
- Passwords are not written into models, logs or error messages. A remembered password is stored through the operating system's key store.
- Automation scripts run in a hidden window with no network, no files and no Node, and stop after 10 seconds. They can still rewrite your model (undoable).
- Opening a git repository that someone else made is refused if its configuration can run programs.
- Read a generated script before you run it. Cells a server cannot express are written as `-- MANUAL:` lines with the reason, not as broken SQL, but expect to fix a statement now and then.

## Layout

`model.js` the model and its validation, `ddl.js` SQL generation, `reverse.js`, `ddlparse.js` and `infer.js` import, `compare.js` diff and merge, `db.js` plus `db-mssql.js`, `db-oracle.js` and `db-db2.js` the live readers, `repo.js` and `git.js` the git storage and its safe wrapper, `diagram.js` and `report.js` rendering, `main.js` and `preload.js` the only code with system access, `app.js` and `index.html` the interface. Tests are in `test/`.

## Join us on Discord

Archos DataLabs has been a one-person project so far, and there is plenty left to build. If you design databases, write code, test on platforms not covered yet, or just have opinions on what a modeling tool should do, come and help shape it. Join the Discord server: https://discord.gg/ThT5ErBBW

## Contributing

Issues and pull requests are welcome. Run `npm test` before sending one. If you can test on a platform or database listed under "What has not been tested", a report of what happened, good or bad, is the most useful contribution.

## License

Apache License 2.0, see [LICENSE](LICENSE). It lets you use, change and redistribute the code, commercially or not, and includes a patent grant. It does not give you the right to use the name "Archos DataLabs" or the logo as your own brand. Third-party packages keep their own licences (all permissive: MIT, BSD, ISC, Apache-2.0, 0BSD, and Oracle's dual Apache-2.0 or UPL-1.0 for `oracledb`); each ships its licence file inside the packages.
