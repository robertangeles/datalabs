# Security threat model

## What we protect

- Local models and their Git history: schema, business definitions, lineage
  and classification can be sensitive even without database rows.
- Database credentials, the user's machine, and the integrity of source
  databases and models.

## From whom, and where we draw the boundary

| Threat | Control |
| --- | --- |
| A malicious file, repository or script tries to execute code or reach the host. | The Electron renderer is sandboxed, with a restricted preload bridge, no Node integration and a content security policy. Git rejects unsafe repository configuration. Automation has no files or network and is time-limited. |
| A hostile database server or network impersonator targets the app or credentials. | Remote database connections default to verified TLS. Remembered passwords use OS-backed encryption; the app refuses to save them without an OS keyring. |
| An accidental edit or generated script changes a source database. | Readers query metadata read-only. Compare starts at Ignore. DataLabs writes database changes as SQL for the user to review and run. |
| A hostile model, repository or server plants SQL in a generated script. | Raw SQL fields are screened for statement breakouts; export is blocked if screening finds a problem. |

## Residual risk we accept

- Screening cannot prove SQL is harmless. Review generated scripts before running
  them, especially from untrusted sources. Automation scripts can rewrite the
  open model (undoable).
- Users can explicitly choose weaker database transport options where supported.
  Plain transport can expose credentials and metadata; skipped verification loses
  server identity assurance. Git remotes can use plain `http://`, which exposes
  model data and any credentials sent. Lock changes attempt a push to the first
  remote.
- A hostile server can still hang a live reader in the main process. Track
  that exception and accepted build-tool advisories in
  [Security exceptions](SECURITY-EXCEPTIONS.md).
- Model files and Git copies are not a secrets store. Local access, sharing
  and exported SQL are under the user's control. Windows packages are unsigned.

Sources: [README safety](../README.md#safety) · [README limits](../README.md#limits-stated-plainly)
· [`main.js`](../main.js) · [`preload.js`](../preload.js) · [`index.html`](../index.html)
· [`db.js`](../db.js) · [`git.js`](../git.js) · [`model.js`](../model.js) · [`ddl.js`](../ddl.js).
