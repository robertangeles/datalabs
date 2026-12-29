# OpenAI-only QA launch (Linux)

Offline only until separately cleared. This does not authorize hosted traffic, access to a real binding, installation or activation. Rehearse only in a disconnected lab with a disposable app session, synthetic Secret Service item and mock TLS. Never forward a desktop bus to QA.

The only accepted interface is `bash build/qa-openai-launch.sh STAGE SOURCE_SHA REVIEW_MANIFEST_SHA REVIEWED_IP --slot`. Review the launcher and include the app's `build/qa-openai-{owner,slot,gateway}.js` and broker modules in the pinned payload. Neither an existing broker socket nor a gateway certificate is accepted. Use a dedicated trusted operator terminal. Never derive approval from QA output.

1. Independently verify the stage digest and the single IPv4 or IPv6 pin. Public address validation alone cannot establish ownership. For `OpenAI ID bind IP REVIEW_SHA`, only `approve ID bind IP REVIEW_SHA` permits this session's fixed OpenAI lookup. Otherwise cancel. This grants no send permission.
2. For `OpenAI ID catalog`, only `approve ID catalog` permits the fixed listing. For `OpenAI ID send`, independently inspect the exact preview, destination and model. Enter `approve ID send HEX` with lowercase SHA-256 of the exact UTF-8 body without a trailing newline. Any other line cancels. Stale, changed or disconnected requests require fresh approval.

The app owner and its protected slot run in an empty network namespace. Only the app owner uses its existing Secret Service connection. The private inherited channel accepts one fixed lookup; the protected child rechecks the binding and keeps the value out of QA. The child has no bus or profile. Its HTTPS transport uses a private Unix byte relay fixed to the approved numeric address on 443; TLS still verifies `api.openai.com` in the child. The relay has no app bus or key. The separate disposable QA namespace drops all IP output and sees only the opaque broker socket, not the relay or operator input.
