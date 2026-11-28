import { Panel } from '@/components/Panel'
import { StateBadge } from '@/components/Badge'
import { FeedEmpty, FeedMeta } from '@/components/FeedMeta'
import { useFeed } from '@/hooks/useFeed'
import { useAppStore } from '@/stores/useAppStore'
import { getRegion } from '@shared/regions.ts'
import { formatTime } from '@/utils/format'
import { alertTiming } from '@shared/freshness.ts'
import type { AlertSeverity } from '@/types'

const SEV: Record<AlertSeverity, { tone: string; dot: string }> = {
  Extreme: { tone: 'text-confidence-low', dot: 'bg-confidence-low' },
  Severe: { tone: 'text-confidence-low', dot: 'bg-confidence-low' },
  Moderate: { tone: 'text-confidence-medium', dot: 'bg-confidence-medium' },
  Minor: { tone: 'text-signal', dot: 'bg-signal' },
  Unknown: { tone: 'text-slate-300', dot: 'bg-slate-400' },
}

function list(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** NWS alerts whose county or zone codes fall inside the region's scope. */
export function AlertsPanel({ max = 5 }: { max?: number }) {
  const view = useFeed('alerts')
  const region = getRegion(useAppStore((s) => s.regionId))
  const payload = view.result?.data
  const scope = `${list(region.counties)} counties`
  // Timing is re-checked at display time: a cached list can outlive its alerts, and some alerts start later.
  const timed = (payload?.alerts ?? []).map((a) => ({ a, t: alertTiming(a, view.now) }))
  const active = timed.filter((x) => x.t === 'active' || x.t === 'pending').map((x) => x.a)
  const pendingIds = new Set(timed.filter((x) => x.t === 'pending').map((x) => x.a.id))
  const expired = timed.filter((x) => x.t === 'expired').length
  const invalidTiming = timed.filter((x) => x.t === 'invalid-timing').length

  return (
    <Panel
      title="Active alerts"
      subtitle={`NWS alerts for ${scope}`}
      actions={
        <div className="flex items-center gap-2">
          {payload && <span className="text-xs text-slate-300">{active.length}</span>}
          <StateBadge state={view.state} />
        </div>
      }
    >
      {!payload ? (
        <FeedEmpty view={view} what="Alerts" />
      ) : active.length === 0 ? (
        <div className="flex min-h-12 items-center justify-center text-center text-sm text-slate-300">
          No active NWS alerts for {scope}.
        </div>
      ) : (
        <ul className="divide-y divide-base-700/40">
          {active.slice(0, max).map((a) => {
            const sev = SEV[a.severity]
            const until = a.ends ?? a.expires
            return (
              <li key={a.id} className="flex items-start gap-2.5 py-2">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${sev.dot}`} aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className={`text-sm font-medium ${sev.tone}`}>{a.event}</span>
                    <span className="text-xs uppercase tracking-wider text-slate-400">{a.severity}</span>
                  </div>
                  <div className="text-xs text-slate-300">{a.areaDesc}</div>
                  <div className="text-xs text-slate-400">
                    {pendingIds.has(a.id) && a.onset && <span className="text-sky-300">Takes effect {formatTime(a.onset)}. </span>}
                    {until ? `Until ${formatTime(until)}` : 'No end time given'}
                    {a.url && (
                      <>
                        {' · '}
                        <a href={a.url} target="_blank" rel="noreferrer" className="text-signal hover:underline">
                          NWS record
                        </a>
                      </>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
          {active.length > max && <li className="pt-2 text-xs text-slate-400">{active.length - max} more in scope not shown.</li>}
        </ul>
      )}
      {payload && (
        <p className="mt-2 text-xs text-slate-400">
          {payload.statewideCount} active alerts statewide. Only alerts for the counties above are listed.
          {expired > 0 && ` ${expired} expired since retrieval and ${expired === 1 ? 'is' : 'are'} not shown.`}
          {invalidTiming > 0 && ` ${invalidTiming} in-scope ${invalidTiming === 1 ? 'alert has' : 'alerts have'} no valid end time and ${invalidTiming === 1 ? 'is' : 'are'} not shown as in effect.`}
          {payload.invalidCount > 0 && ` ${payload.invalidCount} alert records could not be read, so this list may be incomplete.`}
        </p>
      )}
      <FeedMeta view={view} />
    </Panel>
  )
}
