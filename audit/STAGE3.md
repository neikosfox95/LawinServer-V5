# Stage 3 · CloudDir delivery validation

**Decision — enable the adapter only with explicit operator configuration. Keep live Epic delivery disabled pending provider validation.**

The [Stage 2 baseline](https://github.com/neikosfox95/LawinServer-V5/tree/db70c68a22642c1ace64c6cb4cb1fc16ce04bf90) had a loopback download helper and no content route. The [adapter](content.js) now connects it to the authenticated [server](server.js). The fixture provider is an independent local HTTPS listener. No Epic content or credentials are used.

## Reproduce the run

Run inside `audit/` on Linux with Node 24, npm and the OpenSSL CLI on PATH. The recorded run used Node 24.24.0, npm 11.21.3 and OpenSSL 3.5.10. Use a clean shell with no V5 settings.

```sh
npm ci --ignore-scripts --no-audit
node --test --test-reporter=tap content.test.js
node --test --test-reporter=tap > ../stage3-local.tap
```

Compare totals with the [committed TAP report](stage3.tap). The [fixture suite](content.test.js) generates a temporary certificate, a small JSON manifest pointing at a deterministic 2 MiB binary chunk, and separate limit-test files. It starts both services on ephemeral loopback ports and removes temporary material afterward. Timings and certificate keys vary.

| Group | Passing | Verified |
| --- | ---: | --- |
| Previous stages | 45 | Original policies, HTTP integration and startup |
| Catalog and authorization | 2 | Invalid entries rejected and no upstream call on access or lookup failure |
| Manifest and chunk | 18 | Valid HTTPS, 503, redirect, digest error, oversized, truncated and encoded responses, TLS trust failure, timeout and invalid fallback files |
| Session lifecycle | 1 | Deletion while waiting for the provider prevents delivery |
| Size boundaries | 1 | Exactly 4 MiB and 16 MiB accepted from disk. The catalog tests reject one byte over each ceiling. |
| CLI | 2 | Configured startup with trusted test HTTPS and rejection of incomplete settings |
| **Total** | **69** | **0 failed, 0 skipped** |

## Configuration and request contract

All three content settings must be supplied together. Omit all three to leave the route disabled. The existing V5_TOKEN is still required. Only use an origin you have permission to access.

| Setting | Meaning |
| --- | --- |
| V5_ORIGIN | A single operator-approved, canonical HTTPS origin including port if needed, without credentials, path, trailing slash or query. The operator is responsible for approving the host. |
| V5_CATALOG | Path to a trusted JSON array of entries. Load this from operator-controlled storage, independently of the downloaded bytes. |
| V5_ASSET_ROOT | Trusted directory holding regular files named by lowercase SHA-256 digest. Keep this directory and its parents protected from untrusted writes. |

Each entry has six required fields. The following example describes the three bytes `abc` without a newline, for illustrating the schema only.

```json
[
  {
    "build": "12.20",
    "kind": "chunk",
    "id": "sample",
    "path": "/assets/sample.chunk",
    "size": 3,
    "sha256": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  }
]
```

Use the [Stage 2 session walkthrough](STAGE2.md) after exporting the settings and restarting the server. Before deleting the session, request the configured asset.

```sh
curl --fail --show-error -H "$auth" "$session/CloudDir/chunk/sample" -o sample.chunk
```

The route is `GET /sessions/:id/CloudDir/:kind/:asset`. The server selects the catalog entry by the stored build, kind (manifest or chunk) and opaque ID. IDs accept 1–128 ASCII letters, digits, underscores or hyphens. Paths consist of slash-separated names and optional filename extensions. No client URL, local filename or authentication header is forwarded.

- **200** returns verified binary bytes and X-Content-Source set to remote or local.
- **401 / 404** indicate missing authorization or an unavailable session or catalog entry.
- **502** means neither source supplied verified bytes. Filesystem paths and provider errors stay private.

## Decisions and limits

- **Remote transport.** Axios requests identity encoding, follows no redirects and uses a five-second deadline. Require status 200, exact byte count and matching SHA-256. The catalog size is also the response cap. Do not retry a failed upstream during the same request.
- **Fallback.** The previous helper allocated the entire fallback before checking its length. It now opens without following the final symlink, verifies the file type and size, bounds reads to that size and checks the digest. Local fallback requires platform support for O_NOFOLLOW.
- **Limits.** The 4 MiB manifest and 16 MiB chunk ceilings are provisional per-object budgets. They are not measured Epic limits. Bytes are buffered per request. Aggregate memory under concurrency still needs Stage 4 testing.
- **Regression review.** All 45 existing cases passed. New checks cover the unbounded local read risk, origin and path selection, untrusted certificates, redirects and session teardown during retrieval. No live provider regression is established.
- **Before live use.** Confirm authorized origins and paths, an independent source of trusted digests, real asset formats and size distribution, latency budgets and provider failure behavior. Repeat the comparisons with authorized representative assets and record the source revision. The synthetic manifest validates byte delivery only. It does not establish game-format compatibility.
