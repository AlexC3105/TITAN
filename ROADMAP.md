# TITAN roadmap

This file separates what exists from what might come later. Anything not under **Implemented** is not built.

## Implemented

- Local backend (`server/`) that runs from a fresh clone with no account, key or configuration. Fixed routes, region
  allowlist, upstream host allowlist, timeouts, size limits, caching, stale-copy fallback and rate-limit cooldown.
- Public keyless feeds:
  - NWS observation, forecast and region-scoped alerts;
  - NHC storms with the official forecast track and cone;
  - AWC airport weather (METAR, TAF text);
  - NOAA CO-OPS water levels against predicted tide;
  - NOAA MRMS radar.
- Explicit data states (live, forecast, cached, stale, unavailable, historical) and separate feed health, summarised
  in the header.
- Keyless basemaps: OpenFreeMap (interactive, MapLibre) and USGS The National Map (compatibility, no WebGL), with a
  keyboard-accessible list of plotted items.
- Demonstration mode with recorded past products, labelled and never persisted.
- Installable PWA shell that works offline and says so.
- Deterministic operational exposure engine (rule set TITAN-OI 1.1.0) for regional weather, coastal and aviation
  weather, with evidence, completeness and What if scenarios kept apart from live data.
- Optional local briefing assistant (Ollama, qwen3:8b):
  - fixed requests and allowlisted context;
  - schema-constrained selections, validated independently;
  - deterministic rendering and a labelled fallback;
  - evaluated against a fixed adversarial suite.
- Tests: unit, integration through the real local API with recorded upstreams, regression and property tests, and a
  headless browser check with keyboard workflows and accessibility scanning.

## Possible next steps (not committed)

- Screen reader testing (VoiceOver, NVDA).
- Removing duplicate limitation lines when two domains share the same wording in a briefing.
- An alert detail view.
- Additional regions.
- Historical replay of past NHC advisories.
- Server-side assessment, if a shared or hosted version were ever considered (it would need a new security review).
