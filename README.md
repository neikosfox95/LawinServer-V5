# LawinServer-V5

Stage 1 contains standalone policy candidates and regression fixtures. Server integration is pending. See [review decisions](audit/DECISIONS.md) and [test results](audit/results.tap).

Run with Node 24 from the repository root.

```sh
cd audit
npm ci --ignore-scripts --no-audit
npm test
```
