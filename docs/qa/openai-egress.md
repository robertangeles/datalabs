# OpenAI-only QA launch (Linux)

## App-owned offline operation

`build/qa-openai-owner.js` accepts `{stage, appDigest, issuerKey}` as its first message on inherited Node IPC only. Start it from a trusted bootstrap, with the independently pinned digest of an immutable, reviewed staging tree and the synthetic issuer’s Ed25519 SPKI public key. Do not take either pin from QA messages. The owner measures the tree, refuses symlinks and digest drift, and forks the staged worker with no inherited host environment or host broker socket. Node file permissions restrict it to reading the stage.

The worker returns a fresh `{appDigest, instance}` challenge. The issuer signs the UTF-8 JSON `payload`; send `{payload, signature}` where `signature` is base64url Ed25519. Session claims include the challenge, `purpose: "session"`, `provider`, authenticated `subject` and `expiresAt` (Unix milliseconds, at most 120 seconds away). After `admit`, `preview` returns the exact bytes and preview ID. `execute` requires a separate proof with `purpose: "consent"`, the same subject and challenge, the exact `previewId`, `path` and `body`, and its own bounded `expiresAt`. `revoke` and parent disconnect invalidate access; successful execution consumes the preview before awaiting work.

`node --test test/qa-openai-offline.pretest.js` exercises the product owner, staged worker and DataLabs HTTPS transport with a separate synthetic issuer. On Linux, the trusted offline bootstrap places `openai.sock` beside the stage inside the same private lab directory and measures the fixture CA at `openai-relay.pem` inside the stage. Only that socket and CA can be used; the transport verifies TLS for `api.openai.com` and cannot fall back to DNS or direct HTTPS. The test gateway forwards only to a mock on loopback. The worker uses a fixed non-credential fixture value; no saved key, keyring or desktop is used. Without the relay the operation fails closed.

Installed acceptance, an independently authenticated production issuer, an authorized app-only saved binding and enforced OS egress isolation are separate deployment gates. This worker does not enable them.

## Existing isolated slot and relay

Offline only. This does not authorize hosted traffic, real bindings, installation or activation. Use a fresh disconnected lab per run: single-ID user namespace, private network namespace with no default routes, mock TLS peer on a private link, disposable app session and synthetic slot. Never run on the desktop or grant host capabilities. If the lab cannot install its own nft rules, stop.

The trusted app calls `launch(stage, sourceSha, reviewManifestSha, reviewedIp, lookup)` from `build/qa-openai-owner.js`. Include the launcher, owner, slot, gateway and broker modules in review. Supply only an already authorized read-only app lookup for the saved OpenAI item (`lookup app archos-datalabs-single-install provider openai`, returning `{code, stdout}`). There is no keyring fallback, bus forwarding or standalone shell entry with ambient authority. No real slot is wired up here.

1. Use a dedicated trusted operator terminal. Independently verify the stage digest and the single IPv4 or IPv6 pin. Public address validation alone cannot establish ownership. For `OpenAI ID bind IP REVIEW_SHA`, only `approve ID bind IP REVIEW_SHA` permits this session's fixed lookup. Otherwise cancel. This grants no send permission.
2. For `OpenAI ID catalog`, only `approve ID catalog` permits the fixed listing. For `OpenAI ID send`, independently inspect the exact preview, destination and model. Enter `approve ID send HEX` with lowercase SHA-256 of the exact UTF-8 body without a trailing newline. Any other line cancels. Stale, changed or disconnected requests require fresh approval.

The networkless slot checks the private inherited IPC binding before listening and rechecks it after approval. Only the slot receives that channel. The launcher installs an exclusive inet output chain with default drop and one exception for the approved IP on TCP/443 before starting the capability-free relay. The slot verifies `api.openai.com` over the Unix byte relay. QA drops all IP output and sees only the opaque broker socket. Destroy the lab after use; the policy deliberately remains until namespace teardown.
