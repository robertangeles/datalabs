# Time-zone mapping: reproduction and proposed native cells (for datagov review)

Card t_51a6f610. Branch `fix/mysql-tz-type-mapping` (local only, based on `origin/main` 3e05870). **No product file is changed.** `platforms/*.js`, `typemap.js`, `ddl.js` and the lossy-conversion policy are as they are on main. This document, `test/tz-mapping.test.js`, `test/tz-proposal.json` and `test/tz.probe.js` are the only additions.

## How it was reproduced

The probe writes one instant, `2026-03-29 01:30:00.123456(7) +05:30` (= `2026-03-28 20:00:00.123456 UTC`), with the session zone set to +11:00. It reads the value back with the session zone set to UTC. It does this for every temporal logical type, as each grid maps it.

| Engine | Server | How |
|---|---|---|
| MySQL | 8.4.13 Community (the checksum-pinned CI tarball, sha256 `5dfbb764…d4ed2`) | `test/mysqlcluster.js` throwaway server |
| PostgreSQL | 18.7 | throwaway `initdb` cluster on a unix socket |
| SQL Server | 2022 RTM-CU28-GDR 16.0.4335.5, Developer, rootless Podman | `test/mssqlcluster.js` |
| Oracle | Database Free 23.26.4 (the `latest-lite` image; the grids call it 19c/26ai) | rootless Podman, SYSTEM in FREEPDB1 |
| Snowflake | **not run**: no account, and creating one would cost money | Snowflake docs, *Date & time data types* |

## Findings

### 1. MySQL 8: the `rejects` list does not match the grid (this is the live CI failure)

`platforms/mysql.js` lists `TIMESTAMPTZ` and `TIMESTAMP LOCAL TZ` in `rejects['mysql-8']`, and its comment says those are "cells that are null in the grid". But the `mysql-8` grid maps both cells to `TIMESTAMP`, and MySQL 8.4.13 accepts `TIMESTAMP`. So `test/mysql.engine.js:76` fails, both on the PR #14 `mysql-live` CI run (run 50426566847) and locally. Side effect: lint shows a false "the server refuses" warning on every TIMESTAMPTZ / TIMESTAMP LOCAL TZ column for MySQL 8.

* I took both names out of `rejects` **in memory only** (preload `tz-rejects-overlay.js`) and re-ran the live engine section. The type loop then passed, along with 7 more sections (import, round trip, Compare, actions).
* The next failure is unrelated: `connection()` hits caching_sha2_password RSA key retrieval over plain TCP (`db.js:369`). That belongs to the MySQL live CI card, not this one.

Other MySQL cells:

| Logical | Cell | Live result | Issue |
|---|---|---|---|
| TIMESTAMP (zone-less) | `TIMESTAMP` | written 01:30+05:30, read in UTC as `2026-03-28 20:00:00` | MySQL TIMESTAMP converts to the session zone, so the wall clock is not kept. A zone-less type needs `DATETIME` |
| TIMESTAMPTZ | `TIMESTAMP` | `2026-03-28 20:00:00` | the instant is kept but the offset is not (MySQL has no offset type), the fractions are dropped, and the range is 1970–2038 |
| DATETIMEOFFSET | `DATETIME` | `2026-03-29 07:00:00` | the offset and the instant are both lost: the value is converted to the writer's session zone and stored as wall time |
| DATETIME / DATETIMN / TIMESTAMP LOCAL TZ | no fsp | `.123456` dropped | fsp 0 |

### 2. SQL Server: `TIMESTAMP`, `TIMESTAMPTZ` and `TIMESTAMP LOCAL TZ` generate `timestamp`, which is rowversion

This applies to the full grids 2017, 2019 (used for 2019, 2022 and Azure SQL DB) and 2025. In T-SQL, `timestamp` is a synonym for `rowversion`, a binary row counter, not a date.

* Every write was refused: `Msg 273 Cannot insert an explicit value into a timestamp column`.
* A table with a TIMESTAMP and a TIMESTAMPTZ attribute is generated with no lint warning, and the server refuses it: `Msg 2738 A table can only have one timestamp column`.
* `DATETIMEOFFSET` in the 2019 grid (and legacy) is `datetimeoffset(0)`, while 2017 and 2025 use `(7)`. Live: `.1234567` dropped.
* Synapse maps `TIMESTAMPTZ` and `TIMESTAMP LOCAL TZ` to `datetime2`: the offset is dropped (the probe ran on the 2022 engine; **Synapse itself is UNVERIFIED**).

### 3. Oracle 19c / 26ai: the zoned types generate plain `TIMESTAMP`

| Logical | Cell | Live result (read with session UTC) |
|---|---|---|
| TIMESTAMPTZ | `TIMESTAMP` | `2026-03-29 01:30:00.123456`: the offset is silently dropped and the instant is ambiguous |
| TIMESTAMP LOCAL TZ | `TIMESTAMP` | `01:30`, the same in every session: no LTZ behaviour |
| DATETIMEOFFSET | `TIMESTAMP` | the offset is dropped |

### 4. PostgreSQL 13–16 (and legacy): the date-time types generate `time`

| Logical | Cell | Live result |
|---|---|---|
| DATETIME | `time(6) without time zone` | `01:30:00.123456`: **the date is lost** |
| DATETIMN | `time(6)` | the date is lost |
| DATETIMEOFFSET | `time(6) with time zone` | `01:30:00.123456+05:30`: the date is lost (timetz) |
| TIMESTAMP LOCAL TZ | `timestamp(6) without time zone` | wall time, same in every session: no LTZ behaviour |

### 5. Snowflake (docs only, UNVERIFIED live)

* DATETIMEOFFSET maps to `TIMESTAMP_NTZ`: the offset is dropped. `TIMESTAMP_TZ` keeps UTC plus the offset.
* TIMESTAMP maps to bare `TIMESTAMP`, whose kind follows the account's `TIMESTAMP_TYPE_MAPPING` (NTZ by default, but it can be changed). A model should not depend on an account setting.
* SMALLDATETIME (a zone-less source type) maps to `TIMESTAMP_LTZ`.

## Proposed native cells (test/tz-proposal.json)

| Grid | Logical | Today | Proposed | Kept |
|---|---|---|---|---|
| mysql-8 | TIMESTAMP | TIMESTAMP | DATETIME(6) | wall clock + fractions |
| mysql-8 | DATETIME, DATETIMN | DATETIME | DATETIME(6) | fractions |
| mysql-8 | TIMESTAMPTZ | TIMESTAMP | TIMESTAMP(6) | instant + fractions (offset: **known loss**) |
| mysql-8 | TIMESTAMP LOCAL TZ | TIMESTAMP | TIMESTAMP(6) | native LTZ + fractions |
| mysql-8 | DATETIMEOFFSET | DATETIME | TIMESTAMP(6) | instant (offset: **known loss**) |
| mysql-8 | rejects | …, TIMESTAMPTZ, TIMESTAMP LOCAL TZ | drop those two | matches the server |
| sqlserver-2017/2019/2025 | TIMESTAMP | timestamp | datetime2(7) | wall clock |
| sqlserver-2017/2019/2025, synapse | TIMESTAMPTZ | timestamp / datetime2 | datetimeoffset(7) | instant + offset |
| sqlserver-2017/2019/2025, synapse | TIMESTAMP LOCAL TZ | timestamp / datetime2 | datetimeoffset(7) | instant (no LTZ type exists; offset is a superset) |
| sqlserver-2019 | DATETIMEOFFSET | datetimeoffset(0) | datetimeoffset(7) | fractions, same as 2017 and 2025 |
| oracle-19c/26ai | TIMESTAMPTZ | TIMESTAMP | TIMESTAMP(6) WITH TIME ZONE | instant + offset |
| oracle-19c/26ai | TIMESTAMP LOCAL TZ | TIMESTAMP | TIMESTAMP(6) WITH LOCAL TIME ZONE | native LTZ |
| oracle-19c/26ai | DATETIMEOFFSET | TIMESTAMP | TIMESTAMP(7) WITH TIME ZONE | instant + offset + 100 ns, same as datetimeoffset(7) |
| postgres-13-16 | DATETIME, DATETIMN | time(6) | timestamp(6) | date + time |
| postgres-13-16 | DATETIMEOFFSET | time(6) with time zone | timestamptz(6) | date + instant (offset: **known loss**) |
| postgres-13-16 | TIMESTAMP LOCAL TZ | timestamp(6) without time zone | timestamptz(6) | native LTZ |
| snowflake | TIMESTAMP | TIMESTAMP | TIMESTAMP_NTZ | explicit, no account dependence |
| snowflake | SMALLDATETIME | TIMESTAMP_LTZ | TIMESTAMP_NTZ(0) | zone-less, minute-ish precision |
| snowflake | DATETIMEOFFSET | TIMESTAMP_NTZ | TIMESTAMP_TZ | instant + offset |

All proposed cells were run live (except Snowflake) with `TZ_PROPOSAL=1 node test/tz.probe.js <dialect>`. Every cell was accepted and kept what the table says. See `probe-*-proposal.jsonl`.

## Decisions needed from datagov (not made here)

1. **Known lossy cells.** MySQL and PostgreSQL have no type that keeps the writer's offset, so TIMESTAMPTZ / DATETIMEOFFSET keep only the instant. Should lint flag these columns, or not? That is a lossy-conversion policy question, and this card does not change the policy.
2. **Legacy grids** (`*-legacy`, used for old files that name no version) carry the same defects (SQL Server `timestamp`, Oracle `TIMESTAMP`, PG `time`). Should they change too? Doing so changes the DDL that existing files generate.
3. **MySQL TIMESTAMP range** (1970–2038) for TIMESTAMPTZ / DATETIMEOFFSET, against `DATETIME(6)` with a UTC-storage convention.
4. **Precision.** The cells are proposed at 6 (7 for the offset types that come from SQL Server). DATETIMEOFFSET is a "scaled" type in options (`DATETIMEOFFSET(3)`), but no grid cell uses `{S}`/`{P}` for it, so a user's precision is ignored today. Keep fixed precision, or template it?
5. **Out of tz scope but adjacent:** RANGETIMESTAMP / RANGETIMESTAMPTZ also map to `timestamp` (rowversion) on SQL Server and to plain `TIMESTAMP` on Oracle. ROWVERSION maps to a date-time on MySQL / PG / Oracle. Oracle TIME and DATETIMN map to DATE.

## Impact of applying the proposal (for the later product PR)

* The SQL Server sample model's `Customer.Joined` (TIMESTAMP with a default) currently relies on the rowversion `Msg 1755` path. `test/engines.js` mssql() asserts that warning and refusal. With `datetime2(7)` the default becomes valid, so the engine test and the `ddl.js:670` rule's sample need updating.
* `test/dialects.test.js`, golden files and Compare goldens that print these cells will change. Run `npm test` plus `test/engines.js` (mysql, mssql, oracle, postgres) on the product PR.
* Wire `node test/tz-mapping.test.js` into `npm test` in the same PR (it fails on main today: 35 mismatches).
