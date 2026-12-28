# LawinServer V5

**A test-driven modernization of the LawinServer Fortnite backend.**

V5 starts with a compatibility question. If two matchmaking sessions use different game builds at the same time, can each keep the right build and receive the right profile updates? The project also explores how to accept larger requests on selected routes and keep game content available when a download fails.

**Stage 1 · Standalone prototypes** — [29 of 29 tests passed](audit/results.tap) · [Implementation decisions](audit/DECISIONS.md) · [Development roadmap](#development-roadmap)

> [!IMPORTANT]
> This repository currently contains runnable tests and candidate implementations. There is no game server to start yet. The results cover local fixtures only. Live Epic downloads, end-to-end client compatibility and production readiness remain unverified.

## Features and design decisions

| Area | Behavior in the prototype | Why it matters |
| --- | --- | --- |
| Matchmaking | Store the build once per session ID. Check ownership on lookup and close. Reject duplicate IDs. | Opening a second session cannot overwrite the first session’s build, even for the same player. |
| Profile updates | Compare the client revision with `rvn` before build `12.20` and `commandRevision` from `12.20` onward. | A match allows an incremental update. A missing, invalid or mismatched revision calls for a full profile. |
| Request handling | Use Express 4.22.3 to allow up to 5 MiB of JSON on the bulk test route. Keep the regular route at 100 KiB. | Large requests can be handled selectively without increasing the limit for every endpoint. |
| Download transport | Pin Axios 1.22.0, enforce a deadline and response size limit, and disable redirects. | A slow, oversized or redirected response triggers the fallback path. |
| CloudDir content | Try the remote manifest or chunk first. Check its size and SHA-256 digest against trusted fixture data. Apply the same checks to the local copy. | A valid local file can cover a remote outage. If neither source is valid, the request fails. |

### Why the build boundary matters

Consider a profile with `rvn = 7` and `commandRevision = 9`. The same client revision can lead to a different response depending on the session’s build.

| Session build | Field compared | Client sends 7 | Client sends 9 |
| --- | --- | --- | --- |
| `12.19` | `rvn` | Delta | Full profile |
| `12.20` | `commandRevision` | Full profile | Delta |

The prototype accepts build strings such as `"12.20"`. A number such as `12.2` loses the original formatting and is rejected. The tests exercise the response decision only. Generating and validating actual profile payloads is part of server integration.

## Run the tests

Use Git, Node.js 24 and npm. The recorded run used Node.js 24.24.0. Installation needs access to the npm registry. The tests use a temporary directory and an HTTP server on `127.0.0.1` with an automatically assigned port. No Epic account or credentials are required.

```sh
git clone https://github.com/neikosfox95/LawinServer-V5.git
cd LawinServer-V5/audit
npm ci --ignore-scripts --no-audit
npm test
```

Expect **29 passing tests and zero failures** on the Stage 1 baseline. To save a new TAP report for comparison, run the following from `audit/`. This leaves the committed report intact.

```sh
node --test --test-reporter=tap > ../v5-local.tap
```

### What the suite verifies

| Test group | Cases | Coverage |
| --- | ---: | --- |
| Session isolation | 3 | Shared-state failure example, 100 interleaved session reads, ownership, duplicate IDs and cleanup |
| Profile revisions | 5 | Builds `12.19`, `12.20`, `12.21` and `13.00`, plus ambiguous numeric input |
| JSON request limits | 5 | One byte below, at and above 5 MiB, a regular request above 100 KiB, and malformed JSON |
| CloudDir manifests | 8 | Remote success, HTTP 503, timeout, redirect, digest mismatch, oversized response, missing fallback and corrupt fallback |
| CloudDir chunks | 8 | The same eight scenarios applied independently to chunk data |

The shared-state test deliberately reproduces a failure in a simplified model. It passes when the second build overwrites the first. The separate session test checks that the proposed design prevents that failure. These results do not establish that a particular upstream release has the defect.

## Development roadmap

The following milestones describe the proposed path from standalone tests to a release candidate. Each milestone has a concrete completion criterion.

| Milestone | Status | Completion criterion |
| --- | --- | --- |
| 1. Establish the baseline | Complete | Publish the prototypes, locked dependencies, regression cases, recorded results and decisions for all five workstreams. |
| 2. Integrate the server | Next | Record the server source revision. Connect session creation and teardown, normalize build headers, and test profile responses and parser order through real routes. |
| 3. Validate content delivery | Planned | Verify authorized HTTPS origins, trusted paths and digests, realistic asset limits and bounded local reads. Exercise remote and fallback paths with representative assets. |
| 4. Test concurrent operation | Planned | Add session expiry and atomic shared storage for multiple workers. Verify session isolation across workers, disconnects and retries. |
| 5. Review a release candidate | Planned | Repeat the suite in CI against a pinned commit, compare results with the baseline, document regressions and record an acceptance decision for each workstream. |

## Repository guide

- [Candidate implementations](audit/policies.js) — session storage, revision selection, JSON parsing and asset retrieval.
- [Regression suite](audit/audit.test.js) — executable examples, HTTP fixtures and assertions.
- [Review notes](audit/DECISIONS.md) — evidence, risks and conditions for adoption.
- [Recorded TAP output](audit/results.tap) — individual test results from the clean run.
- [Dependency lockfile](audit/package-lock.json) and [advisory snapshot](audit/advisory.json) — installed versions and the findings at review time. Run `npm audit` in `audit/` for a current check.

## Reporting a regression

Include the commit SHA, Node.js version, affected build, reproduction steps, expected behavior and actual result. For a compatibility issue, include the smallest sanitized fixture that demonstrates it. Remove account identifiers, tokens and private URLs before posting logs.
