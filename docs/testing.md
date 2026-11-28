# Testing and reproducibility

Everything below runs from a fresh clone with no account, key, environment file or local model.

```bash
npm ci --ignore-scripts   # lockfile install, no package lifecycle scripts needed
npm run typecheck         # app and server (the server is checked as Node runs it, type stripping only)
npm test                  # unit, integration and server tests
npm run build
npm run e2e               # headless Chrome, recorded upstreams, external hosts blocked
npm audit --omit=dev      # run-time dependencies
```

## Automated tests (`npm test`)

| Kind | What it covers |
| --- | --- |
| Shared and server unit tests | Source normalisers with recorded NOAA responses, malformed input, geographic filtering, units, the rules engine, scenarios, the assistant's context, validator and renderer |
| Server integration | Routing, Host and Origin checks, upstream allowlist, size and timeout limits, caching, archive limits, static files, compression |
| App integration | App adapters against the real API handler with recorded upstreams, scheduler and store behaviour, demonstration isolation |
| Regression | Misleading behaviours removed from an earlier prototype, asynchronous races, data-state reconciliation |
| Assistant enforcement | Dozens of crafted malformed or unauthorized model outputs, snapshot contradictions, label shapes, timeouts, cancellation and concurrency, all through deterministic model doubles |
| Property test | 560 combinations of genuine engine snapshots must all pass the snapshot consistency checks |

**No network, no model.** A socket-level guard (`test/networkGuard.ts`) refuses every connection to the Ollama port and
to any non-loopback host during the tests, before any DNS lookup. Its own tests show that a real request to a running
Ollama is refused. The guard is a test aid, not a security sandbox. It covers Node's `net`, `http`, `https`, `tls` and
`fetch` connections, but not child processes or native code, and no test uses either.

## Browser checks (`npm run e2e`)

`scripts/e2e/browser-check.mjs` builds nothing. Run `npm run build` first. It serves the built app with the local API
and drives headless Chrome through the DevTools protocol:

- every route, data states, demonstration mode, offline behaviour and all sources failing;
- What if scenarios, and the assistant with a deterministic model double, including cancellation;
- keyboard workflows with real key presses;
- no horizontal overflow at 320, 390, 768, 1024 and 1440 px, and no overlap of map controls;
- axe-core (WCAG 2.2 A and AA rules plus best practices), failing on any critical or serious finding.

`CHROME_PATH` can point to Chrome or Chromium. `TITAN_E2E_OUT` receives screenshots and a JSON report.

On macOS, `TITAN_E2E_SERVER_SANDBOX` can name a `sandbox-exec` profile for the app server. A profile denying
`network-outbound (remote ip "*:11434")` shows the checks pass with Ollama unreachable at the operating-system level.

## Live checks

`npm run e2e -- --live` runs the same checks against the real public sources and, if it is running, the local Ollama
model. Run it occasionally and separately: it depends on public services and should not be used in loops.

## Local model evaluation

`scripts/ai-eval/run.ts` runs the fixed evaluation against a local model and writes raw results to a folder outside
the repository (`--out`). It is never part of CI. Results are summarised in [assistant.md](assistant.md#measured-results-2026-11-28).

## Continuous integration

`.github/workflows/ci.yml` runs install, type check, tests, build, browser checks and the run-time audit on a hosted
Ubuntu runner, with a read-only token and actions pinned to full commit SHAs. It needs no secrets, model or private
service.
