# V5 standalone review • December 28, 2026

Run inside audit with Node 24.24.0 and npm. Installation and advisory lookup need registry access. HTTP tests use loopback only.

```sh
npm ci --ignore-scripts --no-audit
node --test --test-reporter=tap
npm audit --json
```

29 passed twice including a clean install. See results.tap for the clean run and advisory.json for the registry snapshot (zero reported issues, subject to change). No repository revision was available. These are candidate policies and regression tests. No production regression or compatibility is confirmed.

| Workstream | Evidence and regression risks | V5 decision |
|---|---|---|
| Matchmaking | Shared-slot control overwrites A when B starts. Session map retained builds across 100 interleaved reads. Duplicate, wrong owner and closed sessions rejected. | Adopt per-session immutable build with authenticated ownership and teardown. Add expiry and atomic shared storage before multi-worker use. |
| Express 4.22.3 | Bulk JSON accepted 5,242,879 and 5,242,880 bytes. One extra byte returned 413. Malformed JSON returned 400. A global increase would also enlarge ordinary requests. | Restrict 5 MiB to approved bulk JSON routes. Keep ordinary JSON at 100 KiB. Register bulk parser before ordinary parser and verify middleware order in V5. |
| Axios 1.22.0 | Loopback downloads succeeded. Redirects, timeout, oversize and HTTP failures triggered fallback. | Pin for adapter testing. Defer live use until authorized Epic HTTPS origins, size limits and deadlines are verified. |
| CloudDir | Both manifests and chunks preferred valid remote data. Invalid remote bytes fell back. Missing or corrupt fallback failed. | Require trusted catalog paths and digests for both sources. Bound local reads before production. Validate real asset sizes and digest availability before enabling. |
| Profiles | With rvn 7 and commandRevision 9, using the wrong field reverses delta eligibility. Covered 12.19, 12.20, 12.21 and 13.00. Numeric builds rejected. | Compare rvn before 12.20 and commandRevision from 12.20 onward. Return full on mismatch. Normalize actual build headers to major.xx before comparison. |

Next run these cases through the repository's real session lifecycle, route stack, download adapter and profile responses at a recorded commit. Compare against baseline before accepting any workstream.
