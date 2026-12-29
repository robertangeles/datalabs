# App-only OpenAI launch (Linux source stage)

Offline, private, no install or hosted clearance. In a fresh single-ID user/network namespace without default routes, run `build/app-openai-launch.sh STAGE SOURCE_SHA MANIFEST_SHA REVIEWED_IP` directly. The operator supplies an independently reviewed numeric pin (address syntax does not prove ownership) and independently verifies and seals the stage before launch. Destroy the disposable namespace afterward; the filter is deliberately not removed.

Stage the exact source with locked Electron/dependencies under `STAGE/app`, with the full revision in `STAGE/SOURCE-SHA`. Generate `STAGE/payload.manifest` with `python3 -I build/app-openai-manifest.py STAGE`; `MANIFEST_SHA` is its SHA-256. Only use a trusted launcher checkout and an immutable stage.

**Builder contract:** the trusted Electron main process receives `ARCHOS_OPENAI_RELAY_PIN` and the private Unix byte socket `/run/out/egress.sock`. Keep TLS end to end: verify `api.openai.com` (SNI and certificate), use only the fixed OpenAI endpoint, and never resolve DNS, follow redirects, or fall back to direct transport. Missing or failed relay means no send. The pin and socket are routing, not authorization: the app still owns the saved binding, native consent and exact single-use approval. Do not pass the socket or credential to QA, a renderer API, or another launcher. No credential lookup, provider operation or host bus is supplied here.

Offline replay: `timeout 60 bash test/app-openai-launch.sh STAGE SOURCE_SHA MANIFEST_SHA`. It maps real Electron, inspects the private launch, and tests both families against a synthetic TLS peer. It does not exercise Builder's future operation or saved binding.
