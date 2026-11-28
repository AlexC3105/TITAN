import { Panel } from '@/components/Panel'
import { StateBadge } from '@/components/Badge'
import { FeedEmpty, FeedMeta } from '@/components/FeedMeta'
import { useFeed } from '@/hooks/useFeed'
import { cToF, compass, formatTime, kmhToMph } from '@/utils/format'

/** Measured conditions at the region's NWS station. */
export function ObservationPanel() {
  const view = useFeed('observation')
  const o = view.result?.data
  return (
    <Panel title="Observed conditions" subtitle={o ? `${o.stationName} (${o.stationId})` : 'NWS station observation'} actions={<StateBadge state={view.state} />}>
      {!o ? (
        <FeedEmpty view={view} what="Observation" />
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-3xl font-semibold tabular-nums text-slate-100">
              {o.temperatureC !== null ? `${Math.round(cToF(o.temperatureC))}°F` : 'n/a'}
            </div>
            <div className="mt-0.5 text-sm text-slate-300">{o.description ?? 'No description reported'}</div>
          </div>
          <dl className="text-right text-xs">
            <dt className="uppercase tracking-wider text-slate-400">Wind</dt>
            <dd className="text-sm text-slate-200">
              {o.windSpeedKmh === null
                ? 'not reported'
                : o.windSpeedKmh === 0
                  ? 'Calm'
                  : `${Math.round(kmhToMph(o.windSpeedKmh))} mph${o.windDirectionDeg !== null ? ` ${compass(o.windDirectionDeg)}` : ''}`}
            </dd>
            {o.relativeHumidity !== null && (
              <>
                <dt className="mt-1 uppercase tracking-wider text-slate-400">Humidity</dt>
                <dd className="text-sm text-slate-200">{Math.round(o.relativeHumidity)}%</dd>
              </>
            )}
          </dl>
        </div>
      )}
      <FeedMeta view={view} />
    </Panel>
  )
}

/** The NWS public forecast: always labelled as a forecast. */
export function ForecastPanel({ periods = 3 }: { periods?: number }) {
  const view = useFeed('forecast')
  const f = view.result?.data
  return (
    <Panel title="Forecast" subtitle={f ? `NWS ${f.office} public forecast` : 'NWS public forecast'} actions={<StateBadge state={view.state} />}>
      {!f ? (
        <FeedEmpty view={view} what="Forecast" />
      ) : (
        <ul className="divide-y divide-base-700/40">
          {f.periods.slice(0, periods).map((p) => (
            <li key={p.startTime} className="flex items-start justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <div className="font-medium text-slate-100">{p.name}</div>
                <div className="text-xs text-slate-300">{p.shortForecast}</div>
                <div className="text-xs text-slate-400">Valid from {formatTime(p.startTime)}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="tabular-nums text-slate-100">{p.temperature !== null ? `${p.temperature}°${p.temperatureUnit}` : 'n/a'}</div>
                {p.windSpeed && <div className="text-xs text-slate-400">{p.windSpeed} {p.windDirection ?? ''}</div>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <FeedMeta view={view} />
    </Panel>
  )
}
