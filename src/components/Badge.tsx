import type { DataState } from '@/types'
import { DATA_STATE_DESCRIPTION, DATA_STATE_LABEL } from '@/services/dataState'

const TONE: Record<DataState, { dot: string; text: string }> = {
  live: { dot: 'bg-confidence-high', text: 'text-confidence-high' },
  forecast: { dot: 'bg-sky-400', text: 'text-sky-300' },
  cached: { dot: 'bg-confidence-medium', text: 'text-confidence-medium' },
  stale: { dot: 'bg-confidence-medium', text: 'text-confidence-medium' },
  unavailable: { dot: 'bg-slate-400', text: 'text-slate-300' },
  historical: { dot: 'bg-violet-400', text: 'text-violet-300' },
  synthetic: { dot: 'bg-fuchsia-400', text: 'text-fuchsia-300' },
}

/** One badge for every feed so the same state always looks the same. */
export function StateBadge({ state }: { state: DataState }) {
  const t = TONE[state]
  return (
    <span
      title={DATA_STATE_DESCRIPTION[state]}
      data-state={state}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-base-700/60 bg-base-900/60 px-2 py-0.5 text-xs font-medium"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${t.dot}`} aria-hidden="true" />
      <span className={t.text}>{DATA_STATE_LABEL[state]}</span>
    </span>
  )
}
