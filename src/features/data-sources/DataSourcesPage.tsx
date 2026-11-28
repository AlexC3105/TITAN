import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { StateBadge } from '@/components/Badge'
import { HealthChip, RefreshButton } from '@/components/FeedHealthPanel'
import { useFeed } from '@/hooks/useFeed'
import { FEED_CONFIGS } from '@/services/feeds/runtime'
import { ago, backoffDelay, type FeedId } from '@/services/feeds/health'
import { SOURCES } from '@shared/sources/catalog.ts'
import type { SourceInfo } from '@/types'

function duration(ms: number): string {
  if (ms >= 3_600_000) return `${Math.round(ms / 3_600_000)} h`
  return ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`
}

const ROWS: { feedId: FeedId; source: SourceInfo; product: string }[] = [
  { feedId: 'observation', source: SOURCES.nwsObservation, product: 'Latest station observation (measured)' },
  { feedId: 'forecast', source: SOURCES.nwsForecast, product: 'Public gridpoint forecast (forecast)' },
  { feedId: 'alerts', source: SOURCES.nwsAlerts, product: 'Active alerts, filtered to the region counties and zones' },
  { feedId: 'storms', source: SOURCES.nhc, product: 'Active storms and official forecast track and cone' },
  { feedId: 'airports', source: SOURCES.awc, product: 'METAR observations and TAF forecasts for KTPA, KPIE, KSPG, KTPF' },
  { feedId: 'waterLevels', source: SOURCES.coops, product: 'Latest 6-minute water level and predicted tide at four stations' },
  { feedId: 'radar', source: SOURCES.radar, product: 'Latest base reflectivity mosaic frame (map overlay)' },
]

function SourceRow({ feedId, source, product, card = false }: (typeof ROWS)[number] & { card?: boolean }) {
  const view = useFeed(feedId)
  const cfg = FEED_CONFIGS[feedId]
  const r = view.record
  const name = (
    <>
      <div className="font-medium text-slate-100">{source.name}</div>
      <a href={source.url} target="_blank" rel="noreferrer" className="text-xs text-signal hover:underline">
        {source.attribution}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </>
  )
  const cadence = (
    <>
      Every {duration(cfg.intervalMs)}
      <br />
      Stale after {duration(cfg.freshForMs)}
    </>
  )
  const health = (
    <>
      <div className="flex items-center gap-2">
        <span className="sr-only">Feed health:</span>
        <HealthChip state={view.health} />
        <RefreshButton id={feedId} disabled={!view.online || r.inFlight || r.disabled} />
      </div>
      <div className="text-slate-400">
        Last success {ago(r.lastSuccessAt, view.now)} · attempt {ago(r.lastAttemptAt, view.now)}
        {r.latencyMs !== null ? ` · ${r.latencyMs} ms` : ''}
      </div>
      {r.consecutiveFailures > 0 && (
        <div className="text-slate-400">
          {r.consecutiveFailures} failed, next retry within {duration(backoffDelay(r.consecutiveFailures, cfg))}
        </div>
      )}
      {r.lastError && <div className="text-slate-300">{r.lastError}</div>}
    </>
  )
  if (card) {
    return (
      <li className="rounded-lg border border-base-700/50 bg-base-900/40 p-3 text-slate-200">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">{name}</div>
          <StateBadge state={view.state} />
        </div>
        <p className="mt-1.5 text-xs text-slate-300">{product}</p>
        <p className="mt-1 text-xs text-slate-400">
          Updates every {duration(cfg.intervalMs)}, stale after {duration(cfg.freshForMs)}
        </p>
        <div className="mt-1.5 text-xs">{health}</div>
      </li>
    )
  }
  return (
    <tr className="align-top text-slate-200">
      <td className="py-2.5 pr-4">{name}</td>
      <td className="py-2.5 pr-4 text-xs text-slate-300">{product}</td>
      <td className="py-2.5 pr-4 text-xs text-slate-300">{cadence}</td>
      <td className="py-2.5 pr-4">
        <StateBadge state={view.state} />
      </td>
      <td className="py-2.5 text-xs">{health}</td>
    </tr>
  )
}

export function DataSourcesPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Data Sources"
        description="Every source is public, keyless and needs no account. Requests go through TITAN's local backend, except basemap and radar tiles, which the browser loads from the official hosts. Data state describes what is on screen. Health describes whether the feed is updating."
      />
      <ul className="space-y-3 lg:hidden" data-source-cards>
        {ROWS.map((row) => (
          <SourceRow key={row.feedId} {...row} card />
        ))}
      </ul>
      <Panel className="hidden lg:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-base-700/60 text-left text-xs uppercase tracking-wider text-slate-300">
              <th className="py-2 pr-4 font-medium">Source</th>
              <th className="py-2 pr-4 font-medium">Product</th>
              <th className="py-2 pr-4 font-medium">Cadence</th>
              <th className="py-2 pr-4 font-medium">Data state</th>
              <th className="py-2 font-medium">Feed health</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-base-700/40">
            {ROWS.map((row) => (
              <SourceRow key={row.feedId} {...row} />
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  )
}
