# OpenAI-only QA launch (Linux)

Offline by default: this does not authorize hosted requests, install anything, or enable the Assistant. Use only a reviewed staging manifest and synthetic data. Do not use the launcher directly on the host.

## Existing OpenAI slot (separate clearance required)

Use only a reviewed OpenAI-only stage and a trusted operator-controlled, owner-only socket directory. The protected app-side entry `build/qa-openai-slot.js SOCKET REVIEWED_PUBLIC_IP` runs outside QA with the app's existing Secret Service access. Never give QA the app bus, host shell, profile, key or the ordinary installation broker socket. Pin the entry and its app modules alongside the wrapper and stage. Shut the broker down after the session. Socket possession alone cannot authorize provider traffic. Do not start it for live use without separate authorization.

Keep broker stdin and stderr private to the trusted operator, separate from the stage. For each `OpenAI ID send` challenge, independently review the exact synthetic preview body, destination and model. Compute SHA-256 over the exact UTF-8 body without a trailing newline, never from a digest supplied by QA. Enter `approve ID send HEX` (lowercase hex) on host stdin. For `OpenAI ID catalog`, only `approve ID catalog` allows the fixed model listing. Any other line cancels. Concurrent requests, stale IDs, changed bytes and missing input fail closed. Disconnect discards pending approval. Never automate approval from sandbox output.

Supply that private socket as argument four and `--slot` as argument five of `build/qa-openai-launch.sh`. This replaces the gateway, not an additional route: the disposable namespace drops all IP output. Only the trusted broker looks up the fixed OpenAI item. QA gets a session handle, not the credential. Catalog and completion recheck the binding and use the app transport with one fixed public address, verified OpenAI TLS and no DNS. Storage changes and other providers are refused. Exercise only with synthetic fixtures (`node --test test/ai-install-broker.pretest.js test/ai-transport.pretest.js`) until independently cleared.

## Separate gateway mode (no access to the existing slot)

The wrapper starts a disposable display, session bus and profile. The launcher, broker and relay inherit an outer, loopback-only network namespace with deny-by-default IPv4/IPv6. Its two synthetic addresses reach only the private Unix gateway socket; it has no DNS, physical link, or host Local relay. The gateway terminates QA TLS and opens a separate verified TLS connection with fixed OpenAI SNI, HTTP Host, port and API routes. It never forwards redirects or logs headers/bodies; it necessarily handles the QA bearer in memory. Cyber must review that trust boundary before use.

After separate hosted clearance, the operator supplies a fresh QA-only TLS identity for `api.openai.com`, one freshly reviewed public OpenAI API IP, and an owner-only runtime directory. Do not use a host CA private key, install the QA identity into system trust, or give it to the app. Execute these together from the reviewed checkout in separate terminals:

```sh
env -i PATH=/usr/bin /usr/bin/node --use-system-ca build/qa-openai-gateway.js "$socket" "$cert" "$key" "$openai_ip"
bash build/qa-openai-launch.sh "$stage" "$source_sha" "$review_manifest_sha" "$socket" "$cert"
```

The gateway is the only host-side network process and has no runtime DNS. Do not substitute a generic TLS/CONNECT proxy or a socket from a different process. Stop both processes after QA; the disposable launch profile is not reused. Until hosted clearance and credential provisioning are separately verified, test only in an outer no-network lab with a synthetic upstream. `node --test test/qa-openai-gateway.pretest.js` exercises the two TLS legs and rejection of non-allowlisted requests without provider traffic.
