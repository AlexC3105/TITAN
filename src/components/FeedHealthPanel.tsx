import { Panel } from '@/components/Panel'
import { StateBadge } from '@/components/Badge'
import { useFeed } from '@/hooks/useFeed'
import { useFeedStore, FEED_IDS } from '@/stores/useFeedStore'
import { FEED_CONFIGS, refreshFeed } from '@/services/feeds/runtime'
import { HEALTH_LABEL, ago, type FeedHealthState, type FeedId } from '@/services/feeds/health'

// Local operational visibility for TITAN's feeds. Nothing leaves the browser.

const TONE: Record<FeedHealthState, string> = {
  healthy: 'text-confidence-high',
  refreshing: 'text-signal',
  degraded: 'text-confidence-medium',
  stale: 'text-confidence-medium',
  unavailable: 'text-confidence-low',
  paused: 'text-slate-400',
  offline: 'text-slate-300',
  demo: 'text-fuchsia-300',
}

export function HealthChip({ state }: { state: FeedHealthState }) {
  return <span className={`text-xs font-medium ${TONE[state]}`}>{HEALTH_LABEL[state]}</span>
}

export function RefreshButton({ id, disabled }: { id: FeedId; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => void refreshFeed(id)}
      disabled={disabled}
      title="Refresh now"
      aria-label={`Refresh ${FEED_CONFIGS[id].label}`}
      className="inline-flex h-7 w-7 items-center justify-center rounded text-sm text-slate-300 hover:bg-base-800 hover:text-slate-100 disabled:opacity-40"
    >
      ↻
    </button>
  )
}

function FeedRow({ id }: { id: FeedId }) {
  const view = useFeed(id)
  const r = view.record
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm">
      <div className="min-w-0 flex-1 basis-40">
        <div className="text-slate-100">{FEED_CONFIGS[id].label}</div>
        <div className="text-xs text-slate-400">
          {view.health === 'paused'
            ? 'Layer off'
            : `Last success ${ago(r.lastSuccessAt, view.now)}${r.latencyMs !== null ? ` · ${r.latencyMs} ms` : ''}`}
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {view.health !== 'paused' && <StateBadge state={view.state} />}
        <span className="sr-only">Connection:</span>
        <HealthChip state={view.health} />
        <RefreshButton id={id} disabled={!view.online || r.inFlight || r.disabled} />
      </div>
    </li>
  )
}

export function FeedHealthPanel() {
  const online = useFeedStore((s) => s.online)
  return (
    <Panel title="Feed health" subtitle={online ? 'Auto-refresh on' : 'Offline. Refresh paused'}>
      <p className="mb-2 text-xs text-slate-400">The badge shows the age of the data. The word after it shows whether TITAN's latest request to the source succeeded.</p>
      <ul className="space-y-2.5">
        {FEED_IDS.map((id) => (
          <FeedRow key={id} id={id} />
        ))}
      </ul>
    </Panel>
  )
}
