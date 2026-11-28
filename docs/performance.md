# Performance and offline behaviour

## Loading strategy

- **Shell first.** The app shell loads first. The interactive map library (MapLibre, about 300 KB compressed) is
  loaded only when a map is on or near the screen, and cached the first time it is used.
- **Small precache.** The service worker precaches about 410 KiB (the shell and demonstration data). It does not
  precache the map library and never caches API responses.
- **Compression and caching.** The local server sends Brotli or gzip for text assets and caches hashed build files as
  immutable. The page, the service worker and the manifest are always revalidated.
- **Fallback map.** If the interactive map cannot load, the GPU-free compatibility map is shown instead.

## Optimization results (historical before and after, 2026-11-28)

These figures compare the build before and after one optimization pass. They are a record of that change, not a
measurement of the current release (see [Current release](#current-release)).

**Environment:**
- Apple MacBook Pro (Mac14,6), M2 Max, 32 GB.
- Lighthouse 12.8.2 with headless Chrome 158.
- Simulated mobile throttling: 412 × 823 viewport, 4× CPU slowdown, 150 ms round trip, about 1.6 Mbit/s down.
- Production build served by TITAN's local server with recorded data. Map tile hosts blocked for repeatability.

### Data transferred on first load

| Page | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Dashboard | 1,546 KiB | 431 KiB | 72 % |
| Impact | 405 KiB | 154 KiB | 62 % |
| World View | 1,546 KiB | 431 KiB | 72 % |

### First contentful paint (simulated mobile)

| Page | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Dashboard | 11.6 s | 4.7 s | 59 % |
| Impact | 2.8 s | 1.4 s | 49 % |
| World View | 10.7 s | 4.5 s | 58 % |

Unthrottled (observed) first contentful paint after the change was 1.0 to 1.3 s.

### Lighthouse performance score

| Page | Mobile before | Mobile after | Desktop before | Desktop after |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 41 | 44 | 60 | 66 |
| Impact | 87 | 98 | 81 | 89 |
| World View | 39 | 48 | 55 | 66 |

The Lighthouse accessibility score was 100 on all three pages, before and after. Layout shift stayed at or below 0.06.

### Offline caching

- **Precache.** Reduced from 1,544 KiB to about 411 KiB.
- **Map library.** Loaded on demand rather than precached at install.
- **Fallback.** The compatibility map remains available when the interactive map cannot load, including offline
  before the map library was ever cached.

### Changes responsible

- **Compression.** Brotli or gzip for text assets in the local server. The largest single saving, about 1.1 MB of
  map library sent as about 300 KB.
- **On-demand map loading.** MapLibre loads only when a map is near the viewport, with an error boundary that falls
  back to the compatibility renderer.
- **Smaller precache.** The map library and its worker are excluded from the precache and cached at runtime on first
  use.
- **Caching rules.** Immutable caching for content-hashed assets, and `no-cache` revalidation for the page, the
  service worker and the manifest.

### What it does not show

- These are lab measurements on one fast machine with simulated throttling, not field data from real users.
- Map pages remain the heaviest. The remaining cost is MapLibre's parsing and start-up on a slowed CPU, and slower
  phones will take noticeably longer.
- The scores improved modestly on map pages. The optimization was not aimed at a particular score.

## Current release

Current builds produce the same loading strategy:

| Production bundle | Size | Compressed |
| --- | --- | --- |
| App shell | 335 KB | 106 KB |
| Map library (loaded on demand) | 1,094 KB | 304 KB |
| Map worker (loaded on demand) | 557 KB | not precached |
| Demonstration data (loaded on demand) | 53 KB | 17 KB |

- The release build precaches 12 entries (about 413 KiB).
- The browser checks confirm the offline shell and the compatibility fallback.
- A text-size adjustment after the measurements changed only styles. The Lighthouse figures above were not re-run
  for this release.
