# Release notes

## Unreleased

### MySQL: time-zone datatype mapping (datagov decision t_f2db2d15)

Regenerating a MySQL script from an existing model now writes different date-time types. Review the script before running it on a database built from an older script.

**MySQL 8.x grid**

| Logical type | Before | Now | Why |
|---|---|---|---|
| TIMESTAMP | `TIMESTAMP` | `DATETIME(6)` | A zone-less date-time is a wall clock. MySQL `TIMESTAMP` converted it through the session time zone, dropped fractions and ended in 2038. |
| DATETIME, DATETIMN | `DATETIME` | `DATETIME(6)` | Keeps microseconds. |
| TIMESTAMPTZ, DATETIMEOFFSET | `TIMESTAMP` / `DATETIME` | `DATETIME(6)` | MySQL has no type with an offset. Store the instant as UTC by convention: normalize inputs before writing (`DATETIME` cannot infer the zone of an offset-free value), and use `time_zone = '+00:00'` in every writer session. `DATETIME` runs to 9999; `TIMESTAMP` ends at 2038-01-19 03:14:07 UTC. |
| TIMESTAMP LOCAL TZ | `TIMESTAMP` | `TIMESTAMP(6)` | Session-zone conversion is what this type means. The 2038 limit still applies, and lint reports it. |

**Old files (no platform named, the legacy grid):** TIMESTAMP and TIMESTAMPTZ change from `TIMESTAMP` to `DATETIME`. Precision stays as before.

**Lint:** TIMESTAMPTZ and TIMESTAMP LOCAL TZ are no longer reported as "MySQL 8.x refuses". MySQL 8.4.13 accepts both, and that false warning caused the PR #14 CI failure. The new info-level notes appear in Model checks, in the Generate Database log (as "Note:") and in the toast (as "N note(s)"). They cover two things: the lost writer's offset with the UTC convention (TIMESTAMPTZ, DATETIMEOFFSET), and the 2038 range of `TIMESTAMP` (TIMESTAMP LOCAL TZ). A note never blocks generation.

**Compare / Merge:** if a selected change would convert a MySQL column between `TIMESTAMP` and `DATETIME`, the script emits no executable SQL. This applies with Datatype unchecked and with Rebuild enabled. To change only another property, keep the existing physical type when applying the change manually, or deselect the row to generate the remaining changes. For an intentional conversion, choose the session time zone, check range and values, and migrate separately. Precision-only changes still generate SQL.

**Defaults:** current-time `DEFAULT` and `ON UPDATE` functions use the precision of the emitted column. For example, `DATETIME(6)` pairs with `CURRENT_TIMESTAMP(6)` even if an existing model specifies `(0)` or `(00)`. A literal or parenthesized expression is preserved when a following `ON UPDATE` is adjusted. Model checks report adjustments to explicitly specified precision. Generation does not change the stored model or any physical type override.

**Not changed:** the user's temporal precision is still ignored, and precision is fixed at 6. A `{F=n}` placeholder is a separate follow-up. The SQL Server, Oracle, PostgreSQL and Snowflake cells approved in the same decision have not been applied yet (see `test/tz-proposal.json`).
