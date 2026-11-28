import { readFileSync } from 'node:fs'
import path from 'node:path'

// Recorded public-data responses (test/fixtures) served in place of the real
// upstreams. Used by the integration tests and by the browser check's fixture
// mode. No test framework imports, so plain Node can run it too.

const read = (f: string) => readFileSync(path.join(process.cwd(), 'test/fixtures', f), 'utf8')
const readBytes = (f: string) => new Uint8Array(readFileSync(path.join(process.cwd(), 'test/fixtures', f)))
const json = (b: string, status = 200) => new Response(b, { status, headers: { 'Content-Type': 'application/json' } })
const fail = () => json('{}', 500)

export type UpstreamRoute = (url: string) => Response | Promise<Response>

/** Pass feed names (observation, forecast, alerts, airports, waterLevels, radar, storms) to make those upstreams fail. */
export function recordedUpstreams(failing: readonly string[] = []): UpstreamRoute {
  const files = {
    observation: read('nws-observation-ktpa.json'),
    forecast: read('nws-forecast-tbw.json'),
    alerts: read('nws-alerts-fl-statewide.json'),
    metar: read('awc-metar-tampa.json'),
    taf: read('awc-taf-tampa.json'),
    waterLevel: read('coops-water-level-8726520.json'),
    predictions: read('coops-predictions-8726520.json'),
    capabilities: read('ncep-radar-capabilities.xml'),
    storms: read('nhc-current-storms.json'),
    hannaArchive: readBytes('nhc-al082026-5day-008.zip'),
  }
  const f = (name: string) => failing.includes(name)
  return (url) => {
    if (url.includes('/observations/latest')) return f('observation') ? fail() : json(files.observation)
    if (url.includes('/gridpoints/')) return f('forecast') ? fail() : json(files.forecast)
    if (url.includes('/alerts/active')) return f('alerts') ? fail() : json(files.alerts)
    if (url.includes('aviationweather.gov/api/data/metar')) return f('airports') ? fail() : json(files.metar)
    if (url.includes('aviationweather.gov/api/data/taf')) return json(files.taf)
    if (url.includes('product=predictions')) return json(files.predictions)
    if (url.includes('product=water_level')) return f('waterLevels') ? fail() : json(files.waterLevel)
    if (url.includes('GetCapabilities')) return f('radar') ? fail() : new Response(files.capabilities)
    if (url.includes('CurrentStorms.json')) return f('storms') ? fail() : json(files.storms)
    // Only Hanna's recorded forecast archive exists; any other archive is a 404 (cone unavailable).
    if (url.endsWith('/al082026_5day_008.zip') || url.includes('al082026')) return new Response(files.hannaArchive)
    return json('{}', 404)
  }
}

export const ALL_FEEDS = ['observation', 'forecast', 'alerts', 'airports', 'waterLevels', 'radar', 'storms'] as const
