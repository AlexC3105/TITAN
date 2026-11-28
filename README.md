# TITAN Ops Monitor

## Proprietary Software | Source Visible

**All rights reserved.**

This repository is provided solely for professional evaluation, technical review and portfolio demonstration.

Source visibility does not constitute an open-source license or grant general permission to reuse the software.

Copying, modification, redistribution, creation of derivative works, commercial use and deployment require prior written authorization from the copyright holder, except where permitted by applicable law, existing license rights or GitHub's Terms of Service.

Third-party components remain subject to their respective licenses.

See [LICENSE](LICENSE) for applicable terms.

[![CI](https://github.com/AlexC3105/TITAN/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/AlexC3105/TITAN/actions/workflows/ci.yml)

TITAN is a local-first operational intelligence and decision-support prototype for the Tampa Bay region of Florida
(Hillsborough, Pinellas, Pasco and Manatee counties). It brings together public NOAA data on weather, alerts, tropical
systems, airport conditions, coastal water levels and radar, shows the source and age of every item, and assesses
operational exposure with documented, deterministic rules.

> **Status:** prototype for demonstration and evaluation. It is not an emergency management system, it does not
> forecast events and it estimates no probabilities. Use official National Weather Service and National Hurricane
> Center products for decisions.

![TITAN dashboard with live public data](docs/screenshots/dashboard-desktop.png)

## The problem it addresses

People who plan field work, travel or coastal operations check several official sources that each update on their own
schedule. It is easy to act on a stale observation, mistake a forecast for current conditions, or overlook that a
feed has stopped updating. TITAN puts the official products side by side, labels each one as live, forecast, cached,
stale or unavailable, and turns them into a small set of explainable exposure levels. It always shows the evidence and
what is missing.

## What it does

- **Public data, clearly labelled.**
  - Sources: NWS observations, forecast and region-scoped alerts, NHC storms with the official track and cone, AWC
    airport weather, NOAA CO-OPS water levels against the predicted tide, and the MRMS radar mosaic.
  - Every panel states its data state, product time and retrieval time. A failed feed is reported as unavailable,
    and nothing is substituted.
- **Maps.**
  - An interactive MapLibre map over keyless OpenFreeMap tiles, plus a GPU-free compatibility map over USGS tiles.
  - A keyboard-accessible list of every plotted item, synchronised with the map.
- **Operational exposure.** Regional weather, coastal and aviation weather are each assessed as Unknown, Low, Elevated
  or High, with the rules that fired, the evidence behind them and the data completeness. Missing or stale data gives
  Unknown, never Low.
- **What if scenarios.** The same rules run on a copy of the current data with structured assumptions, shown next to
  the baseline.
- **Optional local AI briefing.** A local model (through Ollama) selects and orders validated evidence. TITAN writes
  every sentence itself.
- **Feed health and offline behaviour.** Feed health is computed locally from each feed's request history. Offline,
  the installable PWA shell still loads and every feed says Offline.

| Map with a recorded NHC forecast cone (demonstration mode) | Hypothetical scenario against the baseline |
| --- | --- |
| ![World View in demonstration mode](docs/screenshots/map-demonstration-desktop.png) | ![What if comparison](docs/screenshots/scenario-desktop.png) |
| **Operational exposure with evidence** | **Validated model-assisted briefing** |
| ![Exposure assessments](docs/screenshots/assessment-desktop.png) | ![Local AI briefing](docs/screenshots/briefing-desktop.png) |

More screenshots: [data sources and feed health](docs/screenshots/data-sources-desktop.png),
[mobile dashboard](docs/screenshots/dashboard-mobile.png), [mobile briefing](docs/screenshots/assistant-mobile.png).
All were captured from live public data on 2026-11-28, except the map, which uses the labelled demonstration mode.

## Architecture

```
Browser (React, TypeScript, PWA shell)
  feed scheduler ──► same-origin /api/v1/* ───────────────────────┐
  rules engine (shared/intelligence), What if, assistant panel     │
  maps ──► OpenFreeMap / USGS tiles, NOAA radar tiles (official hosts, keyless)
                                                                    ▼
Local API (server/, Node.js, TypeScript run directly, 127.0.0.1 only)
  fixed routes, region allowlist, Host and Origin checks, no query parameters
  upstream allowlist (HTTPS, 5 NOAA hosts), timeouts, size limits, no redirects
  cache with TTLs, shared in-flight requests, stale-copy fallback, rate-limit cooldown
  optional briefing: snapshot checks → Ollama (127.0.0.1:11434) → validator → templates
        ▼
api.weather.gov · nhc.noaa.gov · aviationweather.gov · api.tidesandcurrents.noaa.gov · opengeo.ncep.noaa.gov
```

Details: [docs/architecture.md](docs/architecture.md).

## Public data sources

All sources are public and keyless. The core application needs no paid API, account, API credential or personal
infrastructure. It does need internet access to reach the public sources and map tiles. Terms, cadences and freshness
limits for every source: [docs/data-sources.md](docs/data-sources.md).

| Panel | Source |
| --- | --- |
| Observed conditions | NWS station observation, Tampa International (KTPA) |
| Forecast | NWS public gridpoint forecast |
| Active alerts | NWS active alerts, kept only when they name one of the four counties or their public zones |
| Tropical systems | NHC active storms, official forecast track and cone |
| Airport weather | Aviation Weather Center METAR and TAF text for KTPA, KPIE, KSPG and KTPF |
| Coastal water levels | NOAA CO-OPS 6-minute water level and predicted tide at four stations |
| Radar | NOAA MRMS base reflectivity mosaic, latest frame |

## How exposure is assessed

Each domain is assessed with versioned rules (TITAN-OI 1.1.0) documented in
[docs/intelligence-rules.md](docs/intelligence-rules.md).

- **Weather:** an official NWS warning in effect gives High. A watch or advisory gives Elevated. An NHC forecast cone
  that intersects the region gives Elevated as forecast exposure.
- **Coastal:** official coastal warnings, watches and advisories set the level. Tide differences are shown as
  context and never change it.
- **Aviation:** the flight category published by AWC sets the level, per airport and for the region.

Rules for every domain:

- An alert counts only while it is in effect. One taking effect later is forecast exposure.
- The cone is compared with a box around the four counties. This approximation is stated wherever it is used.
- Missing, stale or unreadable inputs make an assessment Unknown, and Unknown is never treated as Low.
- Levels are planning heuristics, not official NOAA or FAA classifications. TITAN infers no delays, closures, flooding
  or damage.

## What if scenarios

The What if tab adds structured assumptions to a copy of the current data: an alert becomes active, a cone intersects
the region, an airport reports a flight category, or a source becomes unavailable. It shows each domain's baseline
and hypothetical level side by side. Results are labelled Hypothetical, record when their baseline was captured, and
never change live data, the header status or any official product. Nothing is saved.

## Optional local AI assistant

The Impact page has an optional briefing assistant. It is off by default and runs only on this computer. The model
does not write text. It chooses which validated evidence, considerations and explanation types to show, and in what
order, using identifiers from a context TITAN builds. TITAN checks every choice independently and writes each sentence
from its own templates and data. If anything fails, the user gets a clearly labelled deterministic summary instead.
The same summary is available without any model.

The model only selects and prioritises. It cannot add facts, change a level or take an action.

Design, security boundaries and evaluation results: [docs/assistant.md](docs/assistant.md).

## Run it

Requires Node.js 22.18 or later. No configuration and no environment files.

```bash
npm ci --ignore-scripts
npm run dev          # app and local API at http://127.0.0.1:5173
```

Production build:

```bash
npm run build
npm start            # http://127.0.0.1:4173
```

Both bind to the loopback address only.

### Optional: local model

Ollama and the model are separate installs, and TITAN never downloads either. To use the assistant:

1. Install [Ollama](https://ollama.com) and keep it on its default address (`127.0.0.1:11434`).
2. Download the model yourself: `ollama pull qwen3:8b` (about 5.2 GB).
3. In TITAN, open Impact and tick "Use local AI".

Without Ollama, everything else works and briefings use the deterministic summary.

## Demonstration mode

Settings has a demonstration mode for presentations when nothing notable is happening. It replaces every feed with
recorded past NOAA products (including an NHC forecast cone), labels each one as a historical sample, keeps a banner
on screen and switches off on reload. Nothing in demonstration mode is invented.

## Performance

One optimization pass cut first-load transfer by 62 to 72 % and simulated mobile first paint by 49 to 59 %. Dashboard
went from 1,546 KiB and 11.6 s to 431 KiB and 4.7 s. The changes were compression, on-demand map loading and a smaller
service worker precache (1,544 KiB to about 411 KiB). These are lab measurements on one machine with Lighthouse's
simulated mobile throttling. Map pages are still the heaviest on slow phones. Details:
[docs/performance.md](docs/performance.md).

## Automated validation

```bash
npm run typecheck
npm test                       # unit, integration and server tests, no network and no model needed
npm run build && npm run e2e   # headless Chrome with recorded data and a deterministic model double
```

The browser checks cover:
- every page, data states, demonstration mode, offline behaviour and failing sources;
- scenarios, and the assistant including cancellation;
- keyboard workflows;
- layouts from 320 to 1440 px;
- axe-core accessibility rules.

A guard refuses any connection to Ollama or to the internet during the tests. Details, including the live checks and
the local model evaluation: [docs/testing.md](docs/testing.md).

## Security and trust boundaries

- The app and API listen on `127.0.0.1` and answer only requests addressed to `localhost`. The assistant endpoint
  accepts requests only from TITAN's own page.
- Upstream requests go only to five NOAA hosts over HTTPS, with timeouts, size limits and no redirects.
- **Consistency, not authenticity.** Before a briefing, the backend checks the browser's snapshot against the rule
  table, alert timing, tide arithmetic, provenance and age. It does not re-check the facts against NOAA. A snapshot
  fabricated on this computer that is consistent with itself would be accepted. This is accepted only for local,
  single-user use, with no stored or shared briefings.
- The adversarial tests show model output cannot reach the screen in the tested cases. That does not prove resistance
  to every prompt injection.

Accepted risks, dependency advisories and review status: [docs/security.md](docs/security.md).

## Known limitations

- **Tampa Bay only.** The configuration supports more regions, but one is defined.
- **Heuristic rules.** Rules are TITAN's own planning heuristics. The cone check uses a box, not county outlines, and
  TAF forecasts and water-level thresholds are not assessed.
- **Radar** is CONUS-wide imagery at its latest frame time. It is not interpreted.
- **Water levels** are preliminary 6-minute data until verified by NOAA.
- **Public services** have no service guarantees. Each failure is shown as such.
- **Accessibility** is checked with automated rules and keyboard tests only. No screen reader testing has been done,
  and no WCAG conformance is claimed. See [docs/accessibility.md](docs/accessibility.md).
- **Performance** was measured on one machine with simulated throttling, not on real devices. Map pages are heavier
  on slow phones. See [docs/performance.md](docs/performance.md).
- **Build tooling** has two moderate advisories, in the service worker generator only (see
  [docs/security.md](docs/security.md)).

## License and attribution

Code and documentation: proprietary software, source visible, all rights reserved. © 2026 Alexandr Climenco (AlexC3105). See [LICENSE](LICENSE). Versions up to and including commit `d041665` were published under the MIT License and remain available under those terms. The current terms apply to later versions.

Data and tiles:
- Weather observations, forecasts and alerts: U.S. National Weather Service.
- Tropical cyclone data and forecast track and cone: NOAA National Hurricane Center.
- Airport weather: NOAA Aviation Weather Center.
- Water levels: NOAA Tides and Currents (CO-OPS).
- Radar: NOAA NCEP and NWS MRMS.
- Basemaps: OpenFreeMap, © OpenMapTiles, data from OpenStreetMap contributors (ODbL), and USGS The National Map.

TITAN is independent and not endorsed by NOAA, USGS or OpenFreeMap. Built with React, MapLibre GL JS, Vite and other
open-source packages under their own licences (see `package-lock.json`).

Developed with AI assistance (Anthropic Claude). The optional local model is Qwen3 8B (Apache-2.0), run through Ollama.
