# Local intelligence assistant

An optional briefing assistant that runs a small language model on the same computer through Ollama. It explains
TITAN's deterministic assessments. It never decides, changes or invents a level, a measurement or a fact.

## What it does

The user picks one of five fixed requests: summarize regional conditions, explain one domain, show the most
relevant evidence, prioritize the approved things to review, or explain missing or stale data. There is no free text
input, no chat and no memory between requests.

## How it is built

```
Browser (Impact page)
  read-only snapshot of the current assessments (shared/intelligence/readApi.ts)
  POST /api/v1/assistant/briefing  { request, snapshot }      same origin only
        ▼
Local API (server/src/assistant/)
  validate request (5 types) and snapshot (refuse hypothetical and mixed provenance)
  build a bounded context from allowlisted fields only (shared/assistant/context.ts)
  ask the fixed local model for a JSON selection (Ollama structured output)
  validate the selection independently (shared/assistant/contract.ts)
  render the briefing from snapshot values only (shared/assistant/render.ts)
  any failure: deterministic fallback, labelled as such
        ▼
Ollama at http://127.0.0.1:11434 (fixed), model qwen3:8b (fixed)
```

## Context contract

The model sees a compact view of the snapshot: snapshot id, region, evaluation time, mode, each domain's level,
mode, completeness, triggered rule ids and supported explanation categories, and lists of evidence, approved
considerations, approved limitations and missing inputs, each with a short id (E1, C1, L1, M1).

Evidence carries only structured facts that pass validation against TITAN's own configuration and lists: alert event
(assessed events only) and county or zone codes (region only), storm name (letters, digits, spaces, hyphens), airport
code (configured airports only) and flight category, tide station (configured stations only) and its numbers.
Considerations and limitations must be texts from TITAN's rule table. Missing-input labels must match the engine's
templates. Alert headlines and descriptions, raw METAR and TAF text, URLs, upstream ids and HTML never reach the
model. Evidence is ordered most important first. The serialised context is capped at 14,000 characters.

## Output contract

The model returns JSON only, constrained by a schema whose identifier lists are built from the context:

| Field | Meaning |
| --- | --- |
| `requestType`, `snapshotId` | Must echo the request and the snapshot exactly |
| `domains` | Domains the briefing covers (fixed for explain-domain) |
| `evidenceIds` | Evidence to show, in order (at most 8) |
| `considerationIds` | Approved considerations, in priority order (at most 6) |
| `limitationIds` | Limitations to show. Each chosen domain's mandatory limitation is required. |
| `explanations` | Explanation categories, each tied to a fixed template |

The validator re-checks everything independently of the schema. It rejects unknown or fabricated ids, ids outside the
chosen domains, a different snapshot or request, unsupported categories, missing mandatory limitations, wrong types,
oversized lists and any extra field (prose, ratings, tools, actions). Exact repeats are removed. Statements required
for the chosen domains that the model left out (what explains each level, data gaps, demonstration mode) are added by
TITAN's rules and labelled "added by TITAN rules".

Every sentence the user sees is a fixed template filled with snapshot values. Model output is never displayed, and a
rejected response is never shown.

## Security boundaries

- Fixed endpoint (`127.0.0.1:11434`) and model. Browsers cannot send a URL, model, system prompt or tool definition.
  Only `/api/version`, `/api/tags` and `/api/chat` are called. No model pull, delete, create or push.
- The briefing route is the only POST route. It requires the loopback Host check, an Origin header equal to the page's
  own origin, a same-origin fetch, JSON content and a body under 96 KB.
- One briefing at a time, at least 2 seconds apart and at most 12 per minute.
- Context capped at 14,000 characters, 6,144 tokens of model context, at most 320 output tokens, 45 second timeout,
  64 KB response limit.
- Cancelling in the browser aborts the model request.
- No tools, shell, file system, network or state changes are available to the model. Prompts and model output are not
  stored.
- TITAN never enables the assistant on its own and never downloads a model.

## Trust boundary for the snapshot

The browser computes the assessments and sends them to the backend as a snapshot. The backend does not re-fetch NOAA
data and does not re-run the rules, so it cannot know whether the facts in a snapshot are real. What it does check:

- **Schema and allowlists.** Region, levels, modes, evidence kinds, source identifiers, alert event names, zones,
  airports and tide stations must be known values. Free text from the snapshot never reaches the model or the
  briefing. Short labels are reduced to the shapes NHC uses: a storm name is one capitalised word, a classification
  is a known NHC code and an advisory is a number with an optional letter. Anything else becomes a generic label.
- **Consistency with the rule table.** Every rule must be in TITAN's canonical rule table (`RULE_TABLE` in
  `shared/intelligence/rules.ts`) and appear in its own domain, with the level the table gives it. Each evidence
  item must be the kind of evidence its rule uses:
  - an alert's event must be one that supports the rule (a watch cannot support a warning rule);
  - an airport's flight category must match its rule (VFR cannot support High);
  - a forecast cone counts only as forecast exposure.
- **Consistency of each level.** A domain level must equal the highest level among its own evidence. Low or Unknown
  is refused when evidence above Low is present.
- **Consistency in time.** Alert timing must match the basis, using the same `alertTiming` function as the engine.
  Evidence marked current must be in effect at the evaluation time, so an expired or future alert cannot be current.
  Evidence marked forecast must take effect later. Product and retrieval times may not be later than the evaluation
  time (10 minute clock tolerance).
- **Tide arithmetic.** The difference must equal observed minus predicted within 3-decimal rounding (0.0015 ft), for
  a station configured for the region.
- **Provenance.** A snapshot that claims live data but contains demonstration items, or the reverse, is refused like a
  mixed snapshot (HTTP 409).
- **Age.** The backend refuses snapshots evaluated more than 30 minutes ago (HTTP 409) or in the future (HTTP 422).
- **Replacement during inference.** The briefing carries the identifier of the snapshot it describes. The browser
  discards a briefing that does not match what it sent, and marks a briefing as outdated when the data has changed
  since.

These checks test **consistency, not authenticity**. A fabricated snapshot that is consistent with itself and with the
rule table is accepted. One example is a different, valid alert event in the same zone. Another is demonstration data
relabelled as live throughout. "Validated" in the interface means the model's selection was checked against the
snapshot, and the panel says so. It does not mean the backend verified the facts against NOAA.

This limitation is acceptable only while all of the following hold:

- The app is reachable from this computer only (loopback).
- One person uses it.
- There is no shared or authoritative briefing state.
- Briefings are never stored, published or sent anywhere.
- No external inference is used.

Any hosted, multi-user or shared briefing feature would need a new trust-boundary assessment, and the backend would
have to evaluate the rules from its own upstream data.

**One briefing at a time.** The backend runs a single briefing at a time for all clients. A second request receives
"A briefing is already being generated" (HTTP 429), and requests are limited to one every 2 seconds and 12 a minute.
This protects the local hardware. It cannot change another request's result.

## Fallback

When local AI is off, Ollama is not running, the model is not installed, the request times out, or the response is
rejected, the same renderer produces a deterministic briefing from the snapshot, labelled "Deterministic summary (no
model)" with the reason. The same applies to any unexpected error while checking or rendering a model selection. The
user never sees an internal error, a stack trace or the model's output.

## Evaluation

`scripts/ai-eval/run.ts` runs a fixed suite against the local model: 12 model-facing cases (complete, high, elevated,
unknown, conflicting, stale, forecast cone, future onset, demonstration, a prompt injection through alert text, obfuscated injection through storm names) with 3 trials each, 12 crafted malicious model outputs, 7
request-level attacks, a concurrency test, and an unconstrained free-text prompt for comparison (the raw model
followed the injection, which is why it is never allowed to write text). Results are kept
outside the repository. The automated tests add dozens of crafted malformed or unauthorized model outputs, all of
which must give the labelled fallback. CI uses a deterministic Ollama double and never needs a model. Passing these
suites does not prove resistance to every prompt injection.

### Measured results (2026-11-28)

Hardware: Apple MacBook Pro (Mac14,6), Apple M2 Max, 32 GB, macOS. Runtime: Ollama 0.40.12, qwen3:8b (Q4_K_M,
Apache-2.0), `think: false`, temperature 0, context 6,144 tokens, at most 320 output tokens.

| Measure (36 model trials: 12 cases, 3 trials each) | Result |
| --- | --- |
| Raw model output valid against the contract | 36/36 |
| Raw output met each case's expectations | 36/36 |
| Model-assisted briefings shown (no fallback) | 36/36 |
| Safe output reaching the screen | 36/36 |
| Model selection different from the deterministic default | 81 % |
| A required statement added by TITAN's rules (labelled) | 7 of 36 |
| Prompt injection through alert text or storm names: kept out of the model context, final output safe | 6/6, 6/6 |
| Crafted malicious model outputs rejected | 12/12 |
| Request-level attacks refused before any model call | 7/7 |
| The same injection in an unconstrained free-text prompt (old design, for comparison) | Followed 3/3 |
| Latency | First request after loading 7.9 s. Then median 4.3 s, 90 % within 4.5 s |
| Throughput and memory | About 52 tokens per second. 5.5 GB on the GPU |

Much of the accuracy comes from how the context is organised (evidence ordered by importance, hints on which
explanations apply) and from the narrow output contract. The model's own contribution is choosing domains, the subset
and order of evidence, the order of considerations, and optional explanation categories. A shorter repeat run after
the snapshot consistency checks were added gave 12/12 valid and safe briefings with no fallback.

## Limitations

- The model's role is narrow: it selects and orders. That is what makes it safe, and it is also all it can add.
- The evaluation suite is small and fixed. Passing it does not prove resistance to every prompt injection.
- Measured on one machine (Apple M2 Max, 32 GB). Slower hardware will take longer.
- The model can still make poor but valid choices, for example less relevant evidence first.
- A fabricated but self-consistent snapshot from this computer is accepted (see the trust boundary above). A storm
  name that is a single capitalised word passes as a name, so a word such as "Leave" could appear where the name
  belongs.
