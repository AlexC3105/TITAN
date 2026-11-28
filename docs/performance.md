# Performance and offline behaviour

## Loading strategy

- The app shell loads first. The interactive map library (MapLibre, about 300 KB compressed) is loaded only when a
  map is on or near the screen, and it is cached the first time it is used.
- The service worker precaches about 410 KB (the shell and demonstration data). It does not precache the map library
  and never caches API responses.
- The local server sends Brotli or gzip for text assets and caches hashed build files as immutable. The page and the
  service worker are always revalidated.

## Offline

- After a first visit, the shell loads offline and every feed says Offline instead of showing old data as current.
- If the interactive map library was never cached, the GPU-free compatibility map is shown instead.

## Measurements (2026-11-28)

Environment:
- Apple MacBook Pro (Mac14,6), M2 Max, 32 GB.
- Lighthouse 12.8.2 with headless Chrome, simulated throttling. The mobile preset slows the CPU 4 times and uses a
  slow 4G profile.
- Production build served by the local server with recorded data. Map tile hosts blocked for repeatability.
- Measured before the final text-size adjustment, which changed only styles.

| Page | Mobile score | Mobile first contentful paint (simulated) | Transferred | Desktop score | Accessibility |
| --- | --- | --- | --- | --- | --- |
| Dashboard | 44 | 4.7 s | 431 KB | 66 | 100 |
| Impact | 98 | 1.4 s | 154 KB | 89 | 100 |
| World View | 48 | 4.5 s | 431 KB | 66 | 100 |

- Unthrottled first contentful paint was 1.0 to 1.3 s.
- Layout shift stayed at or below 0.06.
- The remaining cost on map pages is MapLibre's parsing and start-up on a slowed CPU. It was not reduced further,
  because the map is core functionality.

These figures come from one machine with simulated throttling. They are not field measurements from real users.

| Production bundle | Size | Compressed |
| --- | --- | --- |
| App shell | 335 KB | 106 KB |
| Map library (loaded on demand) | 1,094 KB | 304 KB |
| Map worker (loaded on demand) | 557 KB | not precached |
| Demonstration data (loaded on demand) | 53 KB | 17 KB |
