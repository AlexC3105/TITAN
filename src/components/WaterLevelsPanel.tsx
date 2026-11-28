import { Panel } from '@/components/Panel'
import { StateBadge } from '@/components/Badge'
import { FeedEmpty, FeedMeta } from '@/components/FeedMeta'
import { useFeed } from '@/hooks/useFeed'
import { signedFeet } from '@/services/mapStyle'
import { ago } from '@/services/feeds/health'
import { ITEM_MAX_AGE_MS, itemFreshness } from '@shared/freshness.ts'

/** Observed water level versus the astronomical tide at each tide station. */
export function WaterLevelsPanel() {
  const view = useFeed('waterLevels')
  const stations = view.result?.data
  return (
    <Panel title="Coastal water levels" subtitle="Observed level and difference from the predicted tide" actions={<StateBadge state={view.state} />}>
      {!stations ? (
        <FeedEmpty view={view} what="Water levels" />
      ) : (
        <>
        {/* Narrow screens: one card per station, so no column is cut off. */}
        <ul className="space-y-2 sm:hidden" data-water-cards>
          {stations.map((s) => (
            <li key={s.stationId} className="rounded-md border border-base-700/50 bg-base-900/40 p-2 text-xs text-slate-200">
              <div className="text-slate-100">
                {s.stationName}
                {s.quality === 'p' && <span className="ml-1 text-xs text-slate-400">(preliminary)</span>}
              </div>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
                <dt className="text-slate-400">Observed</dt>
                <dd>{s.observedFt !== null ? `${s.observedFt.toFixed(3)} ft` : 'n/a'}</dd>
                <dt className="text-slate-400">Predicted</dt>
                <dd>{s.predictedFt !== null ? `${s.predictedFt.toFixed(3)} ft` : 'n/a'}</dd>
                <dt className="text-slate-400">Difference</dt>
                <dd>{signedFeet(s.anomalyFt)}</dd>
                <dt className="text-slate-400">Reading</dt>
                <dd>
                  {s.observedAt ? ago(Date.parse(s.observedAt), view.now) : 'no reading'}
                  {itemFreshness(s.observedAt, ITEM_MAX_AGE_MS.waterLevel, view.now) === 'stale' && <span className="ml-1 text-confidence-medium">(stale)</span>}
                </dd>
              </dl>
            </li>
          ))}
        </ul>
        <table className="hidden w-full text-left text-xs sm:table">
          <thead className="text-xs uppercase tracking-wider text-slate-300">
            <tr>
              <th className="py-1.5 pr-3 font-medium">Station</th>
              <th className="py-1.5 pr-3 text-right font-medium">Observed</th>
              <th className="py-1.5 pr-3 text-right font-medium">Predicted</th>
              <th className="py-1.5 pr-3 text-right font-medium">Difference</th>
              <th className="py-1.5 font-medium">Reading</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-base-700/40 text-slate-200">
            {stations.map((s) => (
              <tr key={s.stationId}>
                <td className="py-1.5 pr-3">
                  {s.stationName}
                  {s.quality === 'p' && <span className="ml-1 text-xs text-slate-400">(preliminary)</span>}
                </td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{s.observedFt !== null ? `${s.observedFt.toFixed(3)} ft` : 'n/a'}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{s.predictedFt !== null ? `${s.predictedFt.toFixed(3)} ft` : 'n/a'}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{signedFeet(s.anomalyFt)}</td>
                <td className="py-1.5">
                  {s.observedAt ? ago(Date.parse(s.observedAt), view.now) : 'no reading'}
                  {itemFreshness(s.observedAt, ITEM_MAX_AGE_MS.waterLevel, view.now) === 'stale' && (
                    <span className="ml-1 text-confidence-medium">(stale)</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </>
      )}
      <FeedMeta view={view} />
    </Panel>
  )
}
