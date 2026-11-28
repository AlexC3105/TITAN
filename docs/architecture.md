# TITAN architecture

TITAN is a React single-page application with a small local backend that runs on the same machine. The backend is
the only component that contacts the public data sources (except basemap and radar tiles). It needs no account,
cloud service, key or configuration.

## Components

| Concern | Location | Notes |
| --- | --- | --- |
| Shared contracts | `shared/types.ts`, `shared/regions.ts`, `shared/sources/` | Feed envelope, domain payloads, region configuration, source catalog, NWS normalisers |
| Local API | `server/src/handler.ts` | Fixed routes, region allowlist, cache, stale-copy fallback, cooldown |
| Upstream access | `server/src/upstream.ts` | Host allowlist, timeout, size limit, redirects refused |
| Source modules | `server/src/sources/` | NWS, NHC (with shapefile to GeoJSON), AWC, CO-OPS, MRMS radar |
| Node adapters | `server/src/node.ts`, `server/src/main.ts` | Middleware for the Vite dev and preview servers, standalone server with static files and a Content Security Policy |
| App shell and pages | `src/app`, `src/layouts`, `src/features` | Dashboard, World View, Layers, Impact (placeholder), Data Sources, Settings, About |
| Feed scheduler | `src/services/feeds/` | Per-feed intervals, backoff, offline and hidden-tab pause, health states |
| Data state | `src/services/dataState.ts` | One function decides live, forecast, cached, stale, unavailable, historical or synthetic |
| Adapters | `src/services/adapters/` | Same-origin calls to `/api/v1`, envelope validation |
| Maps | `src/components/MapView.tsx`, `StaticMap.tsx` | MapLibre over OpenFreeMap, or USGS raster tiles without WebGL. Shared overlays. |
| Demonstration data | `src/demo/` | Recorded past products, loaded on demand, labelled historical |
| Intelligence engine | `shared/intelligence/` | Deterministic exposure rules, hypothetical scenarios, read-only interface for a future assistant |
| Engine bridge | `src/services/intelligence.ts`, `src/stores/useConeStore.ts`, `src/stores/useScenarioStore.ts` | Builds engine input from the stores, fetches every active storm's cone, holds scenario state apart from live data |

## Feed envelope

Every API response for a feed has the same shape (`FeedEnvelope<T>` in `shared/types.ts`):

| Field | Meaning |
| --- | --- |
| `source` | Name, documentation link and attribution |
| `kind` | `observation`, `forecast`, `advisory` or `imagery` |
| `origin` | `upstream` from the live API. Demonstration mode uses `historical` (recorded past products). `synthetic` is defined for completeness, and no current feature produces it. |
| `servedFrom` | `network`, or `stale-cache` when an upstream failed and the last good copy is returned |
| `retrievedAt` | When TITAN fetched it from the source |
| `sourceTime` | The product's own time: observation, forecast update, frame time, or the retrieval time for lists |
| `data` | The normalised payload |
| `upstreamError`, `notes` | Why a stale copy is served, and caveats such as preliminary data |

The app turns an envelope into a data state with the feed's freshness threshold. Feed health (healthy, refreshing,
degraded, stale, unavailable, paused, offline) is tracked separately from the request history, and the header
summarises all feeds. It reports healthy only when every enabled feed's last attempt succeeded.

## Local API routes

All routes accept no query parameters. Every route is `GET` only, except the assistant briefing (`POST`).

| Route | Payload |
| --- | --- |
| `/api/v1/health` | Configured regions. Contacts no upstream. |
| `/api/v1/regions/{region}/observation` | NWS station observation |
| `/api/v1/regions/{region}/forecast` | NWS public forecast |
| `/api/v1/regions/{region}/alerts` | In-scope NWS alerts and the statewide count |
| `/api/v1/regions/{region}/airports` | AWC METAR and TAF per configured airport |
| `/api/v1/regions/{region}/water-levels` | CO-OPS readings and predicted tide per station |
| `/api/v1/radar` | Latest MRMS frame time and tile template |
| `/api/v1/storms` | Active NHC storms |
| `/api/v1/storms/{id}/geometry` | Official forecast track, points and cone for an active storm |
| `/api/v1/assistant/status` | Whether the local model is available (contacts only the fixed loopback Ollama endpoint) |
| `POST /api/v1/assistant/briefing` | Optional local briefing ([assistant.md](assistant.md)). The only POST route: same origin only, JSON, size-limited. |

## Security boundaries

- **Loopback only.** The standalone server and the Vite servers bind to 127.0.0.1.
- **DNS rebinding.** The API answers only requests whose Host header is `localhost`, `127.0.0.1` or `[::1]`.
- **Not a proxy.** Clients supply only a region id that must match the server-side configuration. Every upstream
  URL is built from that configuration and checked against an allowlist of five HTTPS hosts with no credentials,
  custom ports or redirects.
- **Bounded responses.** 8 second timeout, 2 MB JSON limit enforced while streaming, 2 MB archive limit and
  unzip limits for NHC shapefiles.
- **Same origin.** No CORS headers are sent. Responses carry `Cache-Control: no-store` and `nosniff`.
- **Static files.** Path traversal, encoded separators, NUL bytes and dot-files are refused.
- **Content Security Policy.** `npm start` and `npm run preview` (both serve the production build) send a policy that
  allows connections only to the app itself, OpenFreeMap and the NOAA radar host. The development server
  (`npm run dev`) sends none, because React Refresh injects inline scripts and hot reload uses a websocket.

## Running the backend

The backend is TypeScript run directly by Node.js 22.18+ (built-in type stripping), so there is no build step for
it. `tsconfig.server.json` type-checks it with `erasableSyntaxOnly` to match what Node can run.

| Command | What runs |
| --- | --- |
| `npm run dev` | Vite dev server with the API mounted as middleware |
| `npm run preview` | Vite preview of `dist/` with the API mounted |
| `npm start` | `node server/src/main.ts`: the built app and the API, no Vite |

## Scheduling and freshness

| Feed | Refresh | Cache TTL | Fresh for |
| --- | --- | --- | --- |
| NWS observation | 10 min | 5 min | 2 h after observation |
| NWS forecast | 30 min | 15 min | 12 h after update |
| NWS alerts | 3 min | 1 min | 15 min after retrieval |
| NHC storms | 5 min | 5 min | 30 min after retrieval |
| AWC airports | 10 min | 5 min | 2 h after newest METAR |
| CO-OPS water levels | 6 min | 3 min | 30 min after newest reading |
| MRMS radar (layer on) | 5 min | 2 min | 30 min after frame time |

Failures back off exponentially (first retry 1 to 2 minutes, at most 30 to 60 minutes). Timers stop while the tab is
hidden or the browser is offline. Offline, every feed reports Offline and nothing is attempted. The service worker
caches only the app shell, never feed data, so offline never presents old data as new.

## Intelligence engine

`shared/intelligence/` is framework independent and pure: it takes an `EvaluationInput` (region, evaluation time,
alert list, storm list, every active storm's cone, airport observations, water levels) and returns an
`AssessmentSet` for three domains. The clock is an input, so identical inputs always give identical results. Rules
are listed in [intelligence-rules.md](intelligence-rules.md).

| Part | Role |
| --- | --- |
| `types.ts` | Assessment contract: domain, scope, level, mode, evaluation time, rule-set version, triggered rules, evidence with product and retrieval times, context, rationale, completeness, missing inputs, limitations, considerations |
| `rules.ts` | Versioned rule tables: event allowlists, input age limits, considerations, limitations |
| `engine.ts` | Rule evaluation per domain, completeness kept separate from level |
| `geometry.ts` | Cone polygon versus region box intersection |
| `scenario.ts` | Validated structured assumptions applied to a deep copy, evaluated by the same rules |
| `readApi.ts` | Frozen, read-only view for a future assistant ([ai-interface.md](ai-interface.md)) |

Every feed envelope also reports `invalidRecords` when the backend dropped records it could not read. The engine
treats such a payload as incomplete, so a malformed response is never mistaken for an absence of hazards.

## Testing

| Layer | What is covered |
| --- | --- |
| Shared and server unit tests | Normalisers with recorded fixtures, malformed input, unit checks, geographic filtering, ceiling and anomaly calculations, radar time parsing, NHC archive limits |
| Server integration | Routing, Host check, methods, query refusal, upstream allowlist, size and timeout handling, caching, shared in-flight requests, stale copies, cooldown, standalone server over real HTTP (loopback binding, static file safety, CSP) |
| App integration | App adapters against the real API handler with recorded upstreams, scheduler and store behaviour, demonstration mode isolation |
| Regression | Misleading behaviours removed from an earlier prototype (substitute data, a fixed healthy status, unsupported percentages, endless refreshing offline), so they cannot return |
| Browser | `scripts/e2e/browser-check.mjs`: headless Chrome, every route, data states, maps, attribution, demonstration mode, offline, all sources failing, mobile layout, axe accessibility, network allowlist |

Commands, the test network guard, live checks and the model evaluation: [testing.md](testing.md).
