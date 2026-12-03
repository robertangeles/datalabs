# What backs each claim of docs/V1.md

For each claim of [V1.md](V1.md): the command, the date, the result, and whether a test that can be re-run exists (named) or the result was recorded by hand from a session run. Session runs happened from 2026-11-20 to 2026-11-22. A result recorded by hand has no test behind it in this repository: it is a report of what was seen, and it is marked "recorded manually".

Dates are the day the run was made; `date +%F` on the machine that wrote this page said 2026-11-22.

## Generated SQL and live readers on real servers

| Claim in V1.md | Command | Date | Result | Re-runnable test |
|---|---|---|---|---|
| SQLite: generated SQL runs, keys enforced; file reader and Compare | `node test/engines.js` (sections `sqlite`, `sqlite-reverse`, `sqlite-compare`) | 2026-11-22 | 3 sections VERIFIED | yes: `test/engines.js` (sql.js, no server needed) |
| PostgreSQL 16 and 18: generated SQL, live reader, round trip, several schemas, Compare | `ER_PG_VERSION=16 node test/engines.js`, `ER_PG_VERSION=18 node test/engines.js` (sections `postgres`, `postgres-schemas`, `postgres-keys`) | 2026-11-20 (session runs), 2026-11-22 (this fix pass: both versions, each section printing and asserting the server major version) | 16 and 18: all PostgreSQL sections VERIFIED | yes: `test/engines.js`, `test/pgcluster.js` (needs `/usr/lib/postgresql/<n>`; `ER_PG_VERSION` selects it) |
| MySQL 8.0.46, 8.4.13, 9.7.4: generated SQL, live reader, Compare, referential actions | `MYSQL_HOME=<extracted tarball> node test/engines.js` (section `mysql`), `MYSQL_HOME=... xvfb-run -a node test/e2e.js live-mysql` | 2026-11-20 to 2026-11-22 for the three tarballs; 8.4.13 again on 2026-11-22 (section `mysql`: 10 VERIFIED; round `live-mysql` PASS) | VERIFIED on each | yes: `test/engines.js` + `test/mysql.engine.js`, `test/e2e/live-sqlserver-oracle.js`. The runs on 8.0.46 and 9.7.4 are recorded manually (not repeated on 2026-11-22) |
| MySQL tarballs are the vendor's | md5 of each tarball compared with the `.md5` file; `gpg --verify` of each `.asc` with the MySQL release key `BCA43417C3B485DD128EC6D4B7B3B788A8D3785C` | 2026-11-20 to 2026-11-22 (8.4.13 repeated on 2026-11-22) | md5 equal; "Good signature from MySQL Release Engineering"; gpg also prints that the key has expired (the notice, not a failure) | no test: recorded manually (8.4.13 on 2026-11-22 was run by hand with the same two commands) |
| SQL Server 2017 (14.0.3570.2), 2019 (15.0.4510.2), 2022 (16.0.4325.4): live reader (`mssql-live`) and the wizard round | `MSSQL_PODMAN=1 MSSQL_IMAGE=<image> ENGINES_ONLY=mssql-live node test/engines.js`, `MSSQL_PODMAN=1 xvfb-run -a node test/e2e.js live-mssql` | 2026-11-20 to 2026-11-22 | the `mssql-live` section and the wizard round ran on all three images | yes: `test/mssql.live.engine.js`, `test/e2e/live-sqlserver-oracle.js` (needs rootless Podman and the image). The 2017 and 2019 runs are recorded manually |
| SQL Server 2022: the whole of `engines.js` | `MSSQL_PODMAN=1 node test/engines.js` | 2026-11-20 to 2026-11-22 | 16 VERIFIED | yes: `test/engines.js` (recorded manually for the count of 16; the sections are re-runnable) |
| Oracle Database Free 23.26.4.0.0, lite image: generated SQL, live reader, wizard round | `ORACLE_PODMAN=1 node test/engines.js` (sections `oracle`, `oracle-live`), `ORACLE_PODMAN=1 xvfb-run -a node test/e2e.js live-oracle` | 2026-11-20 to 2026-11-22 | VERIFIED on the lite image; the XML type cell prints UNVERIFIED (the lite image has no XML DB) | yes: `test/oracle.engine.js`, `test/oracle.live.engine.js`, `test/e2e/live-sqlserver-oracle.js` |
| Db2 12.1.5.0: generated SQL | `DB2_PODMAN=1 node test/engines.js` (section `db2`) | 2026-11-20 to 2026-11-22 | VERIFIED (the generated DDL) | yes: `test/db2.engine.js` (recorded manually for this run) |
| Db2 LUW 12.1.5: the live reader (experimental), over plain TCP and TLS | GitHub Actions `db2-live` (`.github/workflows/db2-live.yml`: the Community image in Docker, `test/db2.live.engine.js`, then `node test/e2e.js live-db2`) | 2026-11-23 | VERIFIED: 19 checks (types, keys, foreign keys, checks, indexes, views, comments, several schemas, the model round trip, wrong password without echo, TLS to a plain port refused, TLS with a trusted certificate, an untrusted one and a wrong host name refused) | yes: re-dispatch the workflow. Driver: `@justybase/db2` 0.1.0-alpha.4 (alpha). Not run: Db2 11.5, z/OS, Db2 for i |
| No TCPS handshake with a real certificate ran | none could: the Oracle Free listener has no TCPS | 2026-11-22 | `test/oracle.live.engine.js` prints `UNVERIFIED` for the successful TCPS connection and tests only the refusal texts and a self-signed TLS server | the refusal tests are re-runnable; the success path is not claimed |

## The TLS policy (V1.md, known limits)

| Claim | Command | Date | Result | Re-runnable test |
|---|---|---|---|---|
| A remote host without TLS stops the connection; only "No encryption" connects plain, with the notice; the notice is never lost (schema list, error of a failed login or query, Compare wizard) | `node test/db.tls.test.js`, `node test/db-mssql.test.js`, `node test/db-oracle.test.js`, `node test/db-mysql.test.js`, `node test/db-conn.test.js` | 2026-11-22 | pass; each fails when the fix is reverted in a scratch copy (plain retry back, notice dropped, flag dropped) | yes (fake drivers and a fake PostgreSQL server) |
| The same on real servers | PostgreSQL: `node test/engines.js` (`postgres-schemas`: a non-loopback name, `localhost.`, against a cluster without SSL); MySQL: `mysql` section (a server started without TLS); Oracle Free and SQL Server: `test/oracle.live.engine.js` and `test/mssql.live.engine.js` (SQL Server through a PRELOGIN stub: a real SQL Server always offers TLS) | 2026-11-22 | see the section "Run for this fix pass" below | yes |
| The two wizards show the notice | `xvfb-run -a node test/e2e.js live-mysql` (and `live-mssql`, `live-oracle`) | 2026-11-22 | see below | yes |

## Dependencies and the packaged runtime (V1.md, "Dependencies added in 1.0")

| Claim | Command | Date | Result | Re-runnable test |
|---|---|---|---|---|
| `tedious` 20.4.1 + `oracledb` 26.0.0 tree: 71 packages, 77 MB | both installed in a scratch directory with `--ignore-scripts` (the exact command line was not kept) | 2026-11-20 to 2026-11-22 (the day was not kept) | 71 packages, 77 MB | no: recorded manually |
| Licences: 63 MIT, 3 BSD-3-Clause, 2 ISC, 0BSD, Apache-2.0, and `oracledb` (Apache-2.0 OR UPL-1.0) | read from that scratch tree (command not kept) | same | as stated | no: recorded manually |
| `npm audit --omit=dev`: 0 vulnerabilities | `npm audit --omit=dev` in that scratch tree | same | 0 vulnerabilities | no: recorded manually (an audit result changes with the advisory database; run it again before release) |
| One lifecycle script in the tree | read from that scratch tree (command not kept) | same | one: the `oracledb` install script (a stat and a banner) | no: recorded manually |
| Electron 45.4.1 embeds Node 24.22.3 | read from the Electron 45.4.1 in use (command not kept) | same | Node 24.22.3 | no: recorded manually |

## The Windows installer under Wine (V1.md, known limits)

| Claim | Command | Date | Result | Re-runnable test |
|---|---|---|---|---|
| The installer exits with code 2 under Wine (PowerShell stub) and the application starts under Wine 11 | Ubuntu `wine-9.0`: the installer exited 2 and the unpacked executable dumped core. Portable Wine 11.0 (Kron4ek build, sha256 `632f2c8e9150841c26d277000e76b82c425cd4564bfb050780705b9d37b2567f`): the installer exited 2 (its PowerShell stub), the executable started, and a CDP connection reported Electron/45.4.1 | 2026-11-20 to 2026-11-22 (the day was not kept) | as stated | no: recorded manually. It was not run on a real Windows machine |
| With Wine's `powershell.exe` renamed away (prefix `system32` and `syswow64`; the installer is unmodified), the silent install exits 0, installs `app.asar` of 39,597,437 bytes, writes the uninstall key (DisplayVersion 1.0.0) and the `.adlproj` association, the installed app answers on the debugging port and shows "Version 1.0.0", the silent uninstall removes the folder, shortcuts and keys and keeps `AppData\Roaming\archos-datalabs`, and `/D=C:\Archos` installs and uninstalls the same way | fresh 64-bit prefix, `WINEDLLOVERRIDES="mscoree,mshtml,winemenubuilder.exe=d"`, `wine "Archos DataLabs Setup 1.0.0.exe" /S`, launch with `--remote-debugging-port` through `xvfb-run` with no `WAYLAND_DISPLAY`, then the uninstaller with `/S` | 2026-11-22 | every step passed; leftovers: empty `.adlproj` key, `archos-datalabs-updater\installer.exe` (130 MB); placeholder `example.invalid` links | no: recorded manually by a subagent. Wine only: the real PowerShell check, SmartScreen, Start-menu/Explorer integration, UAC, credential store, NTLM and the wizard pages were not exercised |
| The installer, launch and uninstall pass on real Windows | GitHub Actions `windows-installer` (`.github/workflows/windows-installer.yml`, `workflow_dispatch`), run 45069850523 on `windows-latest`; unit tests: `windows-tests`, run 45072006498 (73 commands, 0 failed); `build`, run 45074412690 (ubuntu and windows green) | 2026-11-22 | installer run 45080018857: 11 of 11 steps PASS (adds the file-association open, the key-store round trip, the uninstall cleanup); the Windows e2e (`windows-e2e`, run 45127028434, 1920x1080 display) is 431 passed, 4 skipped (live servers), 0 failed, again after the Db2 reader (run 45166250520); its first run (45078997862, 1024x768) had 23 failures, all explained as test assumptions about screen size and Linux, none a product defect | yes: re-dispatch the workflows. The installer under test is the one built on the runner, not `dist/`. A headless runner: no desktop, SmartScreen, wizard pages or Explorer |

## Other claims

| Claim | What backs it | Re-runnable test |
|---|---|---|
| The remembered-password path ran on a stubbed OS keyring | `test/e2e/live-sqlserver-oracle.js` stubs `safeStorage` in the main process and runs the real `setSecret` and `getSecret`; `test/db-conn.test.js` covers the serialized, 0600 secrets file | yes |
| Servers not run (SQL Server 2016 and 2025, Oracle 19c, MariaDB, ...) get the version note | `test/db-conn.test.js` (the version matrix), the per-reader unit tests | yes; these servers were not run, which is the claim |
| MySQL tables are `ENGINE=INNODB`, not MyISAM | the goldens `test/golden/families/MY8.sql` and `test/golden/layout/MY8*.sql` are snapshots of our own output and write `ENGINE=INNODB`; `test/platforms-layout.test.js` also asserts it directly | yes: `test/platforms.test.js`, `test/platforms-layout.test.js` |
| What "verified" means (series run on the listed point release; other patch levels inferred) | the `VERIFIED` table of `db.js` and its note text | yes: `test/db-conn.test.js` |

## Run for this fix pass (2026-11-22)

The security and testing fixes of the pre-release pass were run on 2026-11-22 as follows. Each command was run from the repository root; each result is what the run printed. These runs are re-runnable with the commands given (they need the servers named).

| What ran | Result |
|---|---|
| `npm test` | exit 0 |
| `node test/engines.js` (no server variables) | `8 verified, 6 unverified (PostgreSQL 18)`; the six unverified are MySQL, SQL Server (2), Oracle (2) and Db2, each printed with the variable that would run it |
| `ER_PG_VERSION=16 node test/engines.js`, `ER_PG_VERSION=18 node test/engines.js` | each `8 verified, 6 unverified`, with `PostgreSQL 16` / `PostgreSQL 18` printed by the sections and asserted against the server |
| `ER_PG_VERSION=15 ENGINES_ONLY=postgres node test/engines.js` | the section prints `UNVERIFIED (no PostgreSQL server binaries for version 15 ...)`; `ENGINES_ONLY=nosuch` fails (exit 1) |
| MySQL 8.4.13 (tarball `mysql-8.4.13-linux-glibc2.28-x86_64-minimal.tar.xz`: md5 equal, `gpg` Good signature with the expired-key notice), `MYSQL_HOME=... ENGINES_ONLY=mysql node test/engines.js` | `10 verified, 0 unverified`, including the server started without TLS: nothing ticked is refused, No encryption connects plain with the notice, a wrong password over a plain connection carries the notice |
| `MYSQL_HOME=... xvfb-run -a node test/e2e.js live-mysql` | `PASS ... [MySQL 8.4.13]` |
| SQL Server 2022 (16.0.4325.4), `MSSQL_PODMAN=1 ENGINES_ONLY=mssql-live node test/engines.js` | `7 verified, 0 unverified` (a non-loopback name, `localhost.`: plain only with No encryption ticked; the notice with the schema list and in the error of a wrong login; the PRELOGIN stub refused when nothing is ticked) |
| `MSSQL_PODMAN=1 xvfb-run -a node test/e2e.js live-mssql` | `PASS ... [SQL Server 16.0.4325.4]` (the notice beside the schema list, in the error of a wrong password, in the import notes, and on the Compare wizard pages; `secrets.json` mode 0600) |
| SQL Server 2022 container published on 0.0.0.0 and reached through this machine's LAN address (not loopback), then stopped at once: scratch script (not in the repository) | nothing ticked: refused for the self-signed certificate with the way out; No encryption: plain with the notice (also with the schema list and on a wrong password); a PRELOGIN stub on 0.0.0.0: the refusal after one PRELOGIN, and No encryption connects plain. Recorded manually: the script is not kept in the repository |
| Oracle Database Free 23.26.4.0.0 lite, `ORACLE_PODMAN=1 ENGINES_ONLY=oracle-live node test/engines.js` | `4 verified, 1 unverified` (the unverified one is the successful TCPS connection: the listener has no TCPS) |
| `ORACLE_PODMAN=1 xvfb-run -a node test/e2e.js live-oracle` | `PASS ... [Oracle Database 23.26.4.0.0]`, including the refusal of a server with no TLS in the form |
| Oracle Free container published on 0.0.0.0 and reached through the LAN address, then stopped at once: the same scratch script | nothing ticked: refused with the message; No encryption: plain with the notice first; the schema list carries it; a wrong password carries it. Recorded manually |
| `xvfb-run -a node test/e2e.js` rounds `dbtlsui`, `dbkind`, `nodns1`, `live-` (without the server variables), `reverse-schemas`, `reverse wizard`, `compare` (the Compare and Compare logical rounds), `generate-database` | all pass; `live-` prints `2 passed, 3 skipped (unverified), 0 failed` |

Not run in this pass: the SQL Server 2017 and 2019 images, the MySQL 8.0.46 and 9.7.4 tarballs, the Oracle DDL section (`oracle`) and Db2 (nothing in them changed); the unit tests cover the changed connection code for all four kinds. SQL Server through a real server that offers no TLS was not possible (a real SQL Server always offers TLS): the PRELOGIN stub stands in for it.
