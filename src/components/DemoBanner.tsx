import { useAppStore } from '@/stores/useAppStore'

/** Shown on every screen while demonstration mode is on. */
export function DemoBanner() {
  const { demoMode, setDemoMode } = useAppStore()
  if (!demoMode) return null
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-fuchsia-400/40 bg-fuchsia-950/60 px-4 py-2 text-xs text-fuchsia-100">
      <span>
        <strong className="font-semibold">Demonstration mode.</strong> Every panel shows recorded past samples, not current
        conditions. Do not use for decisions.
      </span>
      <button onClick={() => setDemoMode(false)} className="rounded-md border border-fuchsia-300/50 px-2 py-0.5 font-medium hover:bg-fuchsia-900">
        Return to live data
      </button>
    </div>
  )
}
