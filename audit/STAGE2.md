# Stage 2 · HTTP integration

The [V5 source baseline](https://github.com/neikosfox95/LawinServer-V5/tree/e79eb91b44bdcdb74a55f0a7e703efbc172ac2dd) contained policies and tests only. [server.js](server.js) is the first V5 server implementation. It reuses the session, revision and parsing policies directly. The route names, authentication mechanism and payloads below are local development contracts. No upstream game server or external identity service was imported.

## Local walkthrough

From this directory, run the following in Bash with Node 24, npm and curl installed. Keep the token local. If a server is already running, stop it before starting this example.

```sh
npm ci --ignore-scripts --no-audit
export V5_TOKEN="$(node -p 'crypto.randomUUID()')"
export PORT=3000
npm start
```

For requests in the same shell, run the server in the background instead of the foreground command above, or use a second terminal with the same token set. Wait for the listening message.

```sh
base=http://127.0.0.1:3000
auth="Authorization: Bearer $V5_TOKEN"
json='Content-Type: application/json'
curl -fsS "$base/health"
id=$(curl -fsS -H "$auth" -H 'X-Build: 12.20' -X POST "$base/sessions" |
  node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).id')
session="$base/sessions/$id"
curl -fsS -H "$auth" "$session"
curl -fsS -H "$auth" -H "$json" -d '{"revision":9}' "$session/profile"
curl -fsS -H "$auth" -H "$json" -d '{"revisions":[7,9]}' "$session/profile/bulk"
curl -fsS -H "$auth" -X DELETE "$session"
```

The single query returns `delta` with no changes. The batch returns `["full","delta"]` and one shared snapshot. Repeat with a new session on build `12.19` to reverse both decisions.

## HTTP contract

Only health is public. All other routes require a configured bearer token. The CLI maps one token to the local account. Embedders can pass trusted token-to-owner and owner-to-profile maps to `createApp`. Missing credentials return 401. Unknown, closed and other owners' sessions return 404.

| Method and route | Response |
| --- | --- |
| GET /health | 200 with service status |
| POST /sessions | 201 with a generated ID, normalized build and Location header. Supply X-Build or a User-Agent containing a Release-12.20 token. Missing, malformed or conflicting builds return 400. |
| GET /sessions/:id | 200 with the build captured at creation. Later headers cannot change the session. |
| POST /sessions/:id/profile | JSON object with optional revision. The 100 KiB parser runs before the query. A full update includes the snapshot. A matching revision returns an empty change list. |
| POST /sessions/:id/profile/bulk | JSON object with 1–100 revisions. Only this route permits 5 MiB. Ordered modes refer to one profile. |
| DELETE /sessions/:id | 204 and immediate removal from this process |

Malformed JSON returns 400, oversized JSON returns 413 and unsupported profile content types return 415. The service binds to loopback. Session state disappears on restart. No persistent accounts, profile writes, multi-worker coordination, expiry or live CloudDir requests are implemented.

## Verification and regression review

Run from this directory with Node 24.24.0 and npm 11.21.3 to reproduce the [recorded run](stage2.tap).

```sh
npm ci --ignore-scripts --no-audit
node --test --test-reporter=tap
```

| Scope | Result | Decision |
| --- | --- | --- |
| [Original baseline](results.tap) | 29/29 passed again | Keep all Stage 1 tests, including loopback Axios and CloudDir scenarios. |
| [HTTP integration](server.test.js) | 15/15 passed | Use owner-bound session IDs and session-scoped builds. Keep the 12.20 revision switch and separate route parsers. |
| [Process startup](smoke.test.js) | 1/1 passed | Keep local-only startup with an explicit token. |

The independent npm start check returned 200 for health, 201 for creation, 200 for a matching profile query and 204 for deletion. No baseline regressions were observed. The suite guards against a later request changing the build, a second session overwriting the first, and a regular parser rejecting a valid bulk request. These results apply only to the local API. Stage 3 must validate content sources and limits before enabling external downloads.
