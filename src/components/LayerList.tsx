import { StateBadge } from '@/components/Badge'
import { useAppStore } from '@/stores/useAppStore'
import { useFeed } from '@/hooks/useFeed'
import { LAYERS } from '@/services/layers'
import type { DataLayer } from '@/types'
import type { FeedId } from '@/services/feeds/health'

function FeedLayerBadge({ feedId }: { feedId: FeedId }) {
  return <StateBadge state={useFeed(feedId).state} />
}

function LayerBadge({ layer, on }: { layer: DataLayer; on: boolean }) {
  if (layer.kind === 'reference') return <span className="text-xs text-slate-300">Reference</span>
  if (!on) return <span className="text-xs text-slate-400">Off</span>
  return layer.feedId ? <FeedLayerBadge feedId={layer.feedId} /> : null
}

/** Layer toggles with each layer's real data state (never a hard-coded "Live"). */
export function LayerList({ detailed = false }: { detailed?: boolean }) {
  const { layerVisibility, toggleLayer } = useAppStore()
  return (
    <div className="rounded-xl border border-base-700/60 bg-base-850/60 p-3">
      <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wider text-slate-300">Layers</h2>
      <ul className="space-y-1">
        {LAYERS.map((l) => {
          const on = Boolean(layerVisibility[l.id])
          return (
            <li key={l.id} className="flex items-start justify-between gap-2 rounded-lg px-2.5 py-2">
              <label className="flex min-w-0 cursor-pointer items-start gap-2 text-sm text-slate-100">
                <input type="checkbox" checked={on} onChange={() => toggleLayer(l.id)} className="mt-1 accent-signal" />
                <span className="min-w-0">
                  {l.name}
                  {detailed && <span className="mt-0.5 block text-xs text-slate-400">{l.description}</span>}
                </span>
              </label>
              <LayerBadge layer={l} on={on} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
