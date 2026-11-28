import { Panel } from '@/components/Panel'
import { StateBadge } from '@/components/Badge'
import { FeedEmpty, FeedMeta } from '@/components/FeedMeta'
import { useFeed } from '@/hooks/useFeed'
import { FLIGHT_CATEGORY_COLOR, FLIGHT_CATEGORY_LABEL } from '@/services/mapStyle'
import { ago } from '@/services/feeds/health'
import { compass } from '@/utils/format'
import type { AirportObservation } from '@/types'
import { ITEM_MAX_AGE_MS, itemFreshness } from '@shared/freshness.ts'

function wind(a: AirportObservation): string {
  if (a.windSpeedKt === null) return 'not reported'
  if (a.windSpeedKt === 0) return 'Calm'
  const dir = a.windDirectionDeg !== null ? `${compass(a.windDirectionDeg)} ` : 'Variable '
  return `${dir}${a.windSpeedKt} kt${a.windGustKt ? ` gusting ${a.windGustKt}` : ''}`
}

function ceiling(a: AirportObservation): string {
  return a.observedAt === null ? 'n/a' : a.ceilingFt === null ? 'None' : `${a.ceilingFt.toLocaleString('en-US')} ft`
}

function Category({ a }: { a: AirportObservation }) {
  if (!a.flightCategory) return <span>not reported</span>
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" title={FLIGHT_CATEGORY_LABEL[a.flightCategory]}>
      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: FLIGHT_CATEGORY_COLOR[a.flightCategory] }} />
      {a.flightCategory}
    </span>
  )
}

function Observed({ a, now }: { a: AirportObservation; now: number }) {
  return (
    <>
      {a.observedAt ? ago(Date.parse(a.observedAt), now) : 'no report'}
      {itemFreshness(a.observedAt, ITEM_MAX_AGE_MS.airportObservation, now) === 'stale' && <span className="ml-1 text-confidence-medium">(stale)</span>}
    </>
  )
}

/** Airport observations (METAR) and terminal forecasts (TAF), clearly separated. */
export function AirportsPanel() {
  const view = useFeed('airports')
  const airports = view.result?.data
  return (
    <Panel title="Airport weather" subtitle="METAR observations, FAA flight category as published by AWC" actions={<StateBadge state={view.state} />}>
      {!airports ? (
        <FeedEmpty view={view} what="Airport weather" />
      ) : (
        <div>
          {/* Narrow screens: one card per airport, so no column is cut off. */}
          <ul className="space-y-2 sm:hidden" data-airport-cards>
            {airports.map((a) => (
              <li key={a.icao} className="rounded-md border border-base-700/50 bg-base-900/40 p-2 text-xs text-slate-200">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-slate-100">{a.icao}</span> <span className="text-slate-400">{a.name}</span>
                  </div>
                  <Category a={a} />
                </div>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-slate-400">Wind</dt>
                  <dd>{wind(a)}</dd>
                  <dt className="text-slate-400">Visibility</dt>
                  <dd>{a.visibility ?? 'not reported'}</dd>
                  <dt className="text-slate-400">Ceiling</dt>
                  <dd>{ceiling(a)}</dd>
                  <dt className="text-slate-400">Observed</dt>
                  <dd>
                    <Observed a={a} now={view.now} />
                  </dd>
                </dl>
              </li>
            ))}
          </ul>
          <table className="hidden w-full text-left text-xs sm:table">
            <thead className="text-xs uppercase tracking-wider text-slate-300">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Airport</th>
                <th className="py-1.5 pr-3 font-medium">Category</th>
                <th className="py-1.5 pr-3 font-medium">Wind</th>
                <th className="py-1.5 pr-3 font-medium">Visibility</th>
                <th className="py-1.5 pr-3 font-medium">Ceiling</th>
                <th className="py-1.5 font-medium">Observed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-base-700/40 text-slate-200">
              {airports.map((a) => (
                <tr key={a.icao} className="align-top">
                  <td className="py-1.5 pr-3">
                    <div className="font-mono text-slate-100">{a.icao}</div>
                    <div className="text-xs text-slate-400">{a.name}</div>
                  </td>
                  <td className="py-1.5 pr-3">
                    <Category a={a} />
                  </td>
                  <td className="py-1.5 pr-3">{wind(a)}</td>
                  <td className="py-1.5 pr-3">{a.visibility ?? 'not reported'}</td>
                  <td className="py-1.5 pr-3">{ceiling(a)}</td>
                  <td className="py-1.5">
                    <Observed a={a} now={view.now} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {airports.some((a) => a.rawTaf) && (
            <details className="mt-2 text-xs text-slate-300">
              <summary className="cursor-pointer text-slate-200">Terminal forecasts (TAF). These are forecasts, not observations.</summary>
              <ul className="mt-1 space-y-1.5">
                {airports
                  .filter((a) => a.rawTaf)
                  .map((a) => (
                    <li key={a.icao}>
                      <pre className="whitespace-pre-wrap break-words font-mono text-xs text-slate-300">{a.rawTaf}</pre>
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </div>
      )}
      <FeedMeta view={view} />
    </Panel>
  )
}
