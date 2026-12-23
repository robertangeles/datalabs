# Archos DataLabs AI Assistant plan

**Status:** This document records approved scope, design decisions and outstanding verification. It does not describe shipped features, establish that any implementation passed review, or authorise a merge or release. This first slice adds documentation only.

## Product scope

Help modellers understand, review and edit a model without leaving DataLabs. Users bring their own provider access or a local model. DataLabs does not host AI, meter usage or receive telemetry. The preview lets users see what leaves DataLabs; the diff lets them see what would change before committing it.

| Phase | Scope | Release status |
| --- | --- | --- |
| 1. Ask | API keys for Anthropic, OpenAI, Google, xAI and Meta; local Ollama, llama.cpp and Unsloth. Ask about the model or selection, explain, critique naming or lint, and draft descriptions. Exact payload preview and local metadata-only activity log when enabled. | Approved scope; ships with phase 2, not on its own. |
| 2. Edit with review | Propose entity, column, relationship, rename and description edits; show the diff, require acceptance and make one undo step. Text-to-model calls the selected provider; Paste SQL parses data definition language (DDL) locally, outside the assistant, and needs its own sign-off before delivery. | Approved scope; proposals are logical-only in the first release. Independent physical models support Ask only. |
| 3. Your own AI client | Model Context Protocol (MCP) server: read tools first, write tools behind a separate off-by-default switch and the same review path. Sign in with ChatGPT is a separate route. | In scope for development. Availability remains conditional on client and sign-in route verification, applicable terms and separate release review. |
| 4. Later | See the deferred list below. | Not scheduled. |

| ID | Status | Product decision |
| --- | --- | --- |
| D1 | Approved | Bring API keys for all five hosted providers. No Claude or Google consumer login. MCP is phase 3; ChatGPT sign-in there is conditional on confirmation from OpenAI. |
| D2 | Approved | MCP is in phase 3; this does not clear its evidence or review gates. |
| D3 | Approved | First release combines phases 1 and 2. No AI-written scripts. |
| D4 | Approved; later privacy decisions narrow egress | Structure only by default: names, types, keys and relationships. Free text defaults off on every open or reopen; any opt-in is limited to that open document and cannot bypass classification or reader isolation. Confidential, restricted, PII-marked and regulation-tagged entities are excluded by default. Never send rows or samples. |
| D5 | Approved | Planning continues. No AI code merges until a patch release replaces the vulnerable drivers shipped in v1.3.4. Live-database readers must run in workers outside Electron's main process before the assistant reads live-database text. See [Security exceptions](SECURITY-EXCEPTIONS.md) for the reader-isolation requirement. |
| D6 | Approved; closed | Clean-room means built from scratch by using the app. No further action. |
| D7 | Approved scope; availability conditional | Ollama, llama.cpp and Unsloth are in first-release scope, using literal loopback in app settings only. A supported Unsloth route still needs evidence; do not silently drop it. |
| D8 | Approved | The plan may be public in `docs/`. Private review material and test evidence are not part of this document. |

## Fixed requirements

| ID | Status | Requirement |
| --- | --- | --- |
| R1 | Fixed | AI output never runs or applies anything without explicit user confirmation. No generated DDL is run against a database. |
| R2 | Fixed | Send only to the chosen provider. Keep the exact content one click away from Send. Open the full preview before the first send per opened document and again on the changes listed in DD2. |
| R3 | Fixed | Provider calls and keys stay in Electron main. The renderer gains no network access; its Content Security Policy (CSP) is unchanged. |
| R4 | Fixed | Treat AI output as untrusted. Validate every candidate on the main-process side before it reaches the page. |
| R5 | Fixed | Treat names, comments, defaults, checks, view and routine bodies, and imported DDL as untrusted data, not instructions, including on the MCP route. |
| R6 | Fixed | CI uses synthetic data and fake providers only. CI does not verify real-provider compatibility. |
| R7 | Fixed | Never ask for, store, or relay Claude.ai or Google consumer logins. |
| R8 | Fixed | Preview and send use the same serialised request body; assert byte equality against the real transport. |
| R9 | Fixed | Hosted egress uses a fixed hostname allowlist and certificate-verified Node HTTPS. No project endpoint or proxy support in the first release; corporate proxy users may be unable to connect. |
| R10 | Fixed | Main-only OS-backed `safeStorage`; credentials go in headers, never URLs or logs. UI supports rotate and revoke. Without an OS keyring, refuse to save; no weaker store. |
| R11 | Fixed | In-memory history per document, swapped on document change and dropped on close; no transcript on disk. See E4 for when to discard history. |
| R12 | Fixed | Render catalog text and model output as text nodes only, never `innerHTML`. |
| R13 | Fixed | AI is off by default; enforce in main. Only status is available while off, and no AI socket opens. |
| R14 | Fixed | Phase 3 reuses the payload allowlist and validate/diff/accept path. Write tools are off by default. Review transport and authorisation per client route. DataLabs can show its handoff to the client, not what that client sends onwards. |
| R15 | Fixed | Exclude objects and their references: relationships, inherited foreign keys, subtypes, views, lineage and data-flow mappings, submodels and glossary links. The final-body scan covers excluded entity names and excluded-only column names. A shared column spelling never permits a reference back to the excluded entity. |
| R16 | Fixed; transport rule set | One payload builder and one main-side transport. Hosted uses verified HTTPS; the security reviewer permits HTTP only to literal `127.0.0.1` or `::1`, verified on the connected socket, with no hosted key or OAuth token. Refuse `localhost` and all redirects; tests for 301, 302 and 307 must see zero second-server requests. |

## Engineering design

- **Boundary and reuse.** Add sender-gated `ai:*` handlers through `preload.js`, session coordination in `ai-main.js`, and a network-free `assistant-ui.js`. Reuse `setSecret`/`getSecret`, `options-store.js`, entity classification and `validate`/`commit` in the existing model flow. No provider SDKs, new project-file fields, database connection, macro sandbox or telemetry. Options hold the enable flag, provider/model and local port, not project context; keys stay in the existing secure store, and local setup needs no hosted key.
- **Preview and state.** `ai-payload.js` allowlists fields, closes exclusions over references, assigns preview-local namespace aliases and serialises eligible fields. Show eligible unclassified entities separately in the preview. Entity eligibility never overrides mandatory exclusions or the structure-only limit below, and it does not clear free text. A one-request inclusion override remains a gated design: only where exclusion policy permits, it must be previewed, never saved, and independently verified before it is enabled. Disclose the sharing boundary on enable and show source-dated terms before first use of each provider. The final-body check covers question, history and escaped names as well as model data; withhold matching model text visibly and refuse any remaining forbidden match. Never truncate silently. Refuse oversize bodies with the byte count and advice to narrow scope. An empty model scope may still allow a general question with a visibly empty model context.
- **Request lifecycle.** Main owns one preview, in-flight request and pending proposal per document. Preview returns `previewId` and the exact wire body with headers masked. Send looks up stored bytes by ID; no renderer-supplied body. Invalidate immediately on relevant edits, scope or switch changes and disable Send while rebuilding; also reject stale provider/model, older generations and duplicate sends. An actual document switch, cancellation, close or feature-off aborts the request and discards late answers, errors and proposals, even after re-enable. Never show or apply a result in a different document.
- **Provider and transport.** `ai-providers.js` plans three request formats: Anthropic Messages, OpenAI-style chat (OpenAI, xAI, Meta and local) and Gemini. Verify fixed routes, header auth and terms before enabling targets, including Meta and Gemini discrepancies; a model name is not a URL. `ai-transport.js` owns all AI sockets: direct HTTPS with certificate checks for hosted targets, literal-loopback HTTP under R16, no proxies or redirects. Bound connect, total time and response size; redact credential echoes (including escaped forms) before anything reaches the page. Use named outcomes for missing setup, refusal, authentication, rate limit, TLS/DNS, timeout, oversized, empty or malformed reply, cancellation and provider failure. Never auto-retry or expose raw error bodies.
- **Proposal and accept.** `ai-proposal.js`/`ai-worker.js`: closed op list (add/rename/describe/delete entities; add/rename/retype/change nullability/describe/delete attributes; add/delete relationships). Accept only preview aliases or earlier same-list references; allocate real IDs locally and reject unexpected keys. In a bounded worker, copy the full model, apply ops, run commit-equivalent normalisation, then check every changed path against explicit ops and declared cascades, sent scope and protected fields. Reject the whole proposal for any forbidden change, including to governance fields or unsent text. Validate the candidate and show the same `pathDiff` used by that invariant. Accept consumes a one-time claim, checks document identity and snapshot, and applies exactly that candidate as one `commit()` and one undo. Reject, cancellation or a stale model leaves it unchanged.
- **History and audit.** Keep only questions and answers in per-document memory, rebuild model context each turn, and include any reused history in the exact preview. When history is dropped under E4, show a restart notice and record a fixed metadata-only reason. The separate audit log stays on this machine. Only the main process writes it, with owner-only access and a closed list of metadata fields: reject any extra field, including in nested objects. Never log content, secrets, paths or project/object names. Users can clear the log. Prune it on startup at 90 days or 10 MB, whichever limit is reached first. If recording the outcome fails after an answer arrives, show a warning without losing the answer.
- **Initial test bounds (E7).** Connect 10 s; total hosted 120 s, local 600 s; response 4 MB; default request cap 600 KB, lower per target as needed. Worker 10 s, 512 MB old space, 500 ops, 2 MB proposal JSON. Preview rebuild debounce 300 ms after immediate invalidation. Prototype history bounds 20 turns or 1 MB per document remain subject to E4. These are starting test bounds, not measured performance or provider guarantees; measure on Node 24.

| ID | Status | Engineering decision |
| --- | --- | --- |
| E1 | Confirmed by Chief | Op list against preview aliases with a path allowlist; reject whole proposal on invariant failure. No full-model replacement. |
| E2 | Confirmed by Chief | Proposal processing, cascades and diff use a time- and memory-limited worker. |
| E3 | Confirmed by Chief | Main owns request bytes and in-memory history; send only by valid `previewId` with the exact previewed bytes. Reject stale previews. |
| E4 | Data policy specified; release verification pending | Drop prior turns when the effective filter gets stricter or the provider changes. Looser filters and same-provider model changes do not by themselves drop history. Any retained history remains subject to the exact preview and final-body check. |
| E5 | Confirmed by Chief | Provider calls stay out of the tracked model-edit path; bind them to the document and check the live snapshot before acceptance. DD10 governs switching. |
| E6 | Confirmed by Chief | Three request formats (`anthropic`, `chat`, `gemini`) for the hosted and local targets above, not verification of endpoints or auth. |
| E7 | Confirmed by Chief for initial testing only | The bounds above are not guarantees; QA must test boundaries. History policy stays subject to E4. |
| E8 | Confirmed for PR1 only | Extract the shared worker helper and preserve file-import behaviour. No pasted DDL, AI path or additional caller approved here. |
| E9 | Confirmed by Chief | Use `pathDiff` for both invariant and displayed changes, including foreign-key columns and cascades. Do not use `compareLogical`. |
| E10 | Confirmed by Chief | Synthetic loopback-only fake provider; no test CA bypass or production test hook. |
| E11 | Approved | The user explicitly selects Ask or Change model. Ask never produces a model diff. |
| E12 | Confirmed by Chief | Pass a label to `setSecret`: “API key not saved: no OS keyring available”. Preserve database-password wording; no fallback store. |
| E13 | Approved | First-release proposals are logical-only. Independent physical models support Ask only. |

## Design decisions

| ID | Status | Design decision (not runtime sign-off) |
| --- | --- | --- |
| DD1 | Approved design | Third section of the right dock; wide preview and review dialogs. |
| DD2 | Approved design | Keep the send summary visible and the exact preview one click away from Send. Open the preview automatically before the first send per opened document and after a change to provider, scope or selected objects, exclusions, the free-text switch in either direction, or a switch to Change model. Otherwise the preview remains optional. |
| DD3 | Approved design | Deletions, renames, changes, additions, descriptions; show counts, group by entity and collapse low-risk groups above 20 rows. |
| DD4 | Approved design | Accept all or reject, with one undo step. Require acknowledgement for any deletion and a separate second confirmation for more than five deletion rows or more than 50 total rows. Cancel returns to review; Enter must not accept by default. |
| DD5 | Approved design | Disable API-key setup without a keyring, explain why and link to help. No session-only key or fallback store. |
| DD6 | Approved design | Read-only metadata activity list in Options. It shows when and where, not contents or proof a named entity was never sent. |
| DD7 | Approved design | Plain text-balloon ribbon icon in the existing style; no separate assistant branding. |
| DD8 | Approved design | Plain pre-wrapped text with monospaced fenced code as text nodes. R12 rules out HTML rendering. |
| DD9 | Approved design | Palette, View, Design ribbon and selection context menu. Ask and Change model are explicit; Paste SQL stays outside the assistant and offline. |
| DD10 | Approved design | Keep completed conversations per document with a tab-title label. Abort in-flight requests on actual document switch and ignore late results. |

## Delivery and proof

Data governance (DataGov) owns data policy; Cyber owns security review; the Chief of Staff (Chief) owns design sign-off within the approved scope; quality assurance (QA) independently verifies implementation. The gates below describe evidence to produce, not approvals granted here. Record the applicable policy, control and design decisions before proceeding with affected work; verify implementation evidence on the exact change before merge. D5 remains an AI-code merge gate; release approval is separate.

| Slice | Planned scope | Prerequisites and gates |
| --- | --- | --- |
| PR0 | This document only. | D5 does not apply to this docs-only slice. |
| PR1 | Extract the shared import worker, preserve file-import behaviour and add packaging coverage. No pasted DDL or AI code. | QA checks behaviour parity and packaging (E8). D5 does not apply because this slice contains no AI code. |
| PR2 | Payload allowlist, exclusion closure, aliases, final scan and size handling. | DataGov records the approved field list and applicable inclusion/exclusion rulings before payload work. QA requires fixtures and sent-byte checks for excluded objects and shared names. D5. |
| PR3 | Provider request formats, target table, golden requests and response parsing. | Engineering records first-party route, authentication, compatibility and source-dated terms evidence for each target before enabling it; Cyber reviews targets and authentication controls. D5. |
| PR4 | Single transport, loopback, TLS, redirects, proxy refusal, timeouts and redaction. | PR3; Cyber reviews the R9/R16 transport controls and exact-change evidence for refusal, bounds and redaction. D5. |
| PR5 | Main/preload/settings, key lifecycle, preview/send/cancel/history, audit and off enforcement. | PR2/PR4; DataGov records the closed audit contract and applicable data/history rulings before implementation. Cyber reviews main-process boundaries and evidence for key storage, log protection and no sockets while off. D5. |
| PR6 | Phase 1 setup, panel, preview, text answer and entry points; fake-provider UI coverage. | PR5; Chief signs off the setup, panel and preview flows before UI work. Cyber reviews redaction and text-only rendering evidence; QA checks forced preview and cancellation. D5. |
| PR7 | Proposal ops and worker, invariant, reviewed diff rows, validate and one-time claim. | PR1/PR2/PR5 and E13 where relevant; Cyber reviews the worker boundary, protected-field checks and one-time claim, with rejection tests. D5. |
| PR8 | Review UI, accept/reject, stale refusal and one undo; end-to-end coverage. | PR6/PR7; Chief signs off the review and confirmation flow before UI work, within E11/E13. QA checks stale refusal, confirmation thresholds and one undo. D5. |
| PR9 | Offline Paste SQL via `ddl:importText` and a bounded worker; reuse the existing import flow with a 5 MB cap for pasted input, separate from provider limits. | PR1; Chief records paste-specific design approval before delivery work, with any triggered DataGov and Cyber reviews. QA verifies no provider call, import parity and the paste limit. D5 (phase 2 scope). |

- **Data boundaries.** Free-text opt-in resets on every model open or reopen. Until reader isolation is in place, importable free text stays out; no field has been cleared for text egress, so model context stays structure-only. Including an entity, even by a future one-request override where permitted, cannot change that limit or bypass mandatory exclusions. The approved final-body scan covers all excluded entity names and excluded-only column names, with excluded references removed even when a column name is shared. Integrated proof remains required. First-release SQL masking covers string literals and comments, including in `CHECK` and `DEFAULT`, with no short-enum exemption or opt-out. This does not open the reader-isolation gate.
- **Remaining holds.** For phase 3, Engineering records client entitlement and sign-in eligibility separately; Cyber reviews transport and authorisation per route before enablement. No phase 3 delivery schedule or release clearance is recorded here. Engineering verifies supported local routes before enabling them and rechecks provider terms before release. QA runs an authorised real-provider smoke test before release; fake CI is not a substitute. DevOps verifies the driver patch release required by D5. The product owner must separately approve production release.
- **Verification.** Test first on Node 24. Keep existing DDL reply, size, timeout and termination behaviour, and test that missing packaged modules/workers fail. Wire every new module into `package.json` packaging and its tests into the test chain in the same slice. Use synthetic fake-provider and transport tests: exact preview/send bytes, exclusion on first and later turns, zero DB calls, literal loopback/no second connection, TLS and redaction, off/no sockets, bounded worker, protected-field invariants, document/session identity, stale and late-result refusal, review/accept equality and one undo. Exercise packaged startup, keyboard access, keyring behaviour and before/after Playwright evidence for UI. A green fake suite proves controls, not provider answer quality or real-provider compatibility.
- **Delivery.** Use one short-lived branch per independent slice from current `main`; keep each slice to one concern. Run lint, typecheck, tests and build locally; require independent review and applicable data governance and security checks on the exact change. Verify the current base, CI, rollback and post-merge evidence. Release phases 1 and 2 together only after their gates pass and the release is approved. Rollback: turn AI off or return to the previous build; no project migration, and keys remain until removed.

## Out of scope

**Deferred to phase 4; not scheduled:**

- Reusable skills for standards and governance.
- Image and document input, including whiteboard-photo-to-model.
- Plan-then-edit or multi-step agent mode.
- Per-project context text and saved question-and-answer transcripts. This does not defer the first-release local metadata-only audit log.
- Launching the user's own `claude` CLI.
- Proxy support.

**Rejected:**

- Sending row data or samples.
- Archos-hosted AI, credits or metering.
- Claude or Google subscription OAuth.
- Running generated DDL against a database.
- AI-written scripts or macros.
- Custom or remote OpenAI-compatible endpoint URLs.
- Copying text, assets or UI from other modelling tools, including SQLDBM; feature ideas only.

**Parked candidates, not put for approval:**

| ID | Status | Candidate |
| --- | --- | --- |
| C1 | Parked | Column-level classification and a PII scan that suggests classifications. |
| C2 | Parked | Roles and editable pre-prompts. |
| C3 | Parked | Per-provider test-connection button. |
| C4 | Parked | Token and cost estimate beside the preview. |
| C5 | Parked | One-click exclusion in the explorer context menu. |
| C6 | Parked | Metadata-only audit log export. |

Streaming, tool calling, per-row acceptance, automatic glossary adoption and exact provider token counting are not in the first-release engineering baseline. Revisit only through an explicit scope decision. Phase 3 remains subject to separate verification and is not broken into slices here.
