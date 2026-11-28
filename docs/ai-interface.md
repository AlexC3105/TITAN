# Read-only intelligence interface

Defined in `shared/intelligence/readApi.ts`. It fixes what the local assistant ([assistant.md](assistant.md)) is allowed
to see. The assistant builds its context only from this snapshot.

## Principles

- **The engine stays authoritative.** The assistant reads results of the deterministic rules. It never computes,
  changes or overrides a level.
- **Read only.** The interface has four read functions and nothing else. No fetching, no tools, no writes.
- **Frozen copies.** Every result is a deep-frozen copy. Changing it throws, and the app's own results are unaffected.
- **No hypothetical mixing.** `toSnapshot` refuses hypothetical scenario results, so a What if result can never be
  presented as current conditions.
- **Demonstration is visible.** The snapshot carries `mode`, which is `demonstration` when the app shows recorded
  samples. An assistant must say so.
- **No mixed provenance.** The snapshot carries `provenance` (live, demonstration, empty or mixed). A mixed snapshot
  only occurs during a mode transition and must not be interpreted.

## Operations

| Operation | Returns |
| --- | --- |
| `getSnapshot()` | `IntelligenceSnapshot`: region, evaluation time, rule-set version, mode, and a brief for each domain |
| `getAssessment(domain)` | `AssessmentBrief` for `weather`, `coastal` or `aviation` |
| `getEvidence(domain)` | The evidence records behind that domain's level |
| `getMissingInputs()` | Every missing, stale or invalid input across domains |

An `AssessmentBrief` holds the level, mode, rationale, triggered rule ids, evidence (source, product time, retrieval
time, provenance), context, completeness, missing inputs, limitations, operational considerations and, for aviation,
per-airport levels.

In the app, `intelligenceReadApi()` in `src/services/intelligence.ts` returns an instance over the current feed state.

## Not provided (by design)

Chat, model access, network access, model management, shell or file access, tool execution, scenario execution and
any write to application state.
