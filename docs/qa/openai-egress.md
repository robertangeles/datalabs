# OpenAI-only QA launch (Linux)

## App-owned offline operation

`build/qa-openai-owner.js` accepts `{stage, appDigest, issuerKey}` as its first message on inherited Node IPC only. Start it from a trusted bootstrap, with the independently pinned digest of an immutable, reviewed staging tree and the synthetic issuer’s Ed25519 SPKI public key. Do not take either pin from QA messages. The owner measures the tree, refuses symlinks and digest drift, and forks the staged worker with no inherited host environment, no shared socket, and Node permissions restricted to reading the staged tree.

The worker returns a fresh `{appDigest, instance}` challenge. The issuer signs the UTF-8 JSON `payload`; send `{payload, signature}` where `signature` is base64url Ed25519. Session claims include the challenge, `purpose: "session"`, `provider`, authenticated `subject` and `expiresAt` (Unix milliseconds, at most 120 seconds away). After `admit`, `preview` returns the exact bytes and preview ID. `execute` requires a separate proof with `purpose: "consent"`, the same subject and challenge, the exact `previewId`, `path` and `body`, and its own bounded `expiresAt`. `revoke` and parent disconnect invalidate access; successful execution consumes the preview before awaiting work.

`node --test test/qa-openai-offline.pretest.js` exercises the product owner and staged worker with a separate synthetic issuer. The worker performs a no-send simulation through DataLabs request admission; it cannot select the hosted transport, access a credential store, or activate the desktop. This is not acceptance of the installed package, a real QA issuer, or an OS isolation boundary. Those remain separate deployment gates.

## Existing isolated slot and relay

Offline only. This does not authorize hosted traffic, real bindings, installation or activation. Use a fresh disconnected lab per run: single-ID user namespace, private network namespace with no default routes, mock TLS peer on a private link, disposable app session and synthetic slot. Never run on the desktop or grant host capabilities. If the lab cannot install its own nft rules, stop.

The trusted app calls `launch(stage, sourceSha, reviewManifestSha, reviewedIp, lookup)` from `build/qa-openai-owner.js`. Include the launcher, owner, slot, gateway and broker modules in review. Supply only an already authorized read-only app lookup for the saved OpenAI item (`lookup app archos-datalabs-single-install provider openai`, returning `{code, stdout}`). There is no keyring fallback, bus forwarding or standalone shell entry with ambient authority. No real slot is wired up here.

1. Use a dedicated trusted operator terminal. Independently verify the stage digest and the single IPv4 or IPv6 pin. Public address validation alone cannot establish ownership. For `OpenAI ID bind IP REVIEW_SHA`, only `approve ID bind IP REVIEW_SHA` permits this session's fixed lookup. Otherwise cancel. This grants no send permission.
2. For `OpenAI ID catalog`, only `approve ID catalog` permits the fixed listing. For `OpenAI ID send`, independently inspect the exact preview, destination and model. Enter `approve ID send HEX` with lowercase SHA-256 of the exact UTF-8 body without a trailing newline. Any other line cancels. Stale, changed or disconnected requests require fresh approval.

The networkless slot checks the private inherited IPC binding before listening and rechecks it after approval. Only the slot receives that channel. The launcher installs an exclusive inet output chain with default drop and one exception for the approved IP on TCP/443 before starting the capability-free relay. The slot verifies `api.openai.com` over the Unix byte relay. QA drops all IP output and sees only the opaque broker socket. Destroy the lab after use; the policy deliberately remains until namespace teardown.
