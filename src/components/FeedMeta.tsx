import type { FeedView } from '@/hooks/useFeed'
import type { FeedId } from '@/services/feeds/health'
import { ago } from '@/services/feeds/health'
import { formatTime } from '@/utils/format'

const TIME_LABEL: Record<string, string> = {
  observation: 'Observed',
  forecast: 'Forecast updated',
  advisory: 'As of',
  imagery: 'Frame time',
}

/** Source and timestamps under a panel. Separate product time and retrieval time. */
export function FeedMeta<K extends FeedId>({ view }: { view: FeedView<K> }) {
  const r = view.result
  if (!r) return null
  const sourceTime = r.sourceTime ? Date.parse(r.sourceTime) : null
  const retrieved = r.retrievedAt ? Date.parse(r.retrievedAt) : null
  return (
    <div className="mt-3 space-y-0.5 border-t border-base-700/40 pt-2 text-xs text-slate-400">
      <div>
        Source: <span className="text-slate-300">{r.source.attribution}</span>
      </div>
      {r.sourceTime && (
        <div>
          {TIME_LABEL[r.kind] ?? 'Time'} {formatTime(r.sourceTime)} ({ago(sourceTime, view.now)})
        </div>
      )}
      {r.origin === 'upstream' && retrieved !== null && r.kind !== 'advisory' && <div>Retrieved {ago(retrieved, view.now)}</div>}
      {r.servedFrom === 'stale-cache' && (
        <div className="text-confidence-medium">Latest update failed{r.upstreamError ? ` (${r.upstreamError})` : ''}. Showing the last good copy.</div>
      )}
      {r.notes?.map((n) => (
        <div key={n}>{n}</div>
      ))}
    </div>
  )
}

/** What to show when a feed has no data. Never substitutes anything. */
export function FeedEmpty<K extends FeedId>({ view, what }: { view: FeedView<K>; what: string }) {
  let text: string
  if (view.health === 'paused') text = 'Layer is off.'
  else if (!view.online) text = `Offline. ${what} cannot be retrieved until the connection returns.`
  else if (view.pending) text = `Retrieving ${what.toLowerCase()}…`
  else text = `${what} unavailable${view.record.lastError ? `: ${view.record.lastError}` : ''}. No substitute data is shown.`
  return (
    <div role="status" className="flex min-h-12 items-center justify-center px-2 text-center text-sm text-slate-400">
      {text}
    </div>
  )
}
