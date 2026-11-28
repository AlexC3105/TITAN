# TITAN data sources

Every source is public and keyless. None needs an account, a registration or a paid plan. The local API
(`server/`) contacts only the five allowlisted NOAA hosts below, over HTTPS, with an 8 second timeout, a response size
limit and redirects refused. The browser loads basemap and radar tiles directly from their official hosts.

Access was verified with small live probes on 2026-11-28 (UTC). "Advertised" means stated by the provider and not
measured by TITAN.

## Common behaviour

| Aspect | Behaviour |
| --- | --- |
| Client input | A region id from the server-side allowlist. No query parameters, coordinates, station ids or URLs are accepted. |
| Caching | Successful results are cached for the TTL below. Concurrent requests share one upstream call. Failures are never cached. |
| Upstream failure | If a good copy younger than 24 hours exists, it is returned marked `stale-cache` with its original times and the error. Otherwise the API returns an error and the app shows the feed as unavailable. |
| Rate limits | HTTP 429 or 503 starts a cooldown for that host (Retry-After, or 60 seconds). No request reaches the host until it ends. |
| Freshness | The app judges freshness by the product's own time (observation, update or frame time) against the threshold below. Older data is shown as stale. |
| Validation | Each normaliser checks the fields it relies on and units where NWS supplies them. A malformed payload is treated as a failure, never half shown. Records that cannot be read inside an otherwise valid response are counted in `invalidRecords`, so the response is treated as incomplete rather than as "no hazards". |
| Identification | Requests send `User-Agent: TITAN-Ops-Monitor/0.2 (local decision-support prototype)`. No personal contact details. |

## Sources

### NWS station observation (current conditions)

| | |
| --- | --- |
| Endpoint | `https://api.weather.gov/stations/KTPA/observations/latest` |
| Provider and terms | National Weather Service. U.S. government work, public domain. [API documentation](https://www.weather.gov/documentation/services-web-api) |
| Scope | Tampa International Airport station (KTPA) |
| App refresh / cache TTL | Every 10 minutes / 5 minutes |
| Fresh for | 2 hours after the observation time |
| Schema | GeoJSON Feature. Uses `timestamp`, `textDescription` and quantitative values with `unitCode` checked (`wmoUnit:degC`, `wmoUnit:km_h-1`, `wmoUnit:Pa`, `wmoUnit:m`, `wmoUnit:percent`, `wmoUnit:degree_(angle)`). A value in an unexpected unit is dropped, not converted. |
| Verified | HTTP 200 in about 0.2 s. CORS open. Individual values can be null. |
| Limits | No published rate limit. NWS asks clients to identify themselves and to retry after a few seconds on errors. NWS documentation says the User-Agent may be replaced by an API key in future, which would affect keyless use. |

### NWS public forecast

| | |
| --- | --- |
| Endpoint | `https://api.weather.gov/gridpoints/TBW/71,98/forecast` |
| Provider and terms | As above |
| Scope | The NWS Tampa Bay office grid cell containing the region center |
| App refresh / cache TTL | Every 30 minutes / 15 minutes |
| Fresh for | 12 hours after the forecaster update time (`updateTime`) |
| Schema | `properties.periods[]` with name, start and end time, temperature, wind and short forecast. Labelled as a forecast everywhere. |
| Verified | HTTP 200 in about 0.2 s. On the probe date the update time was 8 hours old, which is normal for NWS forecasts. |

### NWS active alerts

| | |
| --- | --- |
| Endpoint | `https://api.weather.gov/alerts/active?area=FL` |
| Scope | Kept only when an alert's UGC codes include a county (FLC057, FLC081, FLC101, FLC103) or public forecast zone (FLZ050, FLZ149, FLZ151, FLZ155, FLZ249, FLZ251, FLZ255) of Hillsborough, Pinellas, Pasco or Manatee. Marine zones are out of scope. |
| Filtering | Only `status: Actual`. Alerts superseded by a newer message in the same response, and alerts that have already ended, are dropped. Sorted by severity. The statewide count is shown for context. |
| App refresh / cache TTL | Every 3 minutes / 1 minute |
| Fresh for | 15 minutes after retrieval |
| Verified | HTTP 200 in about 0.4 s. On the probe date 9 alerts were active statewide and none were in scope. A `?point=` query for Tampa also returned none, consistent with the filter. |

### NHC active tropical cyclones and forecast track and cone

| | |
| --- | --- |
| Endpoints | `https://www.nhc.noaa.gov/CurrentStorms.json`, then the forecast archive ZIP that file publishes for each storm, accepted only under `https://www.nhc.noaa.gov/gis/forecast/archive/` |
| Provider and terms | NOAA National Hurricane Center, public domain. [NHC GIS](https://www.nhc.noaa.gov/gis/) |
| Scope | All active Atlantic and Eastern Pacific systems |
| App refresh / cache TTL | Every 5 minutes / 5 minutes. Geometry cached 6 hours per storm and advisory number. |
| Fresh for | 30 minutes after retrieval (each storm also shows NHC's own update time) |
| Processing | The ZIP (at most 2 MB) is unpacked server-side. Only the 5-day line, polygon and point layers are read, each at most 5 MB and 10 MB in total, checked before and after inflating. NHC's 9999 mb placeholder becomes null. Nothing is interpolated. |
| Verified | HTTP 200. `CurrentStorms.json` sends no CORS header, so it must be fetched server-side. An empty list is valid (no active storms). |

### Aviation Weather Center METAR and TAF

| | |
| --- | --- |
| Endpoints | `https://aviationweather.gov/api/data/metar?ids=KTPA,KPIE,KSPG,KTPF&format=json` and the same for `taf` |
| Provider and terms | NOAA Aviation Weather Center, public domain. [Data API](https://aviationweather.gov/data/api/) |
| Scope | Tampa International, St. Pete-Clearwater International, Albert Whitted and Peter O. Knight airports |
| App refresh / cache TTL | Every 10 minutes / 5 minutes |
| Fresh for | 2 hours after the newest observation (each airport shows its own observation age) |
| Schema | Flight category (`fltCat`) is shown exactly as published by AWC, never computed by TITAN. Ceiling is the lowest broken, overcast or obscured layer. TAF text is shown separately and labelled as a forecast. |
| Failure | If the TAF request fails, METARs are still shown with a note. An airport missing from the METAR response is shown as not reported. |
| Verified | HTTP 200 in about 0.3 to 0.4 s. No CORS (documented as not permitted), so server-side only. Advertised limit: 100 requests per minute. |

### NOAA CO-OPS water levels

| | |
| --- | --- |
| Endpoints | `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter` with `product=water_level&date=latest` per station, and `product=predictions` for yesterday and today (UTC) |
| Provider and terms | NOAA Tides and Currents (CO-OPS), public domain. [Data API](https://api.tidesandcurrents.noaa.gov/api/prod/) |
| Scope | St. Petersburg (8726520), Clearwater Beach (8726724), Old Port Tampa (8726607), Port Manatee (8726384). Feet above MLLW. |
| App refresh / cache TTL | Every 6 minutes / 3 minutes. Predictions cached 6 hours per station and UTC day. |
| Fresh for | 30 minutes after the newest reading |
| Derived value | Observed minus predicted, for the exact 6-minute timestamp. This is a measured difference from the astronomical tide, not a surge forecast. |
| Failure | Stations without a reading are listed as such. If every station fails, the feed is unavailable. |
| Verified | HTTP 200 in about 0.1 to 0.2 s for all four stations. Data is flagged preliminary (`q: p`) until verified by NOAA. |

### NOAA MRMS radar mosaic

| | |
| --- | --- |
| Endpoints | Capabilities: `https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows?service=WMS&request=GetCapabilities&version=1.3.0`. Tiles: WMS GetMap on the same host, pinned to the latest frame time. |
| Provider and terms | NOAA NCEP / NWS MRMS, public domain |
| Scope | Continental United States base reflectivity |
| App refresh / cache TTL | Every 5 minutes while the radar layer is on / 2 minutes |
| Fresh for | 30 minutes after the frame time. A stale frame is not drawn. |
| Verified | HTTP 200 in about 0.3 s for capabilities and tiles, CORS open. Frames update every few minutes. |

## Basemaps

| Map | Source | Terms | Verified |
| --- | --- | --- | --- |
| Interactive (default) | [OpenFreeMap](https://openfreemap.org/) dark style, `https://tiles.openfreemap.org/styles/dark` | No key, no registration, no published request limits, donation funded, no service guarantee. Attribution: OpenFreeMap, © OpenMapTiles, data from OpenStreetMap contributors (shown in the map's attribution control at all times). | Style, TileJSON and tiles HTTP 200, CORS open |
| Compatibility (no WebGL) | [USGS The National Map](https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer) topographic tiles, darkened with a CSS filter | Public domain, United States coverage, attribution "USGS The National Map" | Tiles HTTP 200, CORS open |

If basemap tiles cannot be loaded, the map says so and keeps drawing every data overlay on a plain background.

## Sources evaluated and not used

| Source | Reason |
| --- | --- |
| CARTO basemaps | Raster tiles now require a key and return a placeholder image without one |
| Stadia Maps, Protomaps hosted API | Key required outside localhost |
| OpenSky Network, adsb.lol, airplanes.live (aircraft positions) | Not reliably available without registration or approval, so TITAN does not track aircraft |
| NASA FIRMS API, EIA, Census Data API, AISStream | Key required |
| HIFLD Open | Service shut down in August 2025 |
| GDACS | Unreliable responses during evaluation |
| OSM Overpass | Usage policy discourages use as a live application backend |
| USGS legacy water services | Being retired in favour of the OGC API |
