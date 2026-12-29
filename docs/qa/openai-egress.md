# OpenAI-only QA launch (Linux)

Offline by default: this does not authorize hosted requests, install anything, or enable the Assistant. Use only a reviewed staging manifest and synthetic data. Do not use the launcher directly on the host.

The wrapper starts a disposable display, session bus and profile. The launcher, broker and relay inherit an outer, loopback-only network namespace with deny-by-default IPv4/IPv6. Its two synthetic addresses reach only the private Unix gateway socket; it has no DNS, physical link, or host Local relay. The gateway terminates QA TLS and opens a separate verified TLS connection with fixed OpenAI SNI, HTTP Host, port and API routes. It never forwards redirects or logs headers/bodies; it necessarily handles the QA bearer in memory. Cyber must review that trust boundary before use.

After separate hosted clearance, the operator supplies a fresh QA-only TLS identity for `api.openai.com`, one freshly reviewed public OpenAI API IP, and an owner-only runtime directory. Do not use a host CA private key, install the QA identity into system trust, or give it to the app. Execute these together from the reviewed checkout in separate terminals:

```sh
env -i PATH=/usr/bin /usr/bin/node --use-system-ca build/qa-openai-gateway.js "$socket" "$cert" "$key" "$openai_ip"
bash build/qa-openai-launch.sh "$stage" "$source_sha" "$review_manifest_sha" "$socket" "$cert"
```

The gateway is the only host-side network process and has no runtime DNS. Do not substitute a generic TLS/CONNECT proxy or a socket from a different process. Stop both processes after QA; the disposable launch profile is not reused. Until hosted clearance and credential provisioning are separately verified, test only in an outer no-network lab with a synthetic upstream. `node --test test/qa-openai-gateway.pretest.js` exercises the two TLS legs and rejection of non-allowlisted requests without provider traffic.
